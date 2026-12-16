import { createQuickbooksCustomer } from "../handlers/create-quickbooks-customer.handler.js";
import { ToolDefinition } from "../types/tool-definition.js";
import { z } from "zod";

const toolName = "create_customer";
const toolDescription =
  "Creates a customer in QuickBooks Online. Accepts a raw QBO Customer object (DisplayName required). Tax info for non-US companies: set PrimaryTaxIdentifier to the customer's tax registration number (e.g. EU VAT number / CIF), and optionally Taxable (boolean) and DefaultTaxCodeRef ({ value: <TaxCode Id> }) for their default sales tax code. Responses always return PrimaryTaxIdentifier masked.";

const addressSchema = z.object({
  line1: z.string().optional().describe("Address line 1"),
  line2: z.string().optional().describe("Address line 2"),
  line3: z.string().optional().describe("Address line 3"),
  line4: z.string().optional().describe("Address line 4"),
  city: z.string().optional().describe("City"),
  country_sub_division_code: z.string().optional().describe("State/Province code"),
  postal_code: z.string().optional().describe("Postal or ZIP code"),
  country: z.string().optional().describe("Country"),
});

const toolSchema = z.object({
  customer: z.record(z.any()).optional().describe("Raw QuickBooks customer object"),
  display_name: z.string().optional().describe("Customer display name"),
  company_name: z.string().optional().describe("Company name"),
  given_name: z.string().optional().describe("Given name"),
  family_name: z.string().optional().describe("Family name"),
  primary_email: z.string().optional().describe("Primary email address"),
  primary_phone: z.string().optional().describe("Primary phone number"),
  mobile_phone: z.string().optional().describe("Mobile phone number"),
  fax: z.string().optional().describe("Fax number"),
  web_addr: z.string().optional().describe("Website URL"),
  currency_ref: z.string().optional().describe("Currency ID"),
  active: z.boolean().optional().describe("Whether the customer is active"),
  bill_addr: addressSchema.optional().describe("Billing address"),
  ship_addr: addressSchema.optional().describe("Shipping address"),
  notes: z.string().optional().describe("Internal notes"),
}).superRefine((data, ctx) => {
  if (!data.customer && !data.display_name && !data.company_name && !(data.given_name || data.family_name)) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: "Provide customer, display_name, company_name, or given_name/family_name",
      path: ["display_name"],
    });
  }
});

const toolHandler = async ({ params }: any) => {
  const response = await createQuickbooksCustomer(params);
  if (response.isError) {
    return {
      content: [
        { type: "text" as const, text: `Error creating customer: ${response.error}` },
      ],
    };
  }

  return {
    content: [
      { type: "text" as const, text: `Customer created:` },
      { type: "text" as const, text: JSON.stringify(response.result, null, 2) },
    ],
  };
};

export const CreateCustomerTool: ToolDefinition<typeof toolSchema> = {
  name: toolName,
  description: toolDescription,
  schema: toolSchema,
  handler: toolHandler,
};
