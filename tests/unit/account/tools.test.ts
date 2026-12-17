import { afterEach, beforeEach, describe, expect, it, jest } from "@jest/globals";
import { readFileSync } from "node:fs";
import dotenv from "dotenv";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { CallToolResultSchema, ElicitRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { accountConfig } from "../../../src/account/config";
import { registerAccountTools, registerConfiguredAccountTools } from "../../../src/account/tools";

const { page, laterPage, lookup, batchEvidence, selectionEvidence, correctionEvidence } =
  JSON.parse(readFileSync(new URL("../../fixtures/reconciliation-examples.json", import.meta.url), "utf8"));
const service = accountConfig({
  ACCOUNT_API_BASE_URL: "https://service.example/team/account",
  ACCOUNT_API_HEADERS: "-H 'api-key: test-key' \\ -H 'api-pass: test:pass'",
})!;
const list = "account_get_transactions";
const find = "account_advanced_match_details";
const batch = "account_batch_accept_transactions";
const single = "account_accept_transactions";
const receipt = "account_sales_receipt";
const feedInput = { accountId: "test + &", pageSize: 2 };
const lookupInput = { id: "row+A", lowDate: "2030-02-28", highDate: "2030-03-31" };
let client: Client;
let server: McpServer;
let requests: Request[];
let responses: Response[];
let prompts: string[];

beforeEach(() => {
  requests = [];
  responses = [];
  prompts = [];
  // No test can contact the configured origin.
  jest.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
    requests.push(new Request(String(url), init));
    const next = responses.shift();
    if (!next) throw new Error("Unexpected network request");
    return next;
  });
});

type Approval = "unsupported" | "accept" | "unchecked" | "decline" | "cancel";

async function connect(offline = false, config = service, approval: Approval = "unsupported") {
  server = new McpServer({ name: "server", version: "test" });
  registerAccountTools(server, offline ? undefined : config);
  await attachClient(approval);
}

async function attachClient(approval: Approval) {
  client = new Client({ name: "client", version: "test" }, {
    capabilities: approval === "unsupported" ? {} : { elicitation: {} },
  });
  if (approval !== "unsupported") {
    client.setRequestHandler(ElicitRequestSchema, ({ params }) => {
      prompts.push(params.message);
      if (approval === "decline" || approval === "cancel") return { action: approval };
      return { action: "accept", content: { approve: approval === "accept" } };
    });
  }
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]);
}

afterEach(async () => {
  await client.close();
  await server.close();
});

async function call(name: string, params: object) {
  const result = CallToolResultSchema.parse(await client.callTool({ name, arguments: { params } }));
  const first = result.content[0];
  if (first?.type !== "text") throw new Error("Expected a text response");
  return { ...result, text: first.text };
}

async function resultData(name: string, params: object) {
  const result = await call(name, params);
  expect(result.isError).toBeFalsy();
  return JSON.parse(String(result.text));
}

describe("account tool startup", () => {
  async function start(mode: "standalone" | "combined") {
    server = new McpServer({ name: "server", version: "test" });
    if (mode === "combined") {
      server.registerTool("existing_tool", {}, async () => ({ content: [] }));
    }
    registerConfiguredAccountTools(server, mode);
    await attachClient("accept");
    return (await client.listTools()).tools.filter(tool => tool.name.startsWith("account_"));
  }

  it.each(["standalone", "combined"] as const)(
    "reports the unsupported host before parsing headers and keeps %s inspection offline", async mode => {
      jest.replaceProperty(process, "env", {
        ACCOUNT_API_BASE_URL: "https://aaa.bbb.com/private-path",
        ACCOUNT_API_HEADERS: "malformed-private-value",
      });
      const log = jest.spyOn(console, "error").mockImplementation(() => {});
      const tools = await start(mode);
      expect(tools.map(t => t.name)).toEqual([list, find, batch, single, receipt]);
      expect(tools.every(t => t.annotations?.readOnlyHint && t.description?.includes("independent service"))).toBe(true);
      if (mode === "combined") expect((await client.callTool({ name: "existing_tool" })).isError).toBeFalsy();
      expect(log).toHaveBeenCalledWith("Account tools are offline.", expect.stringContaining("ACCOUNT_API_BASE_URL"));
      const selection = await resultData(single, selectionEvidence);
      expect(selection).toMatchObject({ submitted: false, offlineReason: expect.stringContaining("independent service") });
      expect(await resultData(find, { response: lookup })).toEqual(lookup);
      const read = await call(list, feedInput);
      expect(read.isError).toBe(true);
      expect(read.text).toContain(selection.offlineReason);
      expect(JSON.stringify([log.mock.calls, tools, selection, read])).not.toMatch(/private-path|private-value|Invalid ACCOUNT_API_HEADERS/);
      expect(prompts).toHaveLength(0);
      expect(requests).toHaveLength(0);
    });

  it("reports malformed service headers without disclosing the supplied value", async () => {
    jest.replaceProperty(process, "env", {
      ACCOUNT_API_BASE_URL: "https://service.example",
      ACCOUNT_API_HEADERS: "malformed-private-value",
    });
    const log = jest.spyOn(console, "error").mockImplementation(() => {});
    const tools = await start("combined");
    expect(tools[0].description).toContain("Invalid ACCOUNT_API_HEADERS");
    expect(JSON.stringify([log.mock.calls, tools])).not.toContain("private-value");
  });

  it("keeps unexpected loader errors out of diagnostics", async () => {
    jest.replaceProperty(process, "env", {});
    jest.spyOn(dotenv, "config").mockImplementation(() => { throw new Error("private-value"); });
    const log = jest.spyOn(console, "error").mockImplementation(() => {});
    const tools = await start("standalone");
    expect(tools[0].description).toContain("Could not load account service settings");
    expect(JSON.stringify([log.mock.calls, tools])).not.toContain("private-value");
  });

  it.each(["combined", "standalone"] as const)("respects missing settings in %s mode", async mode => {
    jest.replaceProperty(process, "env", {});
    jest.spyOn(dotenv, "config").mockReturnValue({ parsed: {} });
    const tools = await start(mode);
    expect(tools).toHaveLength(mode === "combined" ? 0 : 5);
    expect(tools.every(t => t.annotations?.readOnlyHint)).toBe(true);
  });

  it("enables approval-based writes for a configured independent service", async () => {
    jest.replaceProperty(process, "env", {
      ACCOUNT_API_BASE_URL: "https://service.example",
      ACCOUNT_API_HEADERS: "-H 'api-key: test' \\\n  -H 'api-pass: dummy'",
    });
    const tools = await start("combined");
    expect(tools.map(t => t.annotations?.readOnlyHint)).toEqual([true, true, false, false, false]);
  });

  it("preserves the MCP base path and all service headers while encoding query values", async () => {
    jest.replaceProperty(process, "env", {
      ACCOUNT_API_BASE_URL: "https://service.example/team%20one/account",
      ACCOUNT_API_HEADERS: [
        "-H 'Accept: application/json' \\",
        "--header 'X-Example: first:second' \\",
        "-H 'Api-Key: private-value'",
      ].join("\n"),
    });
    const log = jest.spyOn(console, "error").mockImplementation(() => {});
    await start("combined");
    responses.push(Response.json({ items: [] }));
    await resultData(list, feedInput);
    const [sent] = requests;
    const url = new URL(sent.url);
    expect(url.pathname).toBe("/team%20one/account/getTransactions");
    expect(url.search).toContain("accountId=test+%2B+%26");
    expect(url.searchParams.get("accountId")).toBe(feedInput.accountId);
    expect(sent.headers.get("accept")).toBe("application/json");
    expect(sent.headers.get("x-example")).toBe("first:second");
    expect(sent.headers.get("api-key")).toBe("private-value");
    expect(JSON.stringify(log.mock.calls)).not.toMatch(/private-value|first:second|accountId=|test\+/);
  });
});

describe("historical reconciliation tools", () => {
  it("sends Passkey on reads and approved writes and masks echoed values", async () => {
    const config = accountConfig({
      ACCOUNT_API_BASE_URL: "https://service.example/team/account",
      ACCOUNT_API_HEADERS: "-H 'api-key: test-key' \\\n  -b 'x-pass-key:13321' \\",
    })!;
    await connect(false, config, "accept");
    responses.push(
      Response.json({ items: [{ description: "echo x-pass-key:13321" }] }),
      Response.json({ detail: "x-pass-key:13321" }, { status: 422 }),
    );
    expect(await resultData(list, feedInput)).toEqual({ items: [{ description: "echo [redacted]" }] });
    const write = await call(single, selectionEvidence);
    expect(write.structuredContent).toEqual({ status: 422, body: { detail: "[redacted]" } });
    expect(requests.map(request => request.method)).toEqual(["GET", "POST"]);
    for (const { headers } of requests) {
      expect(headers.get("Passkey")).toBe("x-pass-key:13321");
      expect(headers.get("api-key")).toBe("test-key");
      expect(headers.has("x-pass-key")).toBe(false);
      expect(headers.has("cookie")).toBe(false);
    }
    expect(prompts).toHaveLength(1);
    expect(JSON.stringify([write, prompts, await client.listTools()])).not.toContain("13321");
  });

  it("marks configured writes and keeps credentials out of tool definitions", async () => {
    await connect();
    const { tools } = await client.listTools();
    expect(tools.map(t => t.name)).toEqual([list, find, batch, single, receipt]);
    expect(tools.map(t => t.annotations?.readOnlyHint)).toEqual([true, true, false, false, false]);
    expect(tools.map(t => t.annotations?.destructiveHint)).toEqual([false, false, true, true, true]);
    // The SDK supplies execution.taskSupport on the tool itself. Execution
    // controls must still be absent from the account service inputs.
    expect(JSON.stringify(tools)).not.toMatch(/test-key|test:pass|previewId|approvalId|requestId|cursor|importId/i);
    expect(JSON.stringify(tools.map(t => t.inputSchema))).not.toMatch(/execution/i);
  });

  it("uses the five feed fields and inclusive ranges despite a changing total, then filters dates locally", async () => {
    await connect();
    responses.push(
      Response.json(page, { headers: { "x-content-range": "items 0-1/2" } }),
      Response.json(laterPage, { headers: { "x-content-range": "items 2-2/3" } }),
    );
    expect(await resultData(list, { ...feedInput, startDate: "2030-03-08", endDate: "2030-03-09" }))
      .toEqual({ items: [page.items[1], laterPage.items[0]], totalTransactionsCount: 3 });
    expect(requests).toHaveLength(2);
    for (const [index, request] of requests.entries()) {
      const url = new URL(request.url);
      expect(url.pathname).toBe("/team/account/getTransactions");
      expect(Object.fromEntries(url.searchParams)).toEqual({
        sort: "txnDate", reviewState: "PENDING", ignoreMatching: "false", accountId: feedInput.accountId, useCache: "true",
      });
      expect(request.method).toBe("GET");
      expect(request.body).toBeNull();
      expect(request.headers.get("x-range")).toBe(["items=0-1", "items=2-3"][index]);
      expect(request.headers.get("api-pass")).toBe("test:pass");
      expect(request.headers.get("api-key")).toBe("test-key");
      expect(request.redirect).toBe("error");
    }
  });

  it.each(["items 50-99/69", "items 50-68/69"])(
    "reads 50 then 19 rows when the final response range is %s", async range => {
      await connect();
      const items = Array.from({ length: 69 }, (_, index) => ({
        olbTxnId: "test-" + index,
        olbTxnDate: "2030-01-02T00:00:00.000Z",
        suggestedMatches: { matchedTxns: [], shouldShowOnlyBestMatch: false },
      }));
      responses.push(
        Response.json({ items: items.slice(0, 50), totalTransactionsCount: 69 },
          { headers: { "x-content-range": "items 0-49/69" } }),
        Response.json({ items: items.slice(50), totalTransactionsCount: 69 },
          { headers: { "x-content-range": range } }),
      );
      expect(await resultData(list, { accountId: "test", startDate: "2030-01-02", endDate: "2030-01-02" }))
        .toEqual({ items, totalTransactionsCount: 69 });
      expect(requests.map(r => r.headers.get("x-range"))).toEqual(["items=0-49", "items=50-99"]);
    });

  it("supports accepted rows, single ranges, nested parser input and missing totals", async () => {
    await connect();
    const accepted = { olbTxnId: "A", linkedTxns: [{ evidence: "opaque" }], acceptType: "MATCH" };
    responses.push(Response.json({ txnList: { olbTxns: [accepted] } }));
    const params = { accountId: "a", reviewState: "ACCEPTED", startIndex: 50, allPages: false, useCache: false };
    expect(await resultData(list, params)).toEqual({ items: [accepted] });
    expect(requests[0].headers.get("x-range")).toBe("items=50-99");
    expect(requests[0].url).toContain("reviewState=ACCEPTED");
    expect(requests[0].url).toContain("useCache=false");
  });

  it("queries only the four lookup fields and keeps decimal strings and numbers", async () => {
    const headers = new Headers(service.headers);
    headers.set("Accept", "application/vnd.example+json");
    headers.set("x-range", "items=0-49");
    await connect(false, { ...service, headers });
    responses.push(Response.json(lookup));
    expect(await resultData(find, lookupInput)).toEqual(lookup);
    const url = new URL(requests[0].url);
    expect(url.pathname).toBe("/team/account/advancedMatchDetails");
    expect(Object.fromEntries(url.searchParams)).toEqual({ initial: "true", ...lookupInput });
    expect(requests[0].headers.has("x-range")).toBe(false);
    expect(requests[0].headers.get("accept")).toBe("application/vnd.example+json");
    expect(requests[0].method).toBe("GET");
  });

  it("reads saved bodies offline without constructing HTTP requests", async () => {
    await connect(true);
    expect((await client.listTools()).tools.every(t => t.annotations?.readOnlyHint)).toBe(true);
    expect(await resultData(list, { pages: [page, laterPage], endDate: "2030-03-07" }))
      .toEqual({ items: [page.items[0]], totalTransactionsCount: 3 });
    expect(await resultData(list, { pages: [{ items: [] }] })).toEqual({ items: [] });
    expect(await resultData(find, { response: lookup })).toEqual(lookup);
    expect(await resultData(find, { response: { homeCurrencyMatchingTxns: [] } })).toEqual({ homeCurrencyMatchingTxns: [] });
    expect((await call(find, lookupInput)).isError).toBe(true);
    expect(requests).toHaveLength(0);
  });

  it("declines ambiguous reporting dates and invalid or mixed envelopes", async () => {
    await connect();
    const bad = [
      [list, { pages: [page], startDate: "2030-03-31", endDate: "2030-03-01" }],
      [list, { ...feedInput, pageSize: 51 }], [list, { ...feedInput, pages: [page] }],
      [list, { pages: [{ payload: page }] }], [find, { ...lookupInput, lowDate: "2031-01-01" }],
      [batch, selectionEvidence], [batch, {}], [single, { request: batchEvidence.request }], [single, {}],
      [batch, { request: { txnList: { olbTxns: Array(21).fill({ acceptType: "ADD" }) } } }],
      [single, { request: { olbTxns: [{ selectedMatches: { matchedTxns: [] } }] } }],
      [single, { request: { olbTxns: [{ selectedMatches: { matchedTxns: [{ paymentAmount: "1.00" }, { paymentAmount: "42.5" }] } }] } }],
      [receipt, { ...correctionEvidence, execution: { mode: "apply" } }],
    ] as const;
    for (const [name, params] of bad) await expect(call(name, params)).resolves.toMatchObject({ isError: true, text: expect.stringContaining("Invalid arguments") });
    for (const row of [{}, { olbTxnDate: "unknown" }]) {
      expect((await call(list, { pages: [{ items: [row] }], startDate: "2030-01-01" })).isError).toBe(true);
    }
    expect(requests).toHaveLength(0);
  });

  it("detects ignored ranges, duplicates, repeated pages and unexpected shapes", async () => {
    await connect();
    const anonymous = { items: [{ amount: 1 }, { amount: 2 }] };
    for (const pages of [
      [Response.json({ totalTransactionsCount: 1 })],
      [Response.json(page, { headers: { "x-content-range": "items 2-3/5" } })],
      [Response.json(laterPage, { headers: { "x-content-range": "items 0-1/3" } })],
      [Response.json(laterPage, { headers: { "x-content-range": "items 0-9/1" } })],
      [Response.json({ items: [...page.items, ...laterPage.items] })],
      [Response.json(page), Response.json(page)],
      [Response.json(anonymous), Response.json(anonymous)],
    ]) {
      responses.push(...pages);
      expect((await call(list, feedInput)).isError).toBe(true);
    }
    const overflow = await call(list, { ...feedInput, startIndex: Number.MAX_SAFE_INTEGER });
    expect(overflow.text).toMatch(/range is too large/i);
    responses.push(Response.json({ items: [] }));
    expect((await call(find, lookupInput)).isError).toBe(true);
  });

  it("does not echo service error bodies, bad JSON or transport errors", async () => {
    await connect();
    responses.push(new Response("test-key", { status: 403 }), new Response("test:pass"));
    for (let i = 0; i < 3; i++) {
      const result = await call(find, lookupInput);
      expect(result.isError).toBe(true);
      expect(JSON.stringify(result)).not.toMatch(/test-key|test:pass/);
    }
  });

  it("shows recorded batch rows without equating acceptedTxns counts to verification", async () => {
    await connect(true);
    expect(await resultData(batch, batchEvidence)).toMatchObject({
      submitted: false, observedRows: batchEvidence.request.txnList.olbTxns,
      acceptedTxns: batchEvidence.response.acceptedTxns, acceptedCount: 1,
    });
    expect(await resultData(batch, { response: { acceptedTxns: [] } })).toMatchObject({
      submitted: false, acceptedCount: 0, verification: expect.stringMatching(/Pending.*Accepted/),
    });
    expect(await resultData(batch, { request: batchEvidence.request })).not.toHaveProperty("acceptedCount");
    expect(requests).toHaveLength(0);
  });

  it("distinguishes an absent success key from any supplied value without asserting a match", async () => {
    await connect(true);
    expect(await resultData(single, selectionEvidence)).toMatchObject({ submitted: false, successFieldPresent: false });
    for (const success of [true, false, null, "unknown", { arbitrary: 1 }]) {
      expect(await resultData(single, { response: { success } })).toMatchObject({
        submitted: false, successFieldPresent: true, success, verification: expect.stringMatching(/Pending.*Accepted/),
      });
    }
    expect(requests).toHaveLength(0);
  });

  it("compares deposit destinations only when a separate receipt read is present", async () => {
    await connect(true);
    expect(await resultData(receipt, correctionEvidence)).toMatchObject({ submitted: false, depositAccountAgrees: true });
    expect(await resultData(receipt, { ...correctionEvidence, receiptRead: { DepositToAccountRef: { value: "other" } } }))
      .toMatchObject({ submitted: false, depositAccountAgrees: false });
    expect(await resultData(receipt, { request: correctionEvidence.request }))
      .toMatchObject({ submitted: false, depositAccountAgrees: null, verification: expect.stringMatching(/unknown/) });
    expect(requests).toHaveLength(0);
  });
});

describe("independent account service writes", () => {
  // These are partial business payloads using only fictional service IDs.
  const batchRequest = {
    txnList: { olbTxns: [{ acceptType: "ADD", amount: -3.25, category: "test-fee" }], account: "test-bank" },
    extra: { keep: true },
  };
  const singleRequest = {
    olbTxns: [{
      acceptType: "MATCH", id: "test-row",
      selectedMatches: { matchedTxns: [{ paymentAmount: "42.50", record: "test-A", version: 0 }] },
    }],
  };
  const groupedRequest = {
    olbTxns: [{
      acceptType: "MATCH", id: "test-row", amount: 500,
      selectedMatches: {
        matchedTxns: [
          { record: "test-A", type: "SalesReceipt", paymentAmount: "150.00" },
          { record: "test-B", type: "SalesReceipt", paymentAmount: "200.00" },
          { record: "test-C", type: "Deposit", paymentAmount: "150.00" },
        ],
      },
    }],
  };
  const receiptRequest = { ...correctionEvidence.request, Id: "test-A", SyncToken: "0" };
  const bankingSettings = {
    ACCOUNT_API_BASE_URL: "https://service.example/api/neo/v1/company/123/olb/ng",
    ACCOUNT_API_HEADERS: "-H 'api-key: test-key'",
  };

  it("keeps bank requests on the feed route and approves only the separate receipt URL", async () => {
    const config = accountConfig({
      ...bankingSettings,
      ACCOUNT_SALES_RECEIPT_BASE_URL: "https://service.example/api/v3/company/123",
    })!;
    await connect(false, config, "accept");
    responses.push(Response.json(page), Response.json(lookup), Response.json({}), Response.json({}),
      Response.json({ message: "service error" }, { status: 500 }));
    await resultData(list, { ...feedInput, allPages: false });
    await resultData(find, lookupInput);
    await resultData(single, { request: singleRequest });
    await resultData(batch, { request: batchRequest });
    const result = await call(receipt, { request: receiptRequest });
    expect(result.isError).toBe(true);
    expect(result.structuredContent).toEqual({ status: 500, body: { message: "service error" } });
    expect(requests.map(r => r.url.split("?")[0])).toEqual([
      ...["getTransactions", "advancedMatchDetails", "acceptTransactions", "batchAcceptTransactions"]
        .map(path => bankingSettings.ACCOUNT_API_BASE_URL + "/" + path),
      "https://service.example/api/v3/company/123/salesreceipt",
    ]);
    const sent = requests[4];
    expect(sent.url).toBe("https://service.example/api/v3/company/123/salesreceipt?operation=update");
    expect(prompts[2]).toContain("POST " + sent.url);
    expect(await sent.json()).toEqual(receiptRequest);
  });

  it.each([undefined, bankingSettings.ACCOUNT_API_BASE_URL])(
    "blocks a receipt POST to a banking path before approval, while keeping inspection available %#",
    async receiptBase => {
      const config = accountConfig({ ...bankingSettings, ACCOUNT_SALES_RECEIPT_BASE_URL: receiptBase })!;
      await connect(false, config, "accept");
      expect(await resultData(receipt, correctionEvidence)).toMatchObject({ submitted: false });
      expect(await call(receipt, { request: receiptRequest })).toMatchObject({
        isError: true, text: expect.stringContaining("ACCOUNT_SALES_RECEIPT_BASE_URL"),
      });
      expect(prompts).toHaveLength(0);
      expect(requests).toHaveLength(0);
    });

  const operations = [
    [batch, "batchAcceptTransactions?acceptOnly=true", batchRequest],
    [single, "acceptTransactions", singleRequest],
    [single, "acceptTransactions", groupedRequest],
    [receipt, "salesreceipt?operation=update", receiptRequest],
  ] as const;

  it.each(operations)("forwards only the approved %s JSON and preserves unexpected fields", async (name, path, request) => {
    await connect(false, service, "accept");
    const body = { success: "unknown", extra: [false, 0, "42.50", { details: null }] };
    responses.push(Response.json(body, { status: 201 }));
    const result = await call(name, { request });
    expect(result.isError).toBe(false);
    expect(result.structuredContent).toEqual({ status: 201, body });
    expect(JSON.parse(String(result.text))).toEqual({ status: 201, body });
    expect(requests).toHaveLength(1);
    const [sent] = requests;
    expect(sent.method).toBe("POST");
    expect(sent.url).toBe(service.baseUrl.href + path);
    expect(sent.redirect).toBe("manual");
    expect(sent.headers.get("api-key")).toBe("test-key");
    expect(sent.headers.get("api-pass")).toBe("test:pass");
    expect(sent.headers.get("content-type")).toBe("application/json");
    const text = await sent.text();
    expect(JSON.parse(text)).toEqual(request);
    expect(prompts).toHaveLength(1);
    expect(prompts[0]).toContain(sent.url);
    expect(prompts[0]).toContain(text);
    expect(prompts[0]).not.toMatch(/test-key|test:pass/);
    if (name === receipt) expect(prompts[0]).toMatch(/separately/i);
  });

  it("forwards partial inputs without fabricating identifiers or a match result", async () => {
    await connect(false, service, "accept");
    responses.push(Response.json({ acceptedTxns: [] }), Response.json({ success: false }), new Response(null, { status: 204 }));
    expect(await resultData(batch, { request: batchEvidence.request })).toEqual({ status: 200, body: { acceptedTxns: [] } });
    expect(await resultData(single, selectionEvidence)).toEqual({ status: 200, body: { success: false } });
    expect(await resultData(receipt, { request: correctionEvidence.request })).toEqual({ status: 204, body: null });
    for (const [i, evidence] of [batchEvidence, selectionEvidence, correctionEvidence].entries()) {
      expect(await requests[i].json()).toEqual(evidence.request);
    }
  });

  it.each(["decline", "unchecked", "cancel", "unsupported"] as const)(
    "sends nothing when human confirmation is %s", async approval => {
      await connect(false, service, approval);
      for (const [name, , request] of operations) {
        const result = await call(name, { request });
        expect(result.isError).toBe(true);
        expect(result.text).toMatch(/No request was sent/);
      }
      expect(requests).toHaveLength(0);
    });

  it("inspects supplied evidence without prompting or resubmitting even when connected", async () => {
    await connect(false, service, "accept");
    expect(await resultData(single, { request: groupedRequest, response: { success: true } }))
      .toMatchObject({ submitted: false, observedSelection: groupedRequest.olbTxns[0] });
    for (const [name, params] of [
      [batch, batchEvidence], [single, { ...selectionEvidence, response: { success: true } }],
      [single, { response: {} }], [receipt, correctionEvidence],
    ] as const) {
      expect(await resultData(name, params)).toMatchObject({ submitted: false });
    }
    expect(prompts).toHaveLength(0);
    expect(requests).toHaveLength(0);
  });

  it("preserves text, malformed JSON and error details while withholding reflected secrets", async () => {
    const headers = new Headers(service.headers);
    headers.set("Authorization", "Bearer fictional-secret");
    headers.set("Accept", "application/vnd.example+json");
    headers.set("Content-Type", "application/json; charset=utf-8");
    headers.set("x-range", "items=0-49");
    await connect(false, { ...service, headers }, "accept");
    responses.push(
      Response.json({ code: "Invalid", message: "Missing ID", echoed: ["test-key", "fictional-secret"] }, { status: 422 }),
      new Response("upstream error test:pass", { status: 502 }),
      new Response("{broken", { headers: { "content-type": "application/json" } }),
      new Response('["unexpected",123]'),
      new Response("redirect", { status: 307, headers: { Location: "https://other.invalid" } }),
      Response.json(false),
    );
    for (const expected of [
      { status: 422, body: { code: "Invalid", message: "Missing ID", echoed: ["[redacted]", "[redacted]"] } },
      { status: 502, body: "upstream error [redacted]" },
      { status: 200, body: "{broken" },
      { status: 200, body: ["unexpected", 123] },
      { status: 307, body: "redirect" },
      { status: 200, body: false },
    ]) {
      const result = await call(single, selectionEvidence);
      expect(result.structuredContent).toEqual(expected);
      expect(result.isError).toBe(expected.status >= 300);
      expect(JSON.stringify(result)).not.toMatch(/test-key|test:pass|fictional-secret/);
    }
    expect(requests).toHaveLength(6);
    expect(requests[0].headers.has("x-range")).toBe(false);
    expect(requests[0].headers.get("accept")).toBe("application/vnd.example+json");
    expect(requests[0].headers.get("content-type")).toBe("application/json; charset=utf-8");
  });

  it("does not retry a lost response or claim the service rejected a change", async () => {
    await connect(false, service, "accept");
    const result = await call(single, selectionEvidence);
    expect(result.isError).toBe(true);
    expect(result.text).toMatch(/outcome unknown/i);
    expect(requests).toHaveLength(1);
  });

  it("limits receipt requests to sparse deposit corrections and preserves the batch and single limits", async () => {
    await connect(false, service, "accept");
    for (const request of [{ ...receiptRequest, sparse: false }, { ...receiptRequest, TotalAmt: 1 }, { sparse: true }]) {
      await expect(call(receipt, { request })).resolves.toMatchObject({ isError: true, text: expect.stringContaining("Invalid arguments") });
    }
    await expect(call(single, { request: { olbTxns: Array(2).fill(singleRequest.olbTxns[0]) } }))
      .resolves.toMatchObject({ isError: true, text: expect.stringContaining("Invalid arguments") });
    await expect(call(batch, { request: { txnList: { olbTxns: Array(21).fill(batchRequest.txnList.olbTxns[0]) } } }))
      .resolves.toMatchObject({ isError: true, text: expect.stringContaining("Invalid arguments") });
    expect(prompts).toHaveLength(0);
    expect(requests).toHaveLength(0);
  });

});
