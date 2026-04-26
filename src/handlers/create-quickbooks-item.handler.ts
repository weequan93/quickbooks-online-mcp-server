import { quickbooksClient } from "../clients/quickbooks-client.js";
import { ToolResponse } from "../types/tool-response.js";
import { formatError } from "../helpers/format-error.js";

export interface CreateItemInput {
  item?: Record<string, any>;
  name?: string;
  type?: string; // Service, Inventory, NonInventory, Assembly
  income_account_ref?: string;
  expense_account_ref?: string;
  unit_price?: number;
  description?: string;
  sku?: string;
  active?: boolean;
}

function buildItemPayload(data: CreateItemInput): Record<string, any> {
  const payload: Record<string, any> = {};

  if (data.item && typeof data.item === "object") {
    Object.assign(payload, data.item);
  }

  if (data.name) payload.Name = data.name;
  if (data.type) payload.Type = data.type;
  if (data.income_account_ref) payload.IncomeAccountRef = { value: data.income_account_ref };
  if (data.expense_account_ref) payload.ExpenseAccountRef = { value: data.expense_account_ref };
  if (data.unit_price !== undefined) payload.UnitPrice = data.unit_price;
  if (data.description) payload.Description = data.description;
  if (data.sku) payload.Sku = data.sku;
  if (data.active !== undefined) payload.Active = data.active;

  return payload;
}

function pickSalesIncomeAccount(accounts: any[]): any | undefined {
  const activeAccounts = accounts.filter((account) => account.Active !== false);
  const salesNamed = activeAccounts.find((account) => /sales/i.test(String(account.Name || "")));
  if (salesNamed) return salesNamed;
  return activeAccounts.find((account) => account.AccountType === "Income" || account.Classification === "Revenue");
}

async function resolveSalesIncomeAccountRef(quickbooks: any): Promise<ToolResponse<string>> {
  return new Promise((resolve) => {
    (quickbooks as any).findAccounts({ AccountType: "Income", Active: true }, (err: any, accounts: any) => {
      if (err) {
        resolve({ result: null, isError: true, error: formatError(err) });
        return;
      }

      const account = pickSalesIncomeAccount(accounts?.QueryResponse?.Account || []);
      if (!account?.Id) {
        resolve({ result: null, isError: true, error: "No active sales/income account found for service item creation" });
        return;
      }

      resolve({ result: account.Id, isError: false, error: null });
    });
  });
}

export async function createQuickbooksItem(data: CreateItemInput): Promise<ToolResponse<any>> {
  try {
    await quickbooksClient.authenticate();
    const quickbooks = quickbooksClient.getQuickbooks();
    const payload = buildItemPayload(data);

    if (!payload.Name) {
      return { result: null, isError: true, error: "name is required" };
    }
    if (!payload.Type) {
      payload.Type = "Service";
    }
    if (payload.Type === "Service" && !payload.IncomeAccountRef) {
      const accountResponse = await resolveSalesIncomeAccountRef(quickbooks);
      if (accountResponse.isError || !accountResponse.result) {
        return accountResponse;
      }
      payload.IncomeAccountRef = { value: accountResponse.result };
    }

    return new Promise((resolve) => {
      (quickbooks as any).createItem(payload, (err: any, item: any) => {
        if (err) resolve({ result: null, isError: true, error: formatError(err) });
        else resolve({ result: item, isError: false, error: null });
      });
    });
  } catch (error) {
    return { result: null, isError: true, error: formatError(error) };
  }
}
