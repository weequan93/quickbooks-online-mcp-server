import { QuickbooksClient } from "../clients/quickbooks-client.js";
import { ToolResponse } from "../types/tool-response.js";
import { formatError } from "../helpers/format-error.js";
import {
  applySalesCreateClassRefWarning,
  formatSalesCreateError,
  validateLineClassRefs,
} from "../helpers/sales-line-class-ref.js";
import { createQuickbooksAttachable } from "./create-quickbooks-attachable.handler.js";

export interface CreateInvoiceLineItemInput {
  item_ref: string; // item id
  qty: number;
  unit_price: number;
  description?: string;
  tax_code_ref?: string;
  class_ref?: string;
  service_date?: string;
}

export interface CreateInvoiceAttachmentInput {
  file_name?: string;
  file_path?: string;
  note?: string;
  category?: string;
  content_type?: string;
  attachable_ref?: {
    entity_ref_type?: string;
    entity_ref_value?: string;
  };
}

export interface CreateInvoiceInput {
  customer_ref?: string; // customer id
  customer?: string; // alias for customer_ref
  line_items?: CreateInvoiceLineItemInput[];
  product_or_service?: CreateInvoiceLineItemInput[]; // alias for line_items
  terms_ref?: string;
  terms?: string;
  doc_number?: string;
  invoice_date?: string; // YYYY-MM-DD
  txn_date?: string; // YYYY-MM-DD alias for invoice_date
  due_date?: string; // YYYY-MM-DD
  currency_ref?: string;
  gst?: string;
  linked_txn?: Array<{
    txn_id: string;
    txn_type: string;
  }>;
  global_tax_calculation?: "TaxExcluded" | "TaxInclusive" | "NotApplicable";
  customer_memo?: string; // CustomerMemo (customer-facing message)
  sales_term_ref?: string; // SalesTerm id; falls back to customer default
  bill_email?: string; // BillEmail address; falls back to customer default
  exchange_rate?: number;
  private_note?: string;
  attachments?: CreateInvoiceAttachmentInput[];
}

// Primitive field type map (based on Quickbooks Invoice entity reference docs)
const invoiceFieldTypeMap: Record<string, "string" | "number" | "boolean"> = {
  DocNumber: "string",
  TxnDate: "string",
  DueDate: "string",
  PrivateNote: "string",
  GlobalTaxCalculation: "string",
  ApplyTaxAfterDiscount: "boolean",
  ExchangeRate: "number",
  TotalAmt: "number",
};

/**
 * Coerce primitive invoice fields to the expected QuickBooks Online types.
 */
function normalizeInvoiceFields(obj: Record<string, any>): Record<string, any> {
  const normalized: Record<string, any> = { ...obj };
  for (const [key, value] of Object.entries(obj)) {
    if (value === undefined || value === null) continue;
    const expected = invoiceFieldTypeMap[key];
    if (!expected) continue; // skip if not a primitive field we validate

    switch (expected) {
      case "string":
        normalized[key] = String(value);
        break;
      case "number":
        normalized[key] = typeof value === "number" ? value : Number(value);
        break;
      /* istanbul ignore next — no boolean fields are set on a new invoice */
      case "boolean":
        normalized[key] = typeof value === "boolean" ? value : value === "true";
        break;
    }
  }
  return normalized;
}

function buildLineItems(lineItems: CreateInvoiceLineItemInput[], invoiceTaxCodeRef?: string) {
  return lineItems.map((l, idx) => ({
    Id: `${idx + 1}`,
    LineNum: idx + 1,
    Description: l.description || undefined,
    Amount: l.qty * l.unit_price,
    DetailType: "SalesItemLineDetail",
    SalesItemLineDetail: {
      ItemRef: { value: l.item_ref },
      Qty: l.qty,
      UnitPrice: l.unit_price,
      ClassRef: l.class_ref ? { value: l.class_ref } : undefined,
      ServiceDate: l.service_date || undefined,
      TaxCodeRef: l.tax_code_ref || invoiceTaxCodeRef ? { value: l.tax_code_ref || invoiceTaxCodeRef } : undefined,
    },
  }));
}

function normalizeTaxText(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, "");
}

function scoreTaxCodeMatch(taxCode: any, gst: string): number {
  const wanted = normalizeTaxText(gst);
  const name = normalizeTaxText(String(taxCode.Name || ""));
  const description = normalizeTaxText(String(taxCode.Description || ""));
  const id = normalizeTaxText(String(taxCode.Id || ""));
  const taxCodeText = `${name} ${description} ${id}`;

  if (name === wanted || id === wanted) return 100;
  if (name.includes(wanted) || wanted.includes(name)) return 80;
  if (taxCodeText.includes(wanted)) return 60;

  const isZeroRatedRequest = ["0", "0%", "zero", "zerorated", "zr"].includes(wanted);
  if (isZeroRatedRequest) {
    if (name === "zr" || name.includes("zerorated") || name.includes("zero")) return 95;
    if (description.includes("zerorated") || description.includes("zero")) return 70;
  }

  return 0;
}

async function resolveTaxCodeRef(quickbooks: any, gst?: string): Promise<ToolResponse<string | null>> {
  if (!gst) {
    return { result: null, isError: false, error: null };
  }

  return new Promise((resolve) => {
    (quickbooks as any).findTaxCodes({ Active: true }, (err: any, result: any) => {
      if (err) {
        resolve({ result: null, isError: true, error: formatError(err) });
        return;
      }

      const taxCodes = result?.QueryResponse?.TaxCode || [];
      const ranked = taxCodes
        .map((taxCode: any) => ({ taxCode, score: scoreTaxCodeMatch(taxCode, gst) }))
        .filter(({ score }: { score: number }) => score > 0)
        .sort((a: { score: number }, b: { score: number }) => b.score - a.score);

      if (!ranked.length) {
        resolve({ result: null, isError: true, error: `No QuickBooks tax code matched GST value ${gst}` });
        return;
      }

      resolve({ result: ranked[0].taxCode.Id, isError: false, error: null });
    });
  });
}

export async function createQuickbooksInvoice(data: CreateInvoiceInput): Promise<ToolResponse<any>> {
  try {
    const lineItems = data.line_items?.length ? data.line_items : data.product_or_service || [];
    const classRefError = validateLineClassRefs(lineItems);
    if (classRefError) {
      return { result: null, isError: true, error: classRefError };
    }

    const quickbooks = await QuickbooksClient.getInstance();

    const customerRef = data.customer_ref || data.customer;
    if (!customerRef) {
      return { result: null, isError: true, error: "customer_ref or customer is required" };
    }

    if (!lineItems.length) {
      return { result: null, isError: true, error: "line_items or product_or_service is required" };
    }

    if (data.doc_number) {
      const existingInvoices = await new Promise<ToolResponse<any[]>>((resolve) => {
        (quickbooks as any).findInvoices({ DocNumber: data.doc_number }, (err: any, invoices: any) => {
          if (err) {
            resolve({ result: null, isError: true, error: formatError(err) });
          } else {
            resolve({ result: invoices?.QueryResponse?.Invoice || [], isError: false, error: null });
          }
        });
      });

      if (existingInvoices.isError) {
        return existingInvoices;
      }

      if ((existingInvoices.result || []).length > 0) {
        return {
          result: null,
          isError: true,
          error: `Invoice ${data.doc_number} already exists`,
        };
      }
    }

    const taxCodeRefResponse = await resolveTaxCodeRef(quickbooks, data.gst);
    if (taxCodeRefResponse.isError) {
      return taxCodeRefResponse;
    }

    const invoicePayload: any = {
      CustomerRef: { value: customerRef },
      Line: buildLineItems(lineItems, taxCodeRefResponse.result || undefined),
    };

    if (data.linked_txn) {
      invoicePayload.LinkedTxn = data.linked_txn.map(link => ({ TxnId: link.txn_id, TxnType: link.txn_type }));
    }
    if (data.customer_memo) {
      invoicePayload.CustomerMemo = { value: data.customer_memo };
    }
    if (data.bill_email) {
      invoicePayload.BillEmail = { Address: data.bill_email };
    }
    const salesTermRef = data.sales_term_ref || data.terms_ref || data.terms;
    if (salesTermRef) {
      invoicePayload.SalesTermRef = { value: salesTermRef };
    }
    if (data.doc_number) {
      invoicePayload.DocNumber = data.doc_number;
    }
    if (data.invoice_date || data.txn_date) {
      invoicePayload.TxnDate = data.invoice_date || data.txn_date;
    }
    if (data.due_date) {
      invoicePayload.DueDate = data.due_date;
    }
    if (data.currency_ref) {
      invoicePayload.CurrencyRef = { value: data.currency_ref };
    }
    if (data.global_tax_calculation) {
      invoicePayload.GlobalTaxCalculation = data.global_tax_calculation;
    }
    if (data.exchange_rate !== undefined) {
      invoicePayload.ExchangeRate = data.exchange_rate;
    }
    if (data.private_note) {
      invoicePayload.PrivateNote = data.private_note;
    }

    const normalizedPayload = normalizeInvoiceFields(invoicePayload);

    const response = await new Promise<ToolResponse<any>>((resolve) => {
      (quickbooks as any).createInvoice(normalizedPayload, async (err: any, created: any) => {
        if (err) {
          resolve({
            result: null,
            isError: true,
            error: await formatSalesCreateError(quickbooks, err, lineItems),
          });
        } else {
          resolve({
            result: await applySalesCreateClassRefWarning(quickbooks, lineItems, created),
            isError: false,
            error: null,
          });
        }
      });
    });

    if (response.isError || !data.attachments?.length) {
      return response;
    }

    const createdInvoice = response.result;
    if (!createdInvoice?.Id) {
      return {
        result: createdInvoice,
        isError: true,
        error: "Invoice was created but did not return an Id, so attachments could not be created",
      };
    }

    const createdAttachments: any[] = [];
    for (const attachment of data.attachments) {
      const attachableResponse = await createQuickbooksAttachable({
        ...attachment,
        attachable_ref: {
          entity_ref_type: attachment.attachable_ref?.entity_ref_type || "Invoice",
          entity_ref_value: attachment.attachable_ref?.entity_ref_value || createdInvoice.Id,
        },
      });
      const attachmentLabel = attachment.file_name || attachment.file_path || "attachment";

      if (attachableResponse.isError) {
        return {
          result: {
            ...createdInvoice,
            attachments: createdAttachments,
          },
          isError: true,
          error: `Invoice created, but failed to create attachment ${attachmentLabel}: ${attachableResponse.error}`,
        };
      }

      createdAttachments.push(attachableResponse.result);
    }

    return {
      result: {
        ...createdInvoice,
        attachments: createdAttachments,
      },
      isError: false,
      error: null,
    };
  } catch (error) {
    return { result: null, isError: true, error: formatError(error) };
  }
}
