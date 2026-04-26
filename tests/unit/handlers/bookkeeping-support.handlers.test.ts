import fs from "fs";
import path from "path";
import { jest, describe, it, expect, beforeEach } from "@jest/globals";
import { mockQuickbooksClient, mockQuickBooksInstance, resetAllMocks } from "../../mocks/quickbooks.mock";

jest.unstable_mockModule("../../../src/clients/quickbooks-client", () => ({
  quickbooksClient: mockQuickbooksClient,
}));

const { createQuickbooksCustomer } = await import("../../../src/handlers/create-quickbooks-customer.handler");
const { createQuickbooksItem } = await import("../../../src/handlers/create-quickbooks-item.handler");
const { createQuickbooksAttachable } = await import("../../../src/handlers/create-quickbooks-attachable.handler");
const { createQuickbooksInvoice } = await import("../../../src/handlers/create-quickbooks-invoice.handler");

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

  it("uploads an attachable file from disk", async () => {
    const filePath = "/tmp/qbo-mcp-attachable-test.pdf";
    fs.writeFileSync(filePath, "dummy pdf content");

    (mockQuickBooksInstance.upload as jest.Mock).mockImplementation(
      (...args: any[]) => {
        const [filename, contentType, _stream, entityType, entityId, cb] = args;
        cb(null, { Id: "att-1", FileName: filename, ContentType: contentType, EntityType: entityType, EntityId: entityId });
      },
    );

    const result = await createQuickbooksAttachable({
      file_path: filePath,
      attachable_ref: {
        entity_ref_type: "Invoice",
        entity_ref_value: "inv-1",
      },
    });

    expect(result.isError).toBe(false);
    expect((mockQuickBooksInstance.upload as jest.Mock).mock.calls[0][0]).toBe(path.basename(filePath));
    expect((mockQuickBooksInstance.upload as jest.Mock).mock.calls[0][1]).toBe("application/pdf");
    expect(result.result).toMatchObject({
      FileName: path.basename(filePath),
      EntityType: "Invoice",
      EntityId: "inv-1",
    });
  });

  it("uploads an attachable file without entity args when no ref is supplied", async () => {
    const filePath = "/tmp/qbo-mcp-standalone-attachable-test.pdf";
    fs.writeFileSync(filePath, "dummy pdf content");

    (mockQuickBooksInstance.upload as jest.Mock).mockImplementation(
      (...args: any[]) => {
        const [filename, contentType, _stream, cb] = args;
        cb(null, { Id: "att-standalone", FileName: filename, ContentType: contentType });
      },
    );

    const result = await createQuickbooksAttachable({
      file_path: filePath,
    });

    expect(result.isError).toBe(false);
    expect((mockQuickBooksInstance.upload as jest.Mock).mock.calls[0]).toHaveLength(4);
    expect((mockQuickBooksInstance.upload as jest.Mock).mock.calls[0][0]).toBe(path.basename(filePath));
  });

  it("creates an invoice with currency and a PDF attachment upload", async () => {
    const filePath = "/tmp/qbo-mcp-invoice-attachment.pdf";
    fs.writeFileSync(filePath, "dummy pdf content");

    (mockQuickBooksInstance.createInvoice as jest.Mock).mockImplementation((_payload: any, cb: any) => {
      cb(null, { Id: "inv-99", DocNumber: "INV-99" });
    });
    (mockQuickBooksInstance.upload as jest.Mock).mockImplementation(
      (...args: any[]) => {
        const [filename, contentType, _stream, entityType, entityId, cb] = args;
        cb(null, { Id: "att-99", FileName: filename, ContentType: contentType, EntityType: entityType, EntityId: entityId });
      },
    );

    const result = await createQuickbooksInvoice({
      customer_ref: "cust-1",
      line_items: [{ item_ref: "item-1", qty: 1, unit_price: 100 }],
      currency_ref: "SGD",
      exchange_rate: 1.32,
      attachments: [{ file_path: filePath }],
    });

    expect(result.isError).toBe(false);
    const payload = (mockQuickBooksInstance.createInvoice as jest.Mock).mock.calls[0][0] as any;
    expect(payload).toMatchObject({
      CustomerRef: { value: "cust-1" },
      CurrencyRef: { value: "SGD" },
      ExchangeRate: 1.32,
    });
    expect((mockQuickBooksInstance.upload as jest.Mock).mock.calls[0][0]).toBe(path.basename(filePath));
    expect((mockQuickBooksInstance.upload as jest.Mock).mock.calls[0][3]).toBe("Invoice");
    expect((mockQuickBooksInstance.upload as jest.Mock).mock.calls[0][4]).toBe("inv-99");
    expect(result.result).toMatchObject({
      Id: "inv-99",
      attachments: [
        {
          Id: "att-99",
          FileName: path.basename(filePath),
        },
      ],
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
