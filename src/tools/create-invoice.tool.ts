import { createQuickbooksInvoice } from "../handlers/create-quickbooks-invoice.handler.js";
import { ToolDefinition } from "../types/tool-definition.js";
import { z } from "zod";

const toolName = "create_invoice";
const toolDescription =
  "Creates an invoice in QuickBooks Online.";

const lineItemSchema = z.object({
  item_ref: z.string().min(1).describe("Item ID"),
  qty: z.number().positive().describe("Quantity"),
  unit_price: z.number().nonnegative().describe("Unit price"),
  description: z.string().optional().describe("Line description"),
  tax_code_ref: z
    .string()
    .min(1)
    .optional()
    .describe(
      "Tax code for this line: a TaxCode Id for non-US companies (use search_tax_codes), or 'TAX'/'NON' for US companies"
    ),
  class_ref: z
    .string()
    .min(1)
    .optional()
    .describe(
      "Class Id (not name). Look it up with search_classes. Requires per-line class tracking (one class per row) in QuickBooks Plus or Advanced."
    ),
  service_date: z
    .string()
    .min(1)
    .optional()
    .describe("Date the service was performed (YYYY-MM-DD), shown per line on the invoice"),
});

const linkedTxnSchema = z.object({
  txn_id: z.string().min(1),
  txn_type: z.string().min(1),
});

const attachmentSchema = z.object({
  file_name: z.string().optional().describe("Attachment file name"),
  file_path: z.string().optional().describe("Local file path to upload"),
  note: z.string().optional().describe("Attachment note"),
  category: z.string().optional().describe("Attachment category"),
  content_type: z.string().optional().describe("Attachment MIME type"),
  attachable_ref: z
    .object({
      entity_ref_type: z.string().optional().describe("Referenced entity type"),
      entity_ref_value: z.string().optional().describe("Referenced entity ID"),
    })
    .optional()
    .describe("Reference override for the created attachment"),
});

const toolSchema = z
  .object({
    customer_ref: z.string().min(1).optional().describe("Customer ID"),
    customer: z.string().min(1).optional().describe("Alias for customer_ref"),
    line_items: z.array(lineItemSchema).min(1).optional().describe("Invoice line items"),
    product_or_service: z.array(lineItemSchema).min(1).optional().describe("Alias for line_items"),
    terms_ref: z.string().min(1).optional().describe("Terms ID"),
    terms: z.string().min(1).optional().describe("Alias for terms_ref"),
    doc_number: z.string().optional().describe("Document number"),
    invoice_date: z.string().optional().describe("Invoice date (YYYY-MM-DD)"),
    txn_date: z.string().optional().describe("Alias for invoice_date (YYYY-MM-DD)"),
    due_date: z.string().optional().describe("Due date (YYYY-MM-DD)"),
    currency_ref: z.string().optional().describe("Currency ID"),
    gst: z.string().optional().describe("GST tax code selector, e.g. ZR, 0, or a QuickBooks tax code name"),
    linked_txn: z.array(linkedTxnSchema).optional(),
    global_tax_calculation: z
      .enum(["TaxExcluded", "TaxInclusive", "NotApplicable"])
      .optional()
      .describe("Non-US companies only: whether unit prices exclude or include tax"),
    customer_memo: z
      .string()
      .min(1)
      .optional()
      .describe("Customer-facing message printed on the invoice (QBO CustomerMemo)"),
    sales_term_ref: z
      .string()
      .min(1)
      .optional()
      .describe("Sales term Id (use search_terms), e.g. Net 30. Falls back to the customer default if omitted"),
    bill_email: z
      .string()
      .min(1)
      .optional()
      .describe("Billing email address (QBO BillEmail). Falls back to the customer default if omitted"),
    private_note: z
      .string()
      .min(1)
      .optional()
      .describe(
        "Internal memo, not shown to the customer (QBO PrivateNote). Use customer_memo for text the customer should see"
      ),
    exchange_rate: z.number().positive().optional().describe("Exchange rate"),
    attachments: z.array(attachmentSchema).optional().describe("Attachments to create and link to the invoice"),
  })
  .superRefine((data, ctx) => {
    if (!data.customer_ref && !data.customer) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "customer_ref or customer is required",
        path: ["customer_ref"],
      });
    }

    if (!data.line_items?.length && !data.product_or_service?.length) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "line_items or product_or_service is required",
        path: ["line_items"],
      });
    }

    if (data.attachments?.some((attachment) => !attachment.file_name && !attachment.file_path)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Each attachment needs file_name or file_path",
        path: ["attachments"],
      });
    }
  });

const toolHandler = async ({ params }: any) => {
  const response = await createQuickbooksInvoice(params);
  if (response.isError) {
    return { content: [{ type: "text" as const, text: `Error creating invoice: ${response.error}` }] };
  }
  return {
    content: [
      { type: "text" as const, text: `Invoice created successfully:` },
      { type: "text" as const, text: JSON.stringify(response.result, null, 2) },
    ],
  };
};

export const CreateInvoiceTool: ToolDefinition<typeof toolSchema> = {
  name: toolName,
  description: toolDescription,
  schema: toolSchema,
  handler: toolHandler,
};
