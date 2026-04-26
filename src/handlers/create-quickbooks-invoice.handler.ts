import { quickbooksClient } from "../clients/quickbooks-client.js";
import { ToolResponse } from "../types/tool-response.js";
import { formatError } from "../helpers/format-error.js";
import fs from "fs";
import path from "path";

export interface CreateInvoiceLineItemInput {
  item_ref: string; // item id
  qty: number;
  unit_price: number;
  description?: string;
  tax_code_ref?: string;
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
  global_tax_calculation?: string;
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

function createQuickbooksAttachable(
  quickbooks: any,
  payload: Record<string, any>,
): Promise<ToolResponse<any>> {
  return new Promise((resolve) => {
    (quickbooks as any).createAttachable(payload, (err: any, created: any) => {
      if (err) {
        resolve({ result: null, isError: true, error: formatError(err) });
      } else {
        resolve({ result: created, isError: false, error: null });
      }
    });
  });
}

function uploadQuickbooksAttachment(
  quickbooks: any,
  attachment: CreateInvoiceAttachmentInput,
  invoiceId: string,
): Promise<ToolResponse<any>> {
  const filePath = attachment.file_path;
  if (!filePath) {
    return createQuickbooksAttachable(quickbooks, {
      FileName: attachment.file_name,
      Note: attachment.note,
      Category: attachment.category,
      ContentType: attachment.content_type,
      AttachableRef: [{
        EntityRef: {
          type: attachment.attachable_ref?.entity_ref_type || "Invoice",
          value: attachment.attachable_ref?.entity_ref_value || invoiceId,
        },
      }],
    });
  }

  const fileName = attachment.file_name || path.basename(filePath);
  const contentType = attachment.content_type || "application/pdf";
  const stream = fs.createReadStream(filePath);
  const entityType = attachment.attachable_ref?.entity_ref_type || "Invoice";
  const entityId = attachment.attachable_ref?.entity_ref_value || invoiceId;

  return new Promise((resolve) => {
    stream.on("error", (err) => {
      resolve({ result: null, isError: true, error: formatError(err) });
    });
    (quickbooks as any).upload(fileName, contentType, stream, entityType, entityId, (err: any, created: any) => {
      if (err) {
        resolve({ result: null, isError: true, error: formatError(err) });
      } else {
        resolve({ result: created, isError: false, error: null });
      }
    });
  });
}

export async function createQuickbooksInvoice(data: CreateInvoiceInput): Promise<ToolResponse<any>> {
  try {
    await quickbooksClient.authenticate();
    const quickbooks = quickbooksClient.getQuickbooks();

    const customerRef = data.customer_ref || data.customer;
    if (!customerRef) {
      return { result: null, isError: true, error: "customer_ref or customer is required" };
    }

    const lineItems = data.line_items?.length ? data.line_items : data.product_or_service || [];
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

    if (data.terms_ref || data.terms) {
      invoicePayload.SalesTermRef = { value: data.terms_ref || data.terms };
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
      (quickbooks as any).createInvoice(normalizedPayload, (err: any, created: any) => {
        if (err) {
          resolve({ result: null, isError: true, error: formatError(err) });
        } else {
          resolve({ result: created, isError: false, error: null });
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
      const attachableResponse = await uploadQuickbooksAttachment(quickbooks, attachment, createdInvoice.Id);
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
