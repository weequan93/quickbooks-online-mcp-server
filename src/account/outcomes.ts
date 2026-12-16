import type { z } from "zod";
import type { acceptParams, batchParams, receiptParams } from "./operations.js";

// Offline observations only. A response from the configured service bypasses
// these inspectors and goes directly to the MCP caller.
const verification = "Check that the row disappeared from Pending and the intended allocation appears in Accepted.";

export function inspectBatch({ request, response }: z.infer<typeof batchParams>) {
  return {
    submitted: false,
    observedRows: request?.txnList.olbTxns,
    acceptedTxns: response?.acceptedTxns,
    acceptedCount: response?.acceptedTxns.length,
    verification: "The accepted list alone cannot confirm the intended match. " + verification,
  };
}

export function inspectSelection({ request, response }: z.infer<typeof acceptParams>) {
  return {
    submitted: false,
    observedSelection: request?.olbTxns[0],
    successFieldPresent: response !== undefined && Object.prototype.hasOwnProperty.call(response, "success"),
    success: response?.success,
    verification: "The historical log retained only the key name. Its value and meaning are unknown. " + verification,
  };
}

export function inspectReceipt({ request, receiptRead }: z.infer<typeof receiptParams>) {
  const target = request.DepositToAccountRef?.value;
  const observed = receiptRead?.DepositToAccountRef.value;
  return {
    submitted: false,
    sparse: request.sparse,
    targetDepositAccount: target,
    observedDepositAccount: observed,
    depositAccountAgrees: target && observed ? target === observed : null,
    verification: "Historical notes recorded HTTP 200 for three corrections. The response bodies are unknown. Verify this receipt's identity, company and deposit account through a separate read.",
  };
}
