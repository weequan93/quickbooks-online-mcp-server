import { QuickbooksClient } from "../clients/quickbooks-client.js";
import { ToolResponse } from "../types/tool-response.js";
import { formatError } from "../helpers/format-error.js";
import { promisify, runConfirmedAction, summarizeRecord } from "../helpers/confirm-flow.js";

export interface DeleteBillInput {
  id?: string;
  confirmation_code?: string;
  sync_token?: string;
  bill?: {
    Id: string;
    SyncToken: string;
  };
  Id?: string;
  SyncToken?: string;
}

/**
 * Permanently delete a bill (two-step: summary + code, then delete).
 */
export async function deleteQuickbooksBill(input: string | DeleteBillInput): Promise<ToolResponse<any>> {
  try {
    const params = typeof input === "string" ? { id: input } : input;
    const id = params.id || params.bill?.Id || params.Id;
    if (!id) throw new Error("id or bill with Id/SyncToken is required");
    const expectedToken = params.sync_token ?? params.bill?.SyncToken ?? params.SyncToken;
    const quickbooks: any = await QuickbooksClient.getInstance();
    return runConfirmedAction({
      entity: "bill",
      id,
      confirmationCode: params.confirmation_code,
      action: "delete",
      fetch: async (id) => {
        const record = await promisify((cb) => quickbooks.getBill(id, cb));
        if (expectedToken !== undefined && expectedToken !== record?.SyncToken) {
          throw new Error("The bill has changed. Fetch the current bill before requesting deletion.");
        }
        return record;
      },
      summarize: (r) => summarizeRecord("Bill", r, "permanently deleted"),
      perform: (r) => promisify((cb) => quickbooks.deleteBill(r, cb)),
    });
  } catch (error) {
    return { result: null, isError: true, error: formatError(error) };
  }
}
