import { quickbooksClient } from "../clients/quickbooks-client.js";
import { ToolResponse } from "../types/tool-response.js";
import { formatError } from "../helpers/format-error.js";

function normalizeBillPaymentInput(input: any): object {
  if (typeof input === "string") {
    const parsed = JSON.parse(input);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("billPayment JSON string must parse to an object");
    }
    return parsed;
  }

  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new Error("billPayment must be an object");
  }

  return input;
}

/**
 * Update a bill payment in QuickBooks Online
 * @param billPaymentData The bill payment object to update
 */
export async function updateQuickbooksBillPayment(billPaymentData: any): Promise<ToolResponse<any>> {
  try {
    const normalizedBillPayment = normalizeBillPaymentInput(billPaymentData);
    await quickbooksClient.authenticate();
    const quickbooks = quickbooksClient.getQuickbooks();

    return new Promise((resolve) => {
      quickbooks.updateBillPayment(normalizedBillPayment, (err: any, billPayment: any) => {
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
