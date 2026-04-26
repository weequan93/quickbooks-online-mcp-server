import { quickbooksClient } from "../clients/quickbooks-client.js";
import { ToolResponse } from "../types/tool-response.js";
import { formatError } from "../helpers/format-error.js";

export interface DeleteBillInput {
  id?: string;
  sync_token?: string;
  bill?: {
    Id: string;
    SyncToken: string;
  };
  Id?: string;
  SyncToken?: string;
}

function normalizeDeleteBillInput(input: string | DeleteBillInput): string | { Id: string; SyncToken: string } {
  if (typeof input === "string") return input;
  if (input.bill) return input.bill;
  if (input.Id && input.SyncToken) return { Id: input.Id, SyncToken: input.SyncToken };
  if (input.id && input.sync_token) return { Id: input.id, SyncToken: input.sync_token };
  if (input.id) return input.id;
  throw new Error("id or bill with Id/SyncToken is required");
}

/**
 * Delete a bill in QuickBooks Online
 */
export async function deleteQuickbooksBill(input: string | DeleteBillInput): Promise<ToolResponse<any>> {
  try {
    await quickbooksClient.authenticate();
    const quickbooks = quickbooksClient.getQuickbooks();
    const idOrEntity = normalizeDeleteBillInput(input);

    return new Promise((resolve) => {
      quickbooks.deleteBill(idOrEntity, (err: any, deletedBill: any) => {
        if (err) {
          resolve({
            result: null,
            isError: true,
            error: formatError(err),
          });
        } else {
          resolve({
            result: deletedBill,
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
