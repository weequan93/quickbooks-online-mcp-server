import { validateHeaderName, validateHeaderValue } from "node:http";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";

export interface AccountConfig {
  baseUrl: URL;
  receiptBaseUrl?: URL;
  headers: Headers;
}

// Only fixed, credential-free diagnostics of this type may be shown at startup.
export class AccountConfigError extends Error { }

export function checkAccountService(url: URL): void {
  if (/(^|\.)(aaa|bbb)\.com\.?$/i.test(url.hostname)) {
    throw new AccountConfigError(
      "ACCOUNT_API_BASE_URL points to an unsupported host. The account tools require an independent service. Browser sessions are unsupported."
    );
  }
}

const reservedHeaders = new Set(["cookie", "host", "content-length", "transfer-encoding", "connection"]);

// Parse data only. Never run a shell, expand variables, or accept other curl flags.
export function parseAccountHeaders(input: string): Headers {
  const headers = new Headers();
  // Sticky matching keeps malformed text between valid entries from being skipped.
  const token = /\s*(-H|--header|-b)\s+(?:'([^'\r\n]*)'|"([^"\r\n]*)")(?:\s*\\\s*|\s+|$)/y;
  const invalid = new AccountConfigError("Invalid ACCOUNT_API_HEADERS. Check quoted entries and duplicate or reserved names.");
  do {

    const match = token.exec(input);

    if (!match) throw invalid;
    const raw = match[2] ?? match[3];

    if (match[1] == "-b") {
      headers.set("Cookie", match[2]);
    } else {
      const colon = raw.indexOf(":");
      if (colon < 1) throw invalid;
      const name = raw.slice(0, colon);
      const value = raw.slice(colon + 1).trim();
      try {
        validateHeaderName(name);
        validateHeaderValue(name, value);
      } catch {
        // Node validation errors can include the supplied header name.
        throw invalid;
      }
      if (!value || reservedHeaders.has(name.toLowerCase()) || headers.has(name)) throw invalid;
      headers.set(name, value);
    }
  } while (token.lastIndex < input.length);
  return headers;
}

function serviceBase(base: string, setting: string): URL {
  const invalid = new AccountConfigError(`Set ${setting} to an HTTPS base URL without credentials, query or fragment.`);
  let baseUrl: URL;
  try {
    baseUrl = new URL(base);
  } catch {
    throw invalid;
  }
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(baseUrl.hostname);
  if ((baseUrl.protocol !== "https:" && !(local && baseUrl.protocol === "http:")) ||
    baseUrl.username || baseUrl.password || baseUrl.href.includes("?") || baseUrl.href.includes("#")) throw invalid;
  checkAccountService(baseUrl);
  if (!baseUrl.pathname.endsWith("/")) baseUrl.pathname += "/";
  return baseUrl;
}

export function accountConfig(env: NodeJS.ProcessEnv): AccountConfig | undefined {
  const base = env.ACCOUNT_API_BASE_URL?.trim();
  const receipt = env.ACCOUNT_SALES_RECEIPT_BASE_URL?.trim();
  const block = env.ACCOUNT_API_HEADERS?.trim();
  if (!base && !block && !receipt) return undefined;
  if (!base || !block) throw new AccountConfigError("Set both ACCOUNT_API_BASE_URL and ACCOUNT_API_HEADERS.");
  const baseUrl = serviceBase(base, "ACCOUNT_API_BASE_URL");
  const receiptBaseUrl = receipt ? serviceBase(receipt, "ACCOUNT_SALES_RECEIPT_BASE_URL") : undefined;
  if (receiptBaseUrl) {
    // The two routes share service credentials and must target the same company.
    const company = /\/company\/([^/]+)\//i.exec(baseUrl.pathname)?.[1];
    if (receiptBaseUrl.origin !== baseUrl.origin ||
      (company && /\/company\/([^/]+)\//i.exec(receiptBaseUrl.pathname)?.[1] !== company)) {
      throw new AccountConfigError("ACCOUNT_SALES_RECEIPT_BASE_URL must use the same origin and company as ACCOUNT_API_BASE_URL.");
    }
  }
  return { baseUrl, receiptBaseUrl, headers: parseAccountHeaders(block) };
}

export function loadAccountConfig(): AccountConfig | undefined {
  // Keep the destination and credentials together when switching profiles.
  if (process.env.ACCOUNT_API_BASE_URL || process.env.ACCOUNT_API_HEADERS || process.env.ACCOUNT_SALES_RECEIPT_BASE_URL) {
    return accountConfig(process.env);
  }

  const path = fileURLToPath(new URL("../../.env.account", import.meta.url));
  const file = dotenv.config({ path, processEnv: {} });
  if (file.error && (file.error as NodeJS.ErrnoException).code !== "ENOENT") {
    throw new AccountConfigError("Could not read .env.account.");
  }
  return accountConfig(file.parsed ?? {});
}
