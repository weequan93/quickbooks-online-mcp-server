export function normalizeBillPaymentInput(input: any): Record<string, any> {
  if (typeof input === "string") {
    const parsed = JSON.parse(input);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("billPayment JSON string must parse to an object");
    }
    return parsed;
  }

  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new Error("billPayment must be an object");
  }

  return input;
}
