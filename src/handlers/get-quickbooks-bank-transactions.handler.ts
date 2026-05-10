import { getQuickbooksGeneralLedger, GeneralLedgerOptions } from "./get-quickbooks-general-ledger.handler.js";
import { ToolResponse } from "../types/tool-response.js";

export interface PostedBankTransactionsOptions extends GeneralLedgerOptions {
  include_raw_report?: boolean;
}

export interface PostedBankTransactionRow {
  date?: string;
  transaction_type?: string;
  doc_num?: string;
  name?: string;
  memo?: string;
  account?: string;
  split?: string;
  amount?: string;
  balance?: string;
  group?: string;
  values: Record<string, string>;
}

function normalizeColumnName(title: string): string {
  return title
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

function getColumnTitles(report: any): string[] {
  const columns = report?.Columns?.Column;
  if (!Array.isArray(columns)) return [];
  return columns.map((column: any, index: number) => {
    const title = column?.ColTitle || column?.ColType || `Column ${index + 1}`;
    return String(title);
  });
}

function getValue(values: Record<string, string>, candidates: string[]): string | undefined {
  for (const candidate of candidates) {
    if (values[candidate]) return values[candidate];
  }
  return undefined;
}

function rowValues(row: any, columnTitles: string[]): Record<string, string> {
  const values: Record<string, string> = {};
  const colData = row?.ColData;
  if (!Array.isArray(colData)) return values;

  colData.forEach((column: any, index: number) => {
    const title = normalizeColumnName(columnTitles[index] || `Column ${index + 1}`);
    values[title] = column?.value == null ? "" : String(column.value);
  });

  return values;
}

function flattenReportRows(report: any): PostedBankTransactionRow[] {
  const columnTitles = getColumnTitles(report);
  const rows: PostedBankTransactionRow[] = [];

  const visit = (reportRows: any, group?: string) => {
    const rowList = reportRows?.Row;
    if (!Array.isArray(rowList)) return;

    rowList.forEach((row: any) => {
      const headerValues = rowValues(row?.Header, columnTitles);
      const nextGroup =
        getValue(headerValues, ["account", "name", "date"]) ||
        row?.group ||
        group;

      const values = rowValues(row, columnTitles);
      if (Object.values(values).some((value) => value !== "")) {
        rows.push({
          date: getValue(values, ["date", "txn_date"]),
          transaction_type: getValue(values, ["transaction_type", "txn_type", "type"]),
          doc_num: getValue(values, ["num", "doc_num", "doc_no"]),
          name: getValue(values, ["name", "payee", "vendor", "customer"]),
          memo: getValue(values, ["memo_description", "memo", "description"]),
          account: getValue(values, ["account"]),
          split: getValue(values, ["split"]),
          amount: getValue(values, ["amount"]),
          balance: getValue(values, ["balance"]),
          group: nextGroup,
          values,
        });
      }

      visit(row?.Rows, nextGroup);
    });
  };

  visit(report?.Rows);
  return rows;
}

export async function getQuickbooksPostedBankTransactions(
  options: PostedBankTransactionsOptions
): Promise<ToolResponse<any>> {
  const response = await getQuickbooksGeneralLedger(options);
  if (response.isError) return response;

  const rows = flattenReportRows(response.result);
  return {
    result: {
      rows,
      row_count: rows.length,
      raw_report: options.include_raw_report === false ? undefined : response.result,
    },
    isError: false,
    error: null,
  };
}
