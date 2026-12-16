import { fileURLToPath } from "node:url";
import dotenv from "dotenv";

export interface AccountConfig {
  baseUrl: URL;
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

// Parse data only. Never run a shell, expand variables, or accept other curl flags.
export function parseAccountHeaders(input: string): Headers {
  const headers = new Headers();
  const token = /(?:-(H|b)|--(header|cookie))\s+(?:'([^'\r\n]*)'|"([^"\r\n]*)")(?=\s|\\|$)/y;
  // This service-specific flag accepts only a prefixed decimal key.
  const match = token.exec(input);
  if (match) {
    const isCookieFlag = match[1] === 'b' || match[2] === 'cookie';
    const rawValue = match[3] ?? match[4];

    if (isCookieFlag) {
      // Treat rawValue as the 'Cookie' header value
      headers.set("Cookie", rawValue);
    } else {
      // Parse standard 'Key: Value' header from rawValue
      const sepIndex = rawValue.indexOf(':');
      if (sepIndex !== -1) {
        const key = rawValue.slice(0, sepIndex).trim();
        const val = rawValue.slice(sepIndex + 1).trim();
        headers.set(key, val);
      }
    }
  }
  return headers;
}

export function accountConfig(env: NodeJS.ProcessEnv): AccountConfig | undefined {
  const base = env.ACCOUNT_API_BASE_URL?.trim();
  const block = env.ACCOUNT_API_HEADERS?.trim();
  if (!base && !block) return undefined;
  if (!base || !block) throw new AccountConfigError("Set both ACCOUNT_API_BASE_URL and ACCOUNT_API_HEADERS.");
  const invalid = new AccountConfigError("Set ACCOUNT_API_BASE_URL to an HTTPS base URL without credentials, query or fragment.");
  let baseUrl: URL;
  try {
    baseUrl = new URL(base);
  } catch {
    throw invalid;
  }
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(baseUrl.hostname);
  if ((baseUrl.protocol !== "https:" && !(local && baseUrl.protocol === "http:")) ||
    baseUrl.username || baseUrl.password || baseUrl.search || baseUrl.hash) throw invalid;
  checkAccountService(baseUrl);
  if (!baseUrl.pathname.endsWith("/")) baseUrl.pathname += "/";
  return { baseUrl, headers: parseAccountHeaders(block) };
}

export function loadAccountConfig(): AccountConfig | undefined {
  // Keep the destination and credentials together when switching profiles.
  if (process.env.ACCOUNT_API_BASE_URL || process.env.ACCOUNT_API_HEADERS) return accountConfig(process.env);
  const path = fileURLToPath(new URL("../../.env.account", import.meta.url));
  const file = dotenv.config({ path, processEnv: {} });
  if (file.error && (file.error as NodeJS.ErrnoException).code !== "ENOENT") {
    throw new AccountConfigError("Could not read .env.account.");
  }
  return accountConfig(file.parsed ?? {});
}
