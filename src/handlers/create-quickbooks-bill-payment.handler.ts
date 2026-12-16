import { QuickbooksClient } from "../clients/quickbooks-client.js";
import { ToolResponse } from "../types/tool-response.js";
import { formatError } from "../helpers/format-error.js";
import { normalizeBillPaymentInput } from "../helpers/bill-payment-input.js";

/**
 * Create a bill payment in QuickBooks Online
 * @param billPaymentData The bill payment object to create
 */
export async function createQuickbooksBillPayment(billPaymentData: any): Promise<ToolResponse<any>> {
  try {
    const normalizedBillPayment = normalizeBillPaymentInput(billPaymentData);
    const quickbooks = await QuickbooksClient.getInstance();

    return new Promise((resolve) => {
      quickbooks.createBillPayment(normalizedBillPayment, (err: any, billPayment: any) => {
        if (err) {
          resolve({
            result: null,
            isError: true,
            error: formatError(err),
          });
        } else {
          resolve({
            result: billPayment,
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
