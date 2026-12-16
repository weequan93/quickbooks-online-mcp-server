import { deleteQuickbooksBill } from "../handlers/delete-quickbooks-bill.handler.js";
import { confirmationToolText } from "../helpers/confirm-flow.js";
import { ToolDefinition } from "../types/tool-definition.js";
import { z } from "zod";

const toolName = "delete_bill";
const toolDescription =
  "Permanently deletes the bill (cannot be undone). Two steps: call once without `confirmation_code` to get a summary and code, show the summary to the user and ask, then call again with the code.";
const toolSchema = z.object({
  id: z.string().min(1).optional().describe("QuickBooks Bill ID. The bill is fetched before confirmation and again before deletion."),
  sync_token: z.string().min(1).optional().describe("QuickBooks Bill SyncToken to check against the current bill"),
  confirmation_code: z.string().optional(),
  bill: z.object({
    Id: z.string().min(1),
    SyncToken: z.string(),
  }).optional().describe("Raw QBO Bill delete payload"),
}).superRefine((data, ctx) => {
  if (!data.id && !data.bill) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: "id or bill is required",
      path: ["id"],
    });
  }
});

const toolHandler = async ({ params }: any) => {
  const response = await deleteQuickbooksBill(params);

  if (response.isError) {
    return { content: [{ type: "text" as const, text: `Error deleting bill: ${response.error}` }] };
  }

  return {
    content: confirmationToolText(response, "Bill permanently deleted:").map((text) => ({ type: "text" as const, text })),
  };
};

export const DeleteBillTool: ToolDefinition<typeof toolSchema> = {
  name: toolName,
  description: toolDescription,
  schema: toolSchema,
  handler: toolHandler,
};

export const LegacyDeleteBillTool: ToolDefinition<typeof toolSchema> = {
  name: "delete-bill",
  description: toolDescription,
  schema: toolSchema,
  handler: toolHandler,
};
