import { getQuickbooksPostedBankTransactions } from "../handlers/get-quickbooks-bank-transactions.handler.js";
import { ToolDefinition } from "../types/tool-definition.js";
import { z } from "zod";

const toolName = "get_posted_bank_transactions";
const toolDescription =
  "Read posted bank-account ledger transaction rows from QuickBooks Online using the General Ledger report. This does not read Banking tab Pending/For review bank-feed rows.";
const toolSchema = z.object({
  start_date: z.string().optional().describe("Start date (YYYY-MM-DD)"),
  end_date: z.string().optional().describe("End date (YYYY-MM-DD)"),
  accounting_method: z.enum(["Cash", "Accrual"]).optional().describe("Accounting method"),
  account: z.string().optional().describe("Bank account ID or QBO report account filter"),
  source_account: z.string().optional().describe("Source account filter"),
  sort_by: z.string().optional().describe("Field to sort by"),
  include_raw_report: z.boolean().optional().describe("Include the raw QBO report payload; defaults to true"),
});

const toolHandler = async ({ params }: any) => {
  const response = await getQuickbooksPostedBankTransactions(params);
  if (response.isError) return { content: [{ type: "text" as const, text: `Error: ${response.error}` }] };
  return {
    content: [
      { type: "text" as const, text: `Posted bank transactions:` },
      { type: "text" as const, text: JSON.stringify(response.result, null, 2) },
    ],
  };
};

export const GetPostedBankTransactionsTool: ToolDefinition<typeof toolSchema> = {
  name: toolName,
  description: toolDescription,
  schema: toolSchema,
  handler: toolHandler,
};
