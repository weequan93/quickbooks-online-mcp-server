import { jest, describe, it, expect, beforeEach } from '@jest/globals';
import { mockQuickbooksClient, mockQuickbooksClientClass, mockQuickBooksInstance, resetAllMocks } from '../../mocks/quickbooks.mock';

// ESM-compatible module mocking
jest.unstable_mockModule('../../../src/clients/quickbooks-client', () => ({
  quickbooksClient: mockQuickbooksClient,
  QuickbooksClient: mockQuickbooksClientClass,
}));

// Dynamic imports after mock setup
const { createQuickbooksInvoice } = await import('../../../src/handlers/create-quickbooks-invoice.handler');

const { CreateInvoiceTool } = await import('../../../src/tools/create-invoice.tool');

describe('Invoice Handlers', () => {
  beforeEach(() => {
    resetAllMocks();
  });

  describe('createQuickbooksInvoice', () => {
    it('should create an invoice successfully', async () => {
      const mockInvoice = { Id: '123', TotalAmt: 100 };
      mockQuickBooksInstance.createInvoice.mockImplementation((payload: any, cb: any) => cb(null, mockInvoice));

      const result = await createQuickbooksInvoice({
        customer_ref: 'cust-1',
        line_items: [{ item_ref: 'item-1', qty: 1, unit_price: 100 }]
      });

      expect(result.isError).toBe(false);
      expect(result.result).toEqual(mockInvoice);
      const payload = (mockQuickBooksInstance.createInvoice.mock.calls[0] as any)[0];
      expect(payload).not.toHaveProperty('GlobalTaxCalculation');
    });

    it('should pass per-line TaxCodeRef and GlobalTaxCalculation to QuickBooks', async () => {
      const mockInvoice = { Id: '123', TotalAmt: 100 };
      mockQuickBooksInstance.createInvoice.mockImplementation((payload: any, cb: any) => cb(null, mockInvoice));

      const result = await createQuickbooksInvoice({
        customer_ref: 'cust-1',
        line_items: [
          { item_ref: 'item-1', qty: 2, unit_price: 50, tax_code_ref: '14' },
          { item_ref: 'item-2', qty: 1, unit_price: 75 }
        ],
        global_tax_calculation: 'TaxExcluded'
      });

      expect(result.isError).toBe(false);
      const payload = (mockQuickBooksInstance.createInvoice.mock.calls[0] as any)[0];
      expect(payload.Line[0].SalesItemLineDetail.TaxCodeRef).toEqual({ value: '14' });
      expect(payload.Line[1].SalesItemLineDetail.TaxCodeRef).toBeUndefined();
      expect(payload.GlobalTaxCalculation).toBe('TaxExcluded');
    });

    it('should pass per-line ClassRef to QuickBooks when class_ref is given', async () => {
      mockQuickBooksInstance.createInvoice.mockImplementation((payload: any, cb: any) =>
        cb(null, {
          Id: '123',
          Line: [
            {
              DetailType: 'SalesItemLineDetail',
              SalesItemLineDetail: { ClassRef: { value: '682828' } },
            },
            { DetailType: 'SalesItemLineDetail', SalesItemLineDetail: {} },
          ],
        })
      );

      await createQuickbooksInvoice({
        customer_ref: 'cust-1',
        line_items: [
          { item_ref: 'item-1', qty: 1, unit_price: 100, class_ref: '682828' },
          { item_ref: 'item-2', qty: 1, unit_price: 50 },
        ],
      });

      const payload = (mockQuickBooksInstance.createInvoice.mock.calls[0] as any)[0];
      expect(payload.Line[0].SalesItemLineDetail.ClassRef).toEqual({ value: '682828' });
      expect(payload.Line[1].SalesItemLineDetail.ClassRef).toBeUndefined();
    });

    it('should handle authentication errors', async () => {
      (mockQuickbooksClientClass.getInstance as any).mockRejectedValue(new Error('Auth failed'));

      const result = await createQuickbooksInvoice({ customer_ref: 'cust-1', line_items: [{ item_ref: 'item-1', qty: 1, unit_price: 10 }] });

      expect(result.isError).toBe(true);
      expect(result.error).toContain('Auth failed');
    });

    it('should handle API errors', async () => {
      mockQuickBooksInstance.createInvoice.mockImplementation((payload: any, cb: any) =>
        cb(new Error('Validation error'), null)
      );

      const result = await createQuickbooksInvoice({ customer_ref: 'cust-1', line_items: [{ item_ref: 'item-1', qty: 1, unit_price: 10 }] });

      expect(result.isError).toBe(true);
    });

    it('should reject a non-numeric class_ref before calling QuickBooks', async () => {
      const result = await createQuickbooksInvoice({
        customer_ref: 'cust-1',
        line_items: [{ item_ref: 'item-1', qty: 1, unit_price: 1, class_ref: 'Restoration' }],
      });

      expect(result.isError).toBe(true);
      expect(result.error).toContain('search_classes');
      expect(mockQuickBooksInstance.createInvoice).not.toHaveBeenCalled();
    });

    it('should attach _warning when QuickBooks saves without applying class_ref', async () => {
      mockQuickBooksInstance.getPreferences.mockImplementation((cb: any) =>
        cb(null, { AccountingInfoPrefs: { ClassTrackingPerTxn: false, ClassTrackingPerTxnLine: false } })
      );
      mockQuickBooksInstance.createInvoice.mockImplementation((_payload: any, cb: any) =>
        cb(null, {
          Id: '169',
          Line: [
            {
              DetailType: 'SalesItemLineDetail',
              SalesItemLineDetail: { ItemRef: { value: '4' } },
            },
          ],
        })
      );

      const result = await createQuickbooksInvoice({
        customer_ref: 'cust-1',
        line_items: [{ item_ref: 'item-1', qty: 1, unit_price: 1, class_ref: '682828' }],
      });

      expect(result.isError).toBe(false);
      expect((result.result as any)._warning).toContain('did not apply class_ref on line(s) 1');
      expect((result.result as any)._warning).toContain(
        'The transaction already exists, so do not retry the create; read or update that record (Id 169) instead.'
      );
      expect(mockQuickBooksInstance.getPreferences).toHaveBeenCalledTimes(1);
    });

    it('should not call getPreferences when class_ref was saved correctly', async () => {
      mockQuickBooksInstance.createInvoice.mockImplementation((_payload: any, cb: any) =>
        cb(null, {
          Id: '170',
          Line: [
            {
              DetailType: 'SalesItemLineDetail',
              SalesItemLineDetail: { ClassRef: { value: '682828' } },
            },
          ],
        })
      );

      const result = await createQuickbooksInvoice({
        customer_ref: 'cust-1',
        line_items: [{ item_ref: 'item-1', qty: 1, unit_price: 1, class_ref: '682828' }],
      });

      expect(result.isError).toBe(false);
      expect((result.result as any)._warning).toBeUndefined();
      expect(mockQuickBooksInstance.getPreferences).not.toHaveBeenCalled();
    });

    it('should use formatError without a class tracking note when create fails with tracking on', async () => {
      mockQuickBooksInstance.getPreferences.mockImplementation((cb: any) =>
        cb(null, { AccountingInfoPrefs: { ClassTrackingPerTxnLine: true } })
      );
      mockQuickBooksInstance.createInvoice.mockImplementation((_payload: any, cb: any) =>
        cb(new Error('Request failed with status code 400'), null)
      );

      const result = await createQuickbooksInvoice({
        customer_ref: 'cust-1',
        line_items: [{ item_ref: 'item-1', qty: 1, unit_price: 1, class_ref: '999999' }],
      });

      expect(result.isError).toBe(true);
      expect(result.error).toBe('Error: Request failed with status code 400');
    });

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

    it("maps customer and product aliases alongside per-line classes and sales fields", async () => {
      mockQuickBooksInstance.createInvoice.mockImplementation((payload: any, cb: any) => cb(null, { Id: "7", ...payload }));
      const params = CreateInvoiceTool.schema.parse({
        customer: "123",
        product_or_service: [{ item_ref: "10", qty: 1, unit_price: 22, class_ref: "3", service_date: "2026-04-06" }],
        sales_term_ref: "20",
        linked_txn: [{ txn_id: "19", txn_type: "Estimate" }],
        customer_memo: "Thank you",
        bill_email: "customer@example.com",
      });
      const response = await createQuickbooksInvoice(params);
      expect(response.result).toMatchObject({
        CustomerRef: { value: "123" },
        Line: [{ SalesItemLineDetail: { ClassRef: { value: "3" }, ServiceDate: "2026-04-06" } }],
        SalesTermRef: { value: "20" },
        LinkedTxn: [{ TxnId: "19", TxnType: "Estimate" }],
        CustomerMemo: { value: "Thank you" },
        BillEmail: { Address: "customer@example.com" },
      });
      expect(response.result._warning).toBeUndefined();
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
