import { z } from "zod";

// Local input checks for the historical reference. Only an explicit request
// can be submitted. Never build a write from a read or a saved response.
const id = z.string().min(1);
const linkedTxns = z.array(z.unknown());
const description = { description: z.string(), origDescription: z.string() };
const feedRow = z.object({
  id, olbTxnId: id, olbTxnDate: z.string(), qboAccountId: id,
  amount: z.number(), openBalance: z.number(), ...description,
  suggestedMatches: z.object({
    matchedTxns: z.array(z.unknown()).optional(),
    shouldShowOnlyBestMatch: z.boolean().optional(),
  }).passthrough(),
  linkedTxns,
  acceptType: z.string(), transfer: z.boolean(), creditCardPayment: z.boolean(),
}).partial().passthrough();
export type FeedRow = z.infer<typeof feedRow>;

// Require a recognizable list to avoid misreporting an unknown page as an empty feed.
// Only the top-level items shape was observed. The nested shape is a parser fallback.
const rows = z.array(feedRow);
const count = z.number().int().nonnegative().optional();
export const feedPage = z.union([
  z.object({ items: rows, totalTransactionsCount: count }),
  z.object({ txnList: z.object({ olbTxns: rows }), totalTransactionsCount: count }),
]);

const reportingDates = {
  startDate: z.string().date().optional().describe("Optional local reporting filter, inclusive"),
  endDate: z.string().date().optional().describe("Optional local reporting filter, inclusive"),
};
export const listParams = z.union([
  z.object({
    pages: z.array(feedPage).min(1).describe("Offline input. Supply sanitized response bodies in order, without capture wrappers."),
    ...reportingDates,
  }).strict(),
  z.object({
    accountId: id,
    reviewState: z.enum(["PENDING", "ACCEPTED"]).default("PENDING"),
    sort: z.string().min(1).default("txnDate"),
    ignoreMatching: z.boolean().default(false),
    useCache: z.boolean().default(true),
    startIndex: z.number().int().nonnegative().safe().default(0),
    pageSize: z.number().int().min(1).max(50).default(50),
    allPages: z.boolean().default(true),
    ...reportingDates,
  }).strict(),
]).refine(p => !p.startDate || !p.endDate || p.startDate <= p.endDate,
  "The reporting start date must not follow the end date");
export type ListParams = z.infer<typeof listParams>;

const decimal = z.union([z.number(), z.string()]);
const bankTransaction = z.object({
  olbTxnDate: z.string(), amount: decimal, openBalance: decimal, ...description, linkedTxns,
}).partial().passthrough();
const candidate = z.object({
  txnDate: z.string(), amount: decimal, homeAmount: decimal,
}).partial().passthrough();
export const lookup = z.object({
  olbTxn: bankTransaction.optional(),
  homeCurrencyMatchingTxns: z.array(candidate).optional(),
}).refine(p => p.olbTxn !== undefined || p.homeCurrencyMatchingTxns !== undefined,
  "Expected olbTxn or homeCurrencyMatchingTxns");
export const findParams = z.union([
  z.object({ response: lookup.describe("Sanitized saved lookup response for offline inspection") }).strict(),
  z.object({
    initial: z.boolean().default(true), id, lowDate: z.string().date(), highDate: z.string().date(),
  }).strict().refine(p => p.lowDate <= p.highDate, "lowDate must not follow highDate"),
]);
export type FindParams = z.infer<typeof findParams>;

// The reference is partial. Preserve additional service fields throughout the
// business payload instead of silently stripping IDs or revision information.
const batchItem = z.object({
  acceptType: z.enum(["MATCH", "ADD"]), amount: z.number(), ...description,
}).partial().passthrough();
const acceptedRow = z.object({
  olbTxnId: id, id,
  qboAccount: z.object({ accountId: id, accountBalance: z.number() }).partial(),
  matchedQboTxns: z.array(z.object({
    qboTxnId: id, txnTypeId: id, txnFdmName: z.string(), details: z.array(z.unknown()),
  }).partial()),
}).partial();
export const batchParams = z.object({
  request: z.object({
    txnList: z.object({ olbTxns: z.array(batchItem).min(1).max(20) }).passthrough(),
  }).passthrough().optional(),
  response: z.object({ acceptedTxns: z.array(acceptedRow) }).optional(),
}).strict().refine(p => p.request || p.response, "Supply a batch request or saved response");

const selection = z.object({
  acceptType: z.literal("MATCH").optional(),
  olbTxnDate: z.string().optional(),
  selectedMatches: z.object({
    matchedTxns: z.array(z.object({
      paymentAmount: z.string().regex(/^-?\d+\.\d{2}$/).optional(),
    }).passthrough()).length(1),
  }).passthrough().optional(),
}).passthrough();
export const acceptParams = z.object({
  request: z.object({ olbTxns: z.array(selection).length(1) }).passthrough().optional(),
  response: z.object({ success: z.unknown() }).optional(),
}).strict().refine(p => p.request || p.response, "Supply a single selection or saved response");

const depositAccount = z.object({ value: id });
export const receiptParams = z.object({
  request: z.object({
    Id: id.optional(), SyncToken: id.optional(),
    sparse: z.literal(true), DepositToAccountRef: depositAccount.strict(),
  }).strict(),
  receiptRead: z.object({ DepositToAccountRef: depositAccount })
    .optional().describe("Separate accounting read of the same receipt. Verify identity independently."),
}).strict();
