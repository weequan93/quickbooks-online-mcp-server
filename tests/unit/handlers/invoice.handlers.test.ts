import { jest, describe, it, expect, beforeEach } from "@jest/globals";
import { mockQuickbooksClient, mockQuickBooksInstance, resetAllMocks } from "../../mocks/quickbooks.mock";

jest.unstable_mockModule("../../../src/clients/quickbooks-client", () => ({
  quickbooksClient: mockQuickbooksClient,
}));

const { createQuickbooksInvoice } = await import("../../../src/handlers/create-quickbooks-invoice.handler");
const { CreateInvoiceTool } = await import("../../../src/tools/create-invoice.tool");

describe("Invoice Handlers", () => {
  beforeEach(() => {
    resetAllMocks();
  });

  describe("createQuickbooksInvoice", () => {
    it("should create an invoice with the expanded field set", async () => {
      const mockInvoice = { Id: "inv-1", DocNumber: "INV-100" };
      (mockQuickBooksInstance.findInvoices as jest.Mock).mockImplementation((_criteria: any, cb: any) =>
        cb(null, { QueryResponse: { Invoice: [] } }),
      );
      (mockQuickBooksInstance.findTaxCodes as jest.Mock).mockImplementation((_criteria: any, cb: any) =>
        cb(null, { QueryResponse: { TaxCode: [{ Id: "tax-zr", Name: "ZR", Description: "Zero Rated" }] } }),
      );
      (mockQuickBooksInstance.createInvoice as jest.Mock).mockImplementation((_payload: any, cb: any) =>
        cb(null, mockInvoice),
      );

      const result = await createQuickbooksInvoice({
        customer: "cust-1",
        product_or_service: [
          {
            item_ref: "item-1",
            qty: 2,
            unit_price: 25,
            description: "Consulting",
          },
        ],
        terms: "term-1",
        invoice_date: "2024-01-15",
        due_date: "2024-02-15",
        gst: "0",
        global_tax_calculation: "TaxExcluded",
        exchange_rate: 1.35,
        doc_number: "INV-100",
        private_note: "Internal note",
      });

      expect(result.isError).toBe(false);
      expect(result.result).toEqual(mockInvoice);

      expect(mockQuickBooksInstance.createInvoice).toHaveBeenCalledTimes(1);
      const payload = (mockQuickBooksInstance.createInvoice as jest.Mock).mock.calls[0][0] as any;

      expect(payload).toMatchObject({
        CustomerRef: { value: "cust-1" },
        SalesTermRef: { value: "term-1" },
        DocNumber: "INV-100",
        TxnDate: "2024-01-15",
        DueDate: "2024-02-15",
        GlobalTaxCalculation: "TaxExcluded",
        ExchangeRate: 1.35,
        PrivateNote: "Internal note",
      });
      expect(payload.Line).toHaveLength(1);
      expect(payload.Line[0]).toMatchObject({
        Amount: 50,
        DetailType: "SalesItemLineDetail",
        SalesItemLineDetail: {
          ItemRef: { value: "item-1" },
          Qty: 2,
          UnitPrice: 25,
          TaxCodeRef: { value: "tax-zr" },
        },
      });
    });

    it("should create attachments linked to the new invoice", async () => {
      const mockInvoice = { Id: "inv-2", DocNumber: "INV-200" };
      (mockQuickBooksInstance.createInvoice as jest.Mock).mockImplementation((_payload: any, cb: any) =>
        cb(null, mockInvoice),
      );
      (mockQuickBooksInstance.createAttachable as jest.Mock).mockImplementation((payload: any, cb: any) =>
        cb(null, { Id: "att-1", ...payload }),
      );

      const result = await createQuickbooksInvoice({
        customer_ref: "cust-1",
        line_items: [{ item_ref: "item-1", qty: 1, unit_price: 100 }],
        attachments: [
          {
            file_name: "invoice.pdf",
            note: "Signed copy",
            content_type: "application/pdf",
          },
        ],
      });

      expect(result.isError).toBe(false);
      expect(result.result).toMatchObject({
        Id: "inv-2",
        attachments: [
          {
            Id: "att-1",
            FileName: "invoice.pdf",
            Note: "Signed copy",
            ContentType: "application/pdf",
          },
        ],
      });

      expect(mockQuickBooksInstance.createAttachable).toHaveBeenCalledTimes(1);
      expect((mockQuickBooksInstance.createAttachable as jest.Mock).mock.calls[0][0]).toMatchObject({
        FileName: "invoice.pdf",
        Note: "Signed copy",
        ContentType: "application/pdf",
        AttachableRef: [
          {
            EntityRef: {
              type: "Invoice",
              value: "inv-2",
            },
          },
        ],
      });
    });

    it("should reject duplicate invoice numbers before create", async () => {
      (mockQuickBooksInstance.findInvoices as jest.Mock).mockImplementation((_criteria: any, cb: any) =>
        cb(null, { QueryResponse: { Invoice: [{ Id: "existing-1", DocNumber: "INV-100" }] } }),
      );

      const result = await createQuickbooksInvoice({
        customer_ref: "cust-1",
        line_items: [{ item_ref: "item-1", qty: 1, unit_price: 100 }],
        doc_number: "INV-100",
      });

      expect(result.isError).toBe(true);
      expect(result.error).toContain("already exists");
      expect(mockQuickBooksInstance.createInvoice).not.toHaveBeenCalled();
    });

    it("should stop when duplicate invoice lookup fails", async () => {
      (mockQuickBooksInstance.findInvoices as jest.Mock).mockImplementation((_criteria: any, cb: any) =>
        cb(new Error("lookup failed"), null),
      );

      const result = await createQuickbooksInvoice({
        customer_ref: "cust-1",
        line_items: [{ item_ref: "item-1", qty: 1, unit_price: 100 }],
        doc_number: "INV-100",
      });

      expect(result.isError).toBe(true);
      expect(result.error).toContain("lookup failed");
      expect(mockQuickBooksInstance.createInvoice).not.toHaveBeenCalled();
    });

    it("should handle missing required invoice data", async () => {
      const result = await createQuickbooksInvoice({
        customer_ref: "cust-1",
      } as any);

      expect(result.isError).toBe(true);
      expect(result.error).toContain("line_items or product_or_service is required");
    });
  });

  describe("CreateInvoiceTool schema", () => {
    it("should accept the new field aliases", () => {
      const parsed = CreateInvoiceTool.schema.safeParse({
        customer: "cust-1",
        product_or_service: [
          {
            item_ref: "item-1",
            qty: 1,
            unit_price: 25,
          },
        ],
        terms: "term-1",
        invoice_date: "2024-01-15",
        due_date: "2024-02-15",
        gst: "TaxExcluded",
        global_tax_calculation: "TaxExcluded",
        exchange_rate: 1.25,
        attachments: [
          {
            file_name: "invoice.pdf",
          },
        ],
      });

      expect(parsed.success).toBe(true);
    });
  });
});
