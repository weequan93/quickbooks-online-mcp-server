import { deleteQuickbooksBill } from "../handlers/delete-quickbooks-bill.handler.js";
import { ToolDefinition } from "../types/tool-definition.js";
import { z } from "zod";

const toolName = "delete_bill";
const toolDescription = "Delete a bill in QuickBooks Online. Provide id alone, or id plus sync_token for QBO simplified delete.";
const toolSchema = z.object({
  id: z.string().min(1).optional().describe("QuickBooks Bill ID. If sync_token is omitted, the SDK fetches the bill before deleting."),
  sync_token: z.string().min(1).optional().describe("QuickBooks Bill SyncToken for simplified delete"),
  bill: z.object({
    Id: z.string(),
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
    return {
      content: [
        {
          type: "text" as const,
          text: `Error deleting bill: ${response.error}`,
        },
      ],
    };
  }

  const bill = response.result;

  return {
    content: [
      {
        type: "text" as const,
        text: JSON.stringify(bill),
      }
    ],
  };
};

export const DeleteBillTool: ToolDefinition<typeof toolSchema> = {
  name: toolName,
  description: toolDescription,
  schema: toolSchema,
  handler: toolHandler,
};
