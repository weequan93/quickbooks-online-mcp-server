import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { z } from "zod";
import { AccountApi, postToAccountService, ServiceReply, type WriteOperation } from "./client.js";
import { AccountConfigError, loadAccountConfig, type AccountConfig } from "./config.js";
import { acceptParams, batchParams, findParams, listParams, receiptParams } from "./operations.js";
import { inspectBatch, inspectReceipt, inspectSelection } from "./outcomes.js";

async function confirmWrite(server: McpServer, message: string, signal: AbortSignal) {
  if (!server.server.getClientCapabilities()?.elicitation) {
    throw new Error("This write requires interactive MCP approval (elicitation). No request was sent.");
  }
  const result = await server.server.elicitInput({
    message,
    requestedSchema: {
      type: "object",
      properties: { approve: { type: "boolean", title: "I approve this exact request", default: false } },
      required: ["approve"],
    },
  }, { signal });
  if (result.action !== "accept" || result.content?.approve !== true) {
    throw new Error("Approval declined or cancelled. No request was sent.");
  }
}

export function registerConfiguredAccountTools(server: McpServer, mode: "combined" | "standalone") {
  let config: AccountConfig | undefined;
  try {
    config = loadAccountConfig();
  } catch (error) {
    const reason = error instanceof AccountConfigError ? error.message : "Could not load account service settings.";
    console.error("Account tools are offline.", reason);
    registerAccountTools(server, undefined, reason);
    return;
  }
  if (config || mode === "standalone") registerAccountTools(server, config);
}

export function registerAccountTools(server: McpServer, config?: AccountConfig, offlineReason?: string) {
  const api = new AccountApi(config, offlineReason);

  function tool<T>(
    name: string,
    description: string,
    params: z.ZodType<T, z.ZodTypeDef, unknown>,
    run: (input: T, signal: AbortSignal) => unknown,
    readOnly = true,
  ) {
    server.registerTool(name, {
      description: config ? description : ["Offline inspection only.", description, offlineReason].filter(Boolean).join(" "),
      inputSchema: { params },
      annotations: { readOnlyHint: readOnly, destructiveHint: !readOnly, idempotentHint: readOnly },
    }, async ({ params }, { signal }) => {
      const result = await run(params as T, signal);
      if (result instanceof ServiceReply) {
        const reply = { status: result.status, body: result.body };
        return {
          content: [{ type: "text" as const, text: JSON.stringify(reply) }],
          structuredContent: reply,
          isError: result.status < 200 || result.status >= 300,
        };
      }
      return { content: [{ type: "text", text: JSON.stringify(result) }] };
    });
  }

  function writeTool<T extends { request?: object; response?: unknown; receiptRead?: unknown }>(
    name: string,
    operation: WriteOperation,
    description: string,
    inspection: string,
    params: z.ZodType<T, z.ZodTypeDef, unknown>,
    inspect: (input: T) => object,
  ) {
    const behavior = config
      ? description + " Send params.request to the account service after interactive approval. Returns HTTP status and body. Verify the result before any retry."
      : inspection + " No request will be sent.";
    tool(name, behavior, params, (input, signal) => {
      // Supplying evidence for inspection must never resubmit a previous write.
      if (!config || !input.request || input.response !== undefined || input.receiptRead !== undefined) {
        const evidence = inspect(input);
        return offlineReason ? { ...evidence, offlineReason } : evidence;
      }
      return postToAccountService(config, operation, input.request,
        summary => confirmWrite(server, summary, signal), signal);
    }, !config);
  }

  tool("account_get_transactions",
    config ? "Read saved feed pages or query a compatible service for pending or accepted rows. Dates filter olbTxnDate locally. Prefer origDescription for statement evidence."
      : "Inspect saved feed pages under params.pages. Dates filter olbTxnDate locally.",
    listParams, api.list.bind(api));
  tool("account_advanced_match_details",
    config ? "Inspect a saved lookup or find candidates by bank row and date window using a compatible service. A candidate alone cannot confirm a match."
      : "Inspect a saved lookup under params.response. A candidate alone cannot confirm a match.",
    findParams, api.find.bind(api));
  writeTool("account_batch_accept_transactions", "batchAcceptTransactions",
    "Match or categorize up to 20 bank rows. Supplying a saved response only inspects that evidence.",
    "Inspect a saved batch of matches or categorizations under params.request or params.response.",
    batchParams, inspectBatch);
  writeTool("account_accept_transactions", "acceptTransactions",
    "Match one bank row to one or more transactions in selectedMatches.matchedTxns. Supplying a saved response only inspects it. Verify every allocation in Accepted and the row's disappearance from Pending.",
    "Inspect one bank row and its selected transactions under params.request or a saved params.response.",
    acceptParams, inspectSelection);
  writeTool("account_sales_receipt", "salesreceipt",
    "Correct only a receipt's deposit account with separate approval. Supplying receiptRead only compares the accounts.",
    "Compare the deposit accounts in params.request and a saved params.receiptRead.",
    receiptParams, inspectReceipt);
}
