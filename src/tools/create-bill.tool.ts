import { createQuickbooksBill } from "../handlers/create-quickbooks-bill.handler.js";
import { ToolDefinition } from "../types/tool-definition.js";
import { z } from "zod";

const toolName = "create_bill";
const toolDescription = "Creates a supplier bill in QuickBooks Online with one category expense row.";
const toolSchema = z.object({
  vendor_ref: z.string().min(1).describe("QuickBooks Vendor/Supplier ID"),
  account_ref: z.string().min(1).describe("QuickBooks category/account ID for the bill expense row"),
  amount: z.number().positive().describe("Final supplier bill amount"),
  description: z.string().min(1).describe("Single category row description"),
  doc_number: z.string().min(1).describe("Supplier invoice/bill number"),
  txn_date: z.string().min(1).describe("Bill date in YYYY-MM-DD format"),
  due_date: z.string().min(1).describe("Due date in YYYY-MM-DD format"),
  terms_ref: z.string().min(1).describe("QuickBooks terms ID"),
  currency_ref: z.string().min(1).describe("Currency code or QuickBooks currency ID, e.g. SGD or USD"),
  tax_code_ref: z.string().min(1).describe("QuickBooks GST/tax code ID"),
  class_ref: z.string().min(1).optional().describe("Optional QuickBooks class/project ID"),
  exchange_rate: z.number().positive().optional().describe("Exchange rate for multicurrency bills"),
  global_tax_calculation: z.enum(["TaxExcluded", "TaxInclusive", "NotApplicable"]).optional().describe("QBO global tax calculation mode"),
  private_note: z.string().optional().describe("Private note on the bill"),
  ap_account_ref: z.string().optional().describe("Optional Accounts Payable account ID"),
});

const refSchema = z.object({
  value: z.string(),
  name: z.string().optional(),
});

const lineSchema = z.object({
  Amount: z.number(),
  DetailType: z.string(),
  Description: z.string().optional(),
  // Flat (legacy) — handler will auto-nest
  AccountRef: refSchema.optional(),
  // QBO-spec nested structure
  AccountBasedExpenseLineDetail: z.object({
    AccountRef: refSchema,
    BillableStatus: z.string().optional(),
    CustomerRef: refSchema.optional(),
    ClassRef: refSchema.optional(),
    TaxCodeRef: refSchema.optional(),
  }).optional(),
  ItemBasedExpenseLineDetail: z.object({
    ItemRef: refSchema,
    Qty: z.number().optional(),
    UnitPrice: z.number().optional(),
    BillableStatus: z.string().optional(),
    CustomerRef: refSchema.optional(),
  }).optional(),
}).passthrough();

const rawBillSchema = z.object({
  bill: z.object({
    Line: z.array(lineSchema),
    VendorRef: refSchema,
    TxnDate: z.string().optional(),
    DueDate: z.string().optional(),
    DocNumber: z.string().optional(),
    PrivateNote: z.string().optional(),
    APAccountRef: refSchema.optional(),
    Balance: z.number().optional(),
    TotalAmt: z.number().optional(),
  }).passthrough(),
});

const toolHandler = async ({ params }: any) => {
  const response = await createQuickbooksBill(params.bill ?? params);

  if (response.isError) {
    return {
      content: [
        {
          type: "text" as const,
          text: `Error creating bill: ${response.error}`,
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

export const CreateBillTool: ToolDefinition<typeof toolSchema> = {
  name: toolName,
  description: toolDescription,
  schema: toolSchema,
  handler: toolHandler,
};

export const RawBillTool: ToolDefinition<typeof rawBillSchema> = {
  name: "create-bill",
  description: "Creates a bill in QuickBooks Online from a raw bill object with one or more lines.",
  schema: rawBillSchema,
  handler: toolHandler,
};
