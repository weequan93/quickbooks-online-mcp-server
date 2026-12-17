import { z } from "zod";
import { checkAccountService, type AccountConfig } from "./config.js";
import { feedPage, lookup, type FeedRow, type FindParams, type ListParams } from "./operations.js";

type FeedQuery = Exclude<ListParams, { pages: unknown }>;
type Page = z.infer<typeof feedPage>;
const pageRows = (page: Page) => "items" in page ? page.items : page.txnList.olbTxns;

function inPeriod(row: FeedRow, { startDate, endDate }: ListParams) {
  if (!startDate && !endDate) return true;
  const date = row.olbTxnDate?.split(/[T ]/, 1)[0];
  if (!date || !z.string().date().safeParse(date).success) {
    throw new Error("Cannot filter a missing or non-ISO olbTxnDate. Read without local date filters to inspect it.");
  }
  return (!startDate || date >= startDate) && (!endDate || date <= endDate);
}

// Relative paths on the independently configured account service only.
const writePaths = {
  batchAcceptTransactions: "batchAcceptTransactions?acceptOnly=true",
  acceptTransactions: "acceptTransactions",
  salesreceipt: "salesreceipt?operation=update",
} as const;
export type WriteOperation = keyof typeof writePaths;

export class ServiceReply {
  constructor(readonly status: number, readonly body: unknown) { }
}

// A service can echo credentials in an error. Keep the rest of the response
// available, including unfamiliar JSON fields, plain text and empty bodies.
function responseRedactor(headers: Headers) {
  const secrets: string[] = [];
  headers.forEach((value, key) => {
    if (/key|pass|secret|token|authorization|credential|signature/i.test(key)) {
      secrets.push(value);
      if (/^Bearer /i.test(value)) secrets.push(value.slice(7));
    }
  });
  return (value: string) => {
    for (const secret of secrets) value = value.split(secret).join("[redacted]");
    return value;
  };
}

function readJson(text: string, redact: (value: string) => string): unknown {
  return JSON.parse(text, (_, value) => typeof value === "string" ? redact(value) : value);
}

function responseBody(text: string, contentType: string, headers: Headers): unknown {
  if (!text) return null;
  const redact = responseRedactor(headers);
  if (/json/i.test(contentType) || /^\s*(?:\{|\[)/.test(text)) {
    try {
      return readJson(text, redact);
    } catch {
      // Preserve even a malformed body. The remote action may have completed.
    }
  }
  return redact(text);
}

export async function postToAccountService(
  config: AccountConfig,
  operation: WriteOperation,
  request: object,
  approve: (summary: string) => Promise<void>,
  signal: AbortSignal,
) {
  const base = operation === "salesreceipt" ? config.receiptBaseUrl ?? config.baseUrl : config.baseUrl;
  if (operation === "salesreceipt" && /\/olb\/ng(?:\/|$)/i.test(base.pathname)) {
    throw new Error("Cannot post a Sales Receipt to a banking path. Set ACCOUNT_SALES_RECEIPT_BASE_URL to the accounting service base.");
  }
  const url = new URL(writePaths[operation], base);
  checkAccountService(url);
  const headers = new Headers(config.headers);
  headers.delete("x-range");
  if (!headers.has("content-type")) headers.set("content-type", "application/json");
  if (!headers.has("accept")) headers.set("accept", "application/json");

  const body = JSON.stringify(request);
  const prompt = operation === "salesreceipt"
    ? "Separately approve changing this receipt's deposit account? Verify the company and existing receipt."
    : "Approve sending these bank changes? Verify each bank row, amount and target before approving.";
  await approve(`${prompt}\nThis may change accounting records.\nPOST ${url}\n${body}`);
  signal.throwIfAborted();

  // Exactly one attempt. Even a network failure can occur after the service commits.
  try {
    const response = await fetch(url, {
      method: "POST", headers, body, redirect: "manual",
      signal: AbortSignal.any([signal, AbortSignal.timeout(30_000)]),
    });
    const text = await response.text();
    return new ServiceReply(response.status, responseBody(text, response.headers.get("content-type") ?? "", headers));
  } catch {
    throw new Error("Account service outcome unknown. Check the destination before retrying.");
  }
}

export class AccountApi {
  constructor(private readonly config?: AccountConfig, private readonly offlineReason?: string) { }

  async list(params: ListParams, signal: AbortSignal) {
    const pages = "pages" in params ? params.pages : this.readPages(params, signal);
    const items: FeedRow[] = [];
    let totalTransactionsCount: number | undefined;
    for await (const page of pages) {
      totalTransactionsCount = page.totalTransactionsCount ?? totalTransactionsCount;
      for (const row of pageRows(page)) {
        if (inPeriod(row, params)) items.push(row);
      }
    }
    // A reported total refers to the source feed, before the local date filter.
    return { items, totalTransactionsCount };
  }

  private async *readPages(params: FeedQuery, signal: AbortSignal) {
    const { sort, reviewState, ignoreMatching, accountId, useCache, startIndex, pageSize, allPages } = params;
    const query = { sort, reviewState, ignoreMatching, accountId, useCache };
    const seen = new Set<string>();
    let previous: string | undefined;
    for (let start = startIndex; ; start += pageSize) {
      const end = start + (pageSize - 1);
      if (!Number.isSafeInteger(end)) throw new Error("Requested item range is too large.");
      const { data, range } = await this.get("getTransactions", query, signal, `items=${start}-${end}`);
      const parsed = feedPage.safeParse(data);
      if (!parsed.success) throw new Error("Unrecognized bank feed page. Expected items or txnList.olbTxns.");
      const page = parsed.data;
      const rows = pageRows(page);
      // A final page may echo the requested end (50-99/69) instead of the
      // last returned index (68). Accept that only when the total accounts for every row.
      const bounds = range?.match(/^(?:items[ =])?(\d+)-(\d+)(?:\/(?:(\d+)|\*))?$/i);
      const total = bounds?.[3] === undefined ? page.totalTransactionsCount : Number(bounds[3]);
      const lastIndex = start + (rows.length - 1);
      const echoedFinalEnd = Number(bounds?.[2]) === end && total === start + rows.length;
      if (rows.length > pageSize || (bounds && rows.length &&
        (Number(bounds[1]) !== start || (Number(bounds[2]) !== lastIndex && !echoedFinalEnd)))) {
        throw new Error("Bank feed response does not match the requested range.");
      }
      for (const row of rows) {
        const key = row.olbTxnId ?? row.id;
        if (key && seen.has(key)) throw new Error("Duplicate bank row across ranges. Refresh the feed.");
        if (key) seen.add(key);
      }
      const current = JSON.stringify(rows);
      if (current === previous) throw new Error("Bank feed repeated a page. Check range support.");
      previous = current;
      yield page;
      // Earlier totals may change. A full page always warrants another range.
      if (!allPages || rows.length < pageSize) return;
    }
  }

  async find(params: FindParams, signal: AbortSignal) {
    if ("response" in params) return params.response;
    const { data } = await this.get("advancedMatchDetails", params, signal);
    const result = lookup.safeParse(data);
    if (!result.success) throw new Error("Unrecognized lookup response. Expected olbTxn or homeCurrencyMatchingTxns.");
    return result.data;
  }

  private async get(
    label: "getTransactions" | "advancedMatchDetails",
    query: Record<string, string | boolean>,
    signal: AbortSignal,
    itemRange?: string,
  ) {
    if (!this.config) throw new Error(this.offlineReason ?? "Supply saved evidence or configure a compatible read service in .env.account.");
    const url = new URL(label, this.config.baseUrl);
    checkAccountService(url);
    for (const [name, value] of Object.entries(query)) url.searchParams.set(name, String(value));
    const headers = new Headers(this.config.headers);
    if (!headers.has("accept")) headers.set("accept", "application/json");
    if (itemRange) headers.set("x-range", itemRange);
    else headers.delete("x-range");

    let response: Response;
    try {
      response = await fetch(url, {
        method: "GET", headers, redirect: "error",
        signal: AbortSignal.any([signal, AbortSignal.timeout(30_000)]),
      });
    } catch {
      throw new Error("Account service read failed, timed out or was cancelled.");
    }
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error(`Account service returned HTTP ${response.status}.`);
    }
    try {
      const data = readJson(await response.text(), responseRedactor(headers));
      return { data, range: response.headers.get("x-content-range") };
    } catch {
      throw new Error("Account service returned invalid JSON.");
    }
  }
}
