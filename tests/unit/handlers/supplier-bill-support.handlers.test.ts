import { jest, describe, it, expect, beforeEach } from "@jest/globals";
import { mockQuickbooksClientClass, mockQuickBooksInstance, resetAllMocks } from "../../mocks/quickbooks.mock";

jest.unstable_mockModule("../../../src/clients/quickbooks-client", () => ({
  QuickbooksClient: mockQuickbooksClientClass,
}));

const { createQuickbooksBill } = await import("../../../src/handlers/create-quickbooks-bill.handler");
const { deleteQuickbooksBill } = await import("../../../src/handlers/delete-quickbooks-bill.handler");
const { createQuickbooksBillPayment } = await import("../../../src/handlers/create-quickbooks-bill-payment.handler");
const { CreateBillTool, RawBillTool } = await import("../../../src/tools/create-bill.tool");
const { GetBillTool } = await import("../../../src/tools/get-bill.tool");
const { DeleteBillTool } = await import("../../../src/tools/delete-bill.tool");
const { UpdateBillTool } = await import("../../../src/tools/update-bill.tool");
const { CreateBillPaymentTool } = await import("../../../src/tools/create-bill-payment.tool");

const { UpdateBillPaymentTool } = await import("../../../src/tools/update-bill-payment.tool");

const supplierBillInput = {
  vendor_ref: "vendor-1",
  account_ref: "account-1",
  amount: 1234.56,
  description: "Project materials",
  doc_number: "SUP-1001",
  txn_date: "2026-04-01",
  due_date: "2026-04-30",
  terms_ref: "term-30",
  currency_ref: "USD",
  tax_code_ref: "tax-zr",
  class_ref: "class-7",
  exchange_rate: 1.35,
  global_tax_calculation: "TaxInclusive" as const,
  private_note: "Booked from supplier bill PDF",
};

describe("Supplier Bill Support", () => {
  beforeEach(() => {
    resetAllMocks();
  });

  it("creates one QBO category bill row with supplier skill fields", async () => {
    (mockQuickBooksInstance.findBills as jest.Mock).mockImplementation((_criteria: any, cb: any) => {
      cb(null, { QueryResponse: { Bill: [] } });
    });
    (mockQuickBooksInstance.createBill as jest.Mock).mockImplementation((payload: any, cb: any) => {
      cb(null, { Id: "bill-1", ...payload });
    });

    const result = await createQuickbooksBill(supplierBillInput);

    expect(result.isError).toBe(false);
    expect(mockQuickBooksInstance.findBills).toHaveBeenCalledWith({ DocNumber: "SUP-1001" }, expect.any(Function));

    const payload = (mockQuickBooksInstance.createBill as jest.Mock).mock.calls[0][0] as any;
    expect(payload).toMatchObject({
      VendorRef: { value: "vendor-1" },
      DocNumber: "SUP-1001",
      TxnDate: "2026-04-01",
      DueDate: "2026-04-30",
      SalesTermRef: { value: "term-30" },
      CurrencyRef: { value: "USD" },
      ExchangeRate: 1.35,
      GlobalTaxCalculation: "TaxInclusive",
      PrivateNote: "Booked from supplier bill PDF",
      Line: [
        {
          Amount: 1234.56,
          Description: "Project materials",
          DetailType: "AccountBasedExpenseLineDetail",
          AccountBasedExpenseLineDetail: {
            AccountRef: { value: "account-1" },
            TaxCodeRef: { value: "tax-zr" },
            ClassRef: { value: "class-7" },
          },
        },
      ],
    });
    expect(payload.Line).toHaveLength(1);
    expect(payload.Line[0].AccountRef).toBeUndefined();
    expect(payload.Balance).toBeUndefined();
    expect(payload.TotalAmt).toBeUndefined();
  });

  it("does not create a bill when duplicate lookup finds the bill number", async () => {
    (mockQuickBooksInstance.findBills as jest.Mock).mockImplementation((_criteria: any, cb: any) => {
      cb(null, { QueryResponse: { Bill: [{ Id: "existing-bill", DocNumber: "SUP-1001" }] } });
    });

    const result = await createQuickbooksBill(supplierBillInput);

    expect(result.isError).toBe(true);
    expect(result.error).toContain("already exists");
    expect(mockQuickBooksInstance.createBill).not.toHaveBeenCalled();
  });

  it("does not create a bill when duplicate lookup fails", async () => {
    (mockQuickBooksInstance.findBills as jest.Mock).mockImplementation((_criteria: any, cb: any) => {
      cb(new Error("query failed"), null);
    });

    const result = await createQuickbooksBill(supplierBillInput);

    expect(result.isError).toBe(true);
    expect(result.error).toContain("Unable to check duplicate bill number");
    expect(mockQuickBooksInstance.createBill).not.toHaveBeenCalled();
  });

  it("creates a bill without a class when class_ref is omitted", async () => {
    (mockQuickBooksInstance.findBills as jest.Mock).mockImplementation((_criteria: any, cb: any) => {
      cb(null, { QueryResponse: { Bill: [] } });
    });
    (mockQuickBooksInstance.createBill as jest.Mock).mockImplementation((payload: any, cb: any) => {
      cb(null, { Id: "bill-1", ...payload });
    });

    const result = await createQuickbooksBill({ ...supplierBillInput, class_ref: undefined });

    expect(result.isError).toBe(false);

    const payload = (mockQuickBooksInstance.createBill as jest.Mock).mock.calls[0][0] as any;
    expect(payload.Line[0].AccountBasedExpenseLineDetail).toMatchObject({
      AccountRef: { value: "account-1" },
      TaxCodeRef: { value: "tax-zr" },
    });
    expect(payload.Line[0].AccountBasedExpenseLineDetail.ClassRef).toBeUndefined();
  });

  it("exposes create_bill schema required by the supplier skill", () => {
    expect(CreateBillTool.name).toBe("create_bill");
    expect(CreateBillTool.schema.safeParse(supplierBillInput).success).toBe(true);
    expect(CreateBillTool.schema.safeParse({ bill: { VendorRef: { value: "vendor-1" } } }).success).toBe(false);
    expect(CreateBillTool.schema.safeParse({ ...supplierBillInput, class_ref: undefined }).success).toBe(true);
    expect(CreateBillTool.schema.safeParse({ ...supplierBillInput, class_ref: "" }).success).toBe(false);
  });

  it("accepts raw multi-line bills through create-bill", async () => {
    const line = { Amount: 10, DetailType: "AccountBasedExpenseLineDetail", AccountRef: { value: "4" } };
    const params = RawBillTool.schema.parse({ bill: { VendorRef: { value: "1" }, Line: [line, line] } });
    mockQuickBooksInstance.createBill.mockImplementation((bill: any, cb: any) => cb(null, bill));
    const result = await (RawBillTool.handler as any)({ params });
    expect(RawBillTool.name).toBe("create-bill");
    const bill = JSON.parse(result.content[0].text);
    expect(bill.Line).toHaveLength(2);
    expect(bill.Line[0].AccountBasedExpenseLineDetail.AccountRef).toEqual(line.AccountRef);
  });

  it("checks duplicates for create_bill through the tool wrapper", async () => {
    mockQuickBooksInstance.findBills.mockImplementation((_criteria: any, cb: any) =>
      cb(null, { QueryResponse: { Bill: [{ Id: "1" }] } }));
    const result = await (CreateBillTool.handler as any)({ params: supplierBillInput });
    expect(result.content[0].text).toContain("already exists");
    expect(mockQuickBooksInstance.createBill).not.toHaveBeenCalled();
  });

  it("gets bills using the MCP params wrapper", async () => {
    (mockQuickBooksInstance.getBill as jest.Mock).mockImplementation((id: any, cb: any) => {
      cb(null, { Id: id, DocNumber: "SUP-1001" });
    });

    const result = await (GetBillTool.handler as any)({ params: { id: "bill-1" } });

    expect(GetBillTool.name).toBe("get_bill");
    expect(mockQuickBooksInstance.getBill).toHaveBeenCalledWith("bill-1", expect.any(Function));
    expect(result.content[0].text).toContain("SUP-1001");
  });

  it("requires confirmation even when a sync token is supplied", async () => {
    mockQuickBooksInstance.getBill.mockImplementation((id: unknown, cb: any) => cb(null, { Id: id, SyncToken: "0" }));
    (mockQuickBooksInstance.deleteBill as jest.Mock).mockImplementation((payload: any, cb: any) => {
      cb(null, { Bill: { Id: payload.Id, status: "Deleted" } });
    });

    const params = { id: "211", sync_token: "0" };
    const preview = await (DeleteBillTool.handler as any)({ params });
    expect(preview.content[0].text).toContain("Confirmation required");
    expect(mockQuickBooksInstance.deleteBill).not.toHaveBeenCalled();
    const confirmation_code = preview.content[1].text.split(" ")[1];
    const result = await (DeleteBillTool.handler as any)({ params: { ...params, confirmation_code } });

    expect(DeleteBillTool.name).toBe("delete_bill");
    expect(mockQuickBooksInstance.deleteBill).toHaveBeenCalledWith({ Id: "211", SyncToken: "0" }, expect.any(Function));
    expect(result.content[1].text).toContain("Deleted");
  });

  it("checks the current bill before confirming ID-only and raw delete requests", async () => {
    mockQuickBooksInstance.getBill.mockImplementation((id: unknown, cb: any) => cb(null, { Id: id, SyncToken: "1" }));
    const result = await deleteQuickbooksBill("211");
    expect(result.result.status).toBe("confirmation_required");
    const stale = await deleteQuickbooksBill({ bill: { Id: "211", SyncToken: "0" } });
    expect(stale.error).toContain("bill has changed");
    expect((await deleteQuickbooksBill({})).isError).toBe(true);
    expect(mockQuickBooksInstance.deleteBill).not.toHaveBeenCalled();
  });

  it("preserves current lines on a header-only bill update", async () => {
    const Line = [{ Id: "1", Amount: 10 }];
    mockQuickBooksInstance.getBill.mockImplementation((id: unknown, cb: any) => cb(null, { Id: id, SyncToken: "1", Line }));
    (mockQuickBooksInstance.updateBill as jest.Mock).mockImplementation((payload: any, cb: any) => {
      cb(null, { ...payload, SyncToken: "2" });
    });

    const result = await (UpdateBillTool.handler as any)({
      params: {
        bill: {
          Id: "211",
          SyncToken: "1",
          sparse: true,
          PrivateNote: "Bad bill - do not process",
        },
      },
    });

    expect(UpdateBillTool.name).toBe("update_bill");
    expect(mockQuickBooksInstance.updateBill).toHaveBeenCalledWith(
      {
        Id: "211",
        SyncToken: "1",
        Line,
        PrivateNote: "Bad bill - do not process",
      },
      expect.any(Function),
    );
    expect(result.content[0].text).toContain("Bad bill");
  });

  it("accepts only working bill delete/update schemas", () => {
    expect(DeleteBillTool.schema.safeParse({ id: "211" }).success).toBe(true);
    expect(DeleteBillTool.schema.safeParse({ id: "211", sync_token: "0" }).success).toBe(true);
    expect(DeleteBillTool.schema.safeParse({}).success).toBe(false);
    expect(UpdateBillTool.schema.safeParse({ bill: { Id: "211", SyncToken: "0", sparse: true } }).success).toBe(true);
    expect(UpdateBillTool.schema.safeParse({ bill: { Id: "211" } }).success).toBe(true);
    expect(UpdateBillTool.schema.safeParse({ bill: {} }).success).toBe(false);
  });

  it("creates bill payments from a structured MCP object", async () => {
    const billPayment = {
      VendorRef: { value: "84" },
      PayType: "Check",
      CheckPayment: {
        BankAccountRef: { value: "13" },
      },
      TotalAmt: 3100,
      TxnDate: "2026-04-02",
      Line: [
        {
          Amount: 3100,
          LinkedTxn: [{ TxnId: "221", TxnType: "Bill" }],
        },
      ],
    };
    (mockQuickBooksInstance.createBillPayment as jest.Mock).mockImplementation((payload: any, cb: any) => {
      cb(null, { Id: "bill-payment-1", ...payload });
    });

    const result = await (CreateBillPaymentTool.handler as any)({ params: { billPayment } });

    expect(result.content[0].text).toBe("Bill payment created:");
    expect(mockQuickBooksInstance.createBillPayment).toHaveBeenCalledWith(billPayment, expect.any(Function));
  });

  it("parses bill payment JSON strings before calling QuickBooks", async () => {
    const billPaymentJson = JSON.stringify({
      VendorRef: { value: "84" },
      PayType: "Check",
      CheckPayment: {
        BankAccountRef: { value: "13" },
      },
      TotalAmt: 3100,
      TxnDate: "2026-04-02",
      Line: [
        {
          Amount: 3100,
          LinkedTxn: [{ TxnId: "221", TxnType: "Bill" }],
        },
      ],
    });
    (mockQuickBooksInstance.createBillPayment as jest.Mock).mockImplementation((payload: any, cb: any) => {
      cb(null, { Id: "bill-payment-2", ...payload });
    });

    const result = await createQuickbooksBillPayment(billPaymentJson);

    expect(result.isError).toBe(false);
    expect(mockQuickBooksInstance.createBillPayment).toHaveBeenCalledWith(
      expect.objectContaining({
        VendorRef: { value: "84" },
        TotalAmt: 3100,
        Line: [
          {
            Amount: 3100,
            LinkedTxn: [{ TxnId: "221", TxnType: "Bill" }],
          },
        ],
      }),
      expect.any(Function),
    );
  });

  it("rejects invalid bill payment JSON strings before calling QuickBooks", async () => {
    const result = await createQuickbooksBillPayment("{bad json");

    expect(result.isError).toBe(true);
    expect(result.error).toContain("JSON");
    expect(mockQuickBooksInstance.createBillPayment).not.toHaveBeenCalled();
  });

  it("applies the same sparse update rules to a JSON billPayment as to a patch", async () => {
    mockQuickBooksInstance.getBillPayment.mockImplementation((_id: unknown, cb: any) => cb(null, { SyncToken: "5" }));
    mockQuickBooksInstance.updateBillPayment.mockImplementation((body: any, cb: any) => cb(null, body));
    const billPayment = JSON.stringify({ Id: "7", PrivateNote: "Updated", sparse: false, void: true });
    const params = UpdateBillPaymentTool.schema.parse({ billPayment });
    await (UpdateBillPaymentTool.handler as any)({ params });
    expect(mockQuickBooksInstance.updateBillPayment).toHaveBeenCalledWith(
      { Id: "7", SyncToken: "5", PrivateNote: "Updated", sparse: true }, expect.any(Function),
    );
    expect(UpdateBillPaymentTool.schema.safeParse({ billPayment, bill_payment_id: "7", patch: {} }).success).toBe(false);
  });

  it("rejects a missing payment ID and non-object JSON", async () => {
    for (const billPayment of ["{}", "[]", "null", "123"]) {
      const response = await (UpdateBillPaymentTool.handler as any)({ params: { billPayment } });
      expect(response.content[0].text).toContain("Error updating bill payment");
    }
    expect(mockQuickBooksInstance.updateBillPayment).not.toHaveBeenCalled();
  });

  it("accepts bill payment objects and JSON strings in the MCP schema", () => {
    expect(CreateBillPaymentTool.schema.safeParse({ billPayment: { TotalAmt: 3100 } }).success).toBe(true);
    expect(CreateBillPaymentTool.schema.safeParse({ billPayment: "{\"TotalAmt\":3100}" }).success).toBe(true);
    expect(CreateBillPaymentTool.schema.safeParse({ billPayment: 3100 }).success).toBe(false);
  });
});
