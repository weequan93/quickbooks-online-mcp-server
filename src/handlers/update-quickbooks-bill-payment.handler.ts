import { QuickbooksClient } from "../clients/quickbooks-client.js";
import { ToolResponse } from "../types/tool-response.js";
import { formatError } from "../helpers/format-error.js";
import { normalizeBillPaymentInput } from "../helpers/bill-payment-input.js";
import { buildSparsePayload } from "../helpers/sparse-patch.js";

export interface UpdateBillPaymentInput {
  bill_payment_id: string;
  patch: Record<string, any>; // Fields to change; everything else is kept
}

/**
 * Sparse-update a bill payment in QuickBooks Online. Fetches the current record only for
 * its SyncToken so callers only send the fields they want to change (a caller-supplied
 * SyncToken in the patch wins over the fetched one).
 */
export async function updateQuickbooksBillPayment(input: UpdateBillPaymentInput | Record<string, any> | string): Promise<ToolResponse<any>> {
  try {
    const data = normalizeBillPaymentInput(input);
    const bill_payment_id = data.bill_payment_id ?? data.Id;
    if (!bill_payment_id) throw new Error("bill_payment_id or billPayment.Id is required");
    const patch = data.bill_payment_id ? data.patch : data;
    const quickbooks = await QuickbooksClient.getInstance();

    const existing: any = await new Promise((res, rej) => {
      (quickbooks as any).getBillPayment(bill_payment_id, (e: any, found: any) => (e ? rej(e) : res(found)));
    });

    const updatePayload = buildSparsePayload(bill_payment_id, existing, patch);

    return new Promise((resolve) => {
      quickbooks.updateBillPayment(updatePayload, (err: any, updated: any) => {
        if (err) {
          resolve({ result: null, isError: true, error: formatError(err) });
        } else {
          resolve({ result: updated, isError: false, error: null });
        }
      });
    });
  } catch (error) {
    return { result: null, isError: true, error: formatError(error) };
  }
}
