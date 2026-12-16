import { createQuickbooksItem } from "../handlers/create-quickbooks-item.handler.js";
import { ToolDefinition } from "../types/tool-definition.js";
import { z } from "zod";

const toolName = "create_item";
const toolDescription =
  "Creates an item in QuickBooks Online.";

const toolSchema = z.object({
  item: z.record(z.any()).optional().describe("Raw QuickBooks item object"),
  name: z.string().optional().describe("Item name"),
  type: z.string().optional().describe("Item type, usually Service for bookkeeping"),
  income_account_ref: z.string().optional().describe("Income account ID"),
  expense_account_ref: z.string().optional().describe("Expense account ID"),
  unit_price: z.number().optional().describe("Unit price"),
  description: z.string().optional().describe("Description"),
  sku: z.string().optional().describe("SKU"),
  active: z.boolean().optional().describe("Whether the item is active"),
}).superRefine((data, ctx) => {
  if (!data.item && !data.name) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: "item or name is required",
      path: ["name"],
    });
  }
});

const toolHandler = async ({ params }: any) => {
  const response = await createQuickbooksItem(params);
  if (response.isError) {
    return { content: [{ type: "text" as const, text: `Error creating item: ${response.error}` }] };
  }
  return {
    content: [
      { type: "text" as const, text: `Item created successfully:` },
      { type: "text" as const, text: JSON.stringify(response.result, null, 2) },
    ],
  };
};

export const CreateItemTool: ToolDefinition<typeof toolSchema> = {
  name: toolName,
  description: toolDescription,
  schema: toolSchema,
  handler: toolHandler,
};
