import { jest, describe, it, expect, beforeEach } from "@jest/globals";
import { mockQuickbooksClientClass, mockQuickBooksInstance, resetAllMocks } from "../../mocks/quickbooks.mock";

jest.unstable_mockModule("../../../src/clients/quickbooks-client", () => ({
  QuickbooksClient: mockQuickbooksClientClass,
}));

const { createQuickbooksCustomer } = await import("../../../src/handlers/create-quickbooks-customer.handler");
const { createQuickbooksItem } = await import("../../../src/handlers/create-quickbooks-item.handler");

const { CreateCustomerTool } = await import("../../../src/tools/create-customer.tool");
const { CreateItemTool } = await import("../../../src/tools/create-item.tool");
const { CreateAttachableTool } = await import("../../../src/tools/create-attachable.tool");
const { CreateInvoiceTool } = await import("../../../src/tools/create-invoice.tool");

describe("Bookkeeping Support", () => {
  beforeEach(() => {
    resetAllMocks();
  });

  it("creates a customer with display, address, and currency fields", async () => {
    const expectedCustomer = { Id: "cust-1", DisplayName: "Acme SG" };
    (mockQuickBooksInstance.createCustomer as jest.Mock).mockImplementation((payload: any, cb: any) => {
      cb(null, expectedCustomer);
    });

    const result = await createQuickbooksCustomer({
      display_name: "Acme SG",
      company_name: "Acme Pte Ltd",
      primary_email: "billing@acme.example",
      primary_phone: "555-0100",
      currency_ref: "SGD",
      bill_addr: {
        line1: "1 Example Road",
        city: "Singapore",
        country_sub_division_code: "SG",
        postal_code: "123456",
        country: "Singapore",
      },
    });

    expect(result.isError).toBe(false);
    const payload = (mockQuickBooksInstance.createCustomer as jest.Mock).mock.calls[0][0] as any;
    expect(payload).toMatchObject({
      DisplayName: "Acme SG",
      CompanyName: "Acme Pte Ltd",
      CurrencyRef: { value: "SGD" },
      PrimaryEmailAddr: { Address: "billing@acme.example" },
      PrimaryPhone: { FreeFormNumber: "555-0100" },
      BillAddr: {
        Line1: "1 Example Road",
        City: "Singapore",
        CountrySubDivisionCode: "SG",
        PostalCode: "123456",
        Country: "Singapore",
      },
    });
    expect(result.result).toEqual(expectedCustomer);
  });

  it("creates a service item with account refs", async () => {
    const expectedItem = { Id: "item-1", Name: "Consulting" };
    (mockQuickBooksInstance.createItem as jest.Mock).mockImplementation((payload: any, cb: any) => {
      cb(null, expectedItem);
    });

    const result = await createQuickbooksItem({
      name: "Consulting",
      type: "Service",
      income_account_ref: "400",
      description: "Billable consulting service",
    });

    expect(result.isError).toBe(false);
    const payload = (mockQuickBooksInstance.createItem as jest.Mock).mock.calls[0][0] as any;
    expect(payload).toMatchObject({
      Name: "Consulting",
      Type: "Service",
      IncomeAccountRef: { value: "400" },
      Description: "Billable consulting service",
    });
    expect(result.result).toEqual(expectedItem);
  });

  it("defaults service items to a sales income account when none is supplied", async () => {
    const expectedItem = { Id: "item-2", Name: "Project ABC" };
    (mockQuickBooksInstance.findAccounts as jest.Mock).mockImplementation((_criteria: any, cb: any) => {
      cb(null, {
        QueryResponse: {
          Account: [
            { Id: "500", Name: "Other Income", AccountType: "Income", Active: true },
            { Id: "400", Name: "Sales", AccountType: "Income", Active: true },
          ],
        },
      });
    });
    (mockQuickBooksInstance.createItem as jest.Mock).mockImplementation((payload: any, cb: any) => {
      cb(null, expectedItem);
    });

    const result = await createQuickbooksItem({
      name: "Project ABC",
      type: "Service",
    });

    expect(result.isError).toBe(false);
    const payload = (mockQuickBooksInstance.createItem as jest.Mock).mock.calls[0][0] as any;
    expect(payload).toMatchObject({
      Name: "Project ABC",
      Type: "Service",
      IncomeAccountRef: { value: "400" },
    });
  });

  it("accepts the skill-oriented tool schemas", () => {
    expect(
      CreateCustomerTool.schema.safeParse({
        display_name: "Acme SG",
        currency_ref: "SGD",
        bill_addr: { line1: "1 Example Road", city: "Singapore" },
      }).success,
    ).toBe(true);

    expect(
      CreateItemTool.schema.safeParse({
        name: "Consulting",
        type: "Service",
        income_account_ref: "400",
      }).success,
    ).toBe(true);

    expect(
      CreateAttachableTool.schema.safeParse({
        file_path: "/tmp/qbo-mcp-invoice-attachment.pdf",
      }).success,
    ).toBe(true);

    expect(
      CreateInvoiceTool.schema.safeParse({
        customer_ref: "cust-1",
        line_items: [{ item_ref: "item-1", qty: 1, unit_price: 100 }],
        currency_ref: "SGD",
        attachments: [{ file_path: "/tmp/qbo-mcp-invoice-attachment.pdf" }],
      }).success,
    ).toBe(true);
  });
});
