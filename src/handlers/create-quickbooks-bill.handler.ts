import { QuickbooksClient } from "../clients/quickbooks-client.js";
import { ToolResponse } from "../types/tool-response.js";
import { formatError } from "../helpers/format-error.js";

export interface CreateBillInput {
  vendor_ref: string;
  account_ref: string;
  amount: number;
  description: string;
  doc_number: string;
  txn_date: string;
  due_date: string;
  terms_ref: string;
  currency_ref: string;
  tax_code_ref: string;
  class_ref?: string;
  exchange_rate?: number;
  global_tax_calculation?: "TaxExcluded" | "TaxInclusive" | "NotApplicable";
  private_note?: string;
  ap_account_ref?: string;
}

function ref(value: string) {
  return { value };
}

function buildBillPayload(data: CreateBillInput) {
  const lineDetail: any = {
    AccountRef: ref(data.account_ref),
    TaxCodeRef: ref(data.tax_code_ref),
  };

  if (data.class_ref) lineDetail.ClassRef = ref(data.class_ref);

  const payload: any = {
    VendorRef: ref(data.vendor_ref),
    DocNumber: data.doc_number,
    TxnDate: data.txn_date,
    DueDate: data.due_date,
    SalesTermRef: ref(data.terms_ref),
    CurrencyRef: ref(data.currency_ref),
    Line: [
      {
        Amount: data.amount,
        Description: data.description,
        DetailType: "AccountBasedExpenseLineDetail",
        AccountBasedExpenseLineDetail: lineDetail,
      },
    ],
  };

  if (data.exchange_rate !== undefined) payload.ExchangeRate = data.exchange_rate;
  if (data.global_tax_calculation) payload.GlobalTaxCalculation = data.global_tax_calculation;
  if (data.private_note) payload.PrivateNote = data.private_note;
  if (data.ap_account_ref) payload.APAccountRef = ref(data.ap_account_ref);

  return payload;
}

function extractBills(queryResult: any): any[] {
  const bills = queryResult?.QueryResponse?.Bill;
  return Array.isArray(bills) ? bills : [];
}

type RawBill = { Line?: any[]; [key: string]: unknown };

function isSupplierBill(data: CreateBillInput | RawBill): data is CreateBillInput {
  return "vendor_ref" in data && !("VendorRef" in data);
}

/**
 * Create a bill in QuickBooks Online
 */
export async function createQuickbooksBill(data: CreateBillInput | RawBill): Promise<ToolResponse<any>> {
  try {
    const quickbooks = await QuickbooksClient.getInstance();

    const supplierBill = isSupplierBill(data);
    const bill = supplierBill ? buildBillPayload(data) : data;
    if (supplierBill) {
      const duplicateCheck = await new Promise<ToolResponse<any[]>>((resolve) => {
        (quickbooks as any).findBills({ DocNumber: data.doc_number }, (err: any, result: any) => {
          if (err) {
            resolve({ result: null, isError: true, error: formatError(err) });
          } else {
            resolve({ result: extractBills(result), isError: false, error: null });
          }
        });
      });

      if (duplicateCheck.isError) {
        return {
          result: null,
          isError: true,
          error: `Unable to check duplicate bill number ${data.doc_number}: ${duplicateCheck.error}`,
        };
      }

      if ((duplicateCheck.result || []).length > 0) {
        return {
          result: null,
          isError: true,
          error: `Bill number ${data.doc_number} already exists`,
        };
      }
    }

    // Auto-nest flat line items into QBO's expected nested structure.
    // If caller sends AccountRef at line level (legacy shape), move it under AccountBasedExpenseLineDetail.
    const reshapedBill = {
      ...bill,
      Line: (bill.Line || []).map((line: any) => {
        if (line.AccountBasedExpenseLineDetail || line.ItemBasedExpenseLineDetail) {
          return line; // already properly structured
        }
        if (line.AccountRef) {
          const { AccountRef, ...rest } = line;
          return {
            ...rest,
            AccountBasedExpenseLineDetail: { AccountRef },
          };
        }
        return line;
      }),
    };

    return new Promise((resolve) => {
      quickbooks.createBill(reshapedBill, (err: any, createdBill: any) => {
        if (err) {
          resolve({
            result: null,
            isError: true,
            error: formatError(err),
          });
        } else {
          resolve({
            result: createdBill,
            isError: false,
            error: null,
          });
        }
      });
    });
  } catch (error) {
    return {
      result: null,
      isError: true,
      error: formatError(error),
    };
  }
}
