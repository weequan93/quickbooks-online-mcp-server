import { describe, expect, it, jest } from "@jest/globals";
import dotenv from "dotenv";
import { accountConfig, loadAccountConfig, parseAccountHeaders } from "../../../src/account/config";

describe("account service settings", () => {
  it("uses the entire quoted service key as Passkey and preserves leading zeros", () => {
    const headers = parseAccountHeaders("-b 'x-pass-key:00123' \\");
    expect(Object.fromEntries(headers)).toEqual({ passkey: "x-pass-key:00123" });
  });

  it("supports double-quoted service keys between ordinary headers", () => {
    const headers = parseAccountHeaders([
      "-H 'api-key: test' \\",
      '  -b "x-pass-key:98765" \\',
      "--header 'Accept: application/json'",
    ].join("\r\n"));
    expect(Object.fromEntries(headers)).toEqual({
      "api-key": "test", passkey: "x-pass-key:98765", accept: "application/json",
    });
  });

  it.each([
    "", "  \\",
    "-b 'x-pass-key:'", "-b 'x-pass-key:abc'", "-b x-pass-key:123",
    "-b 'x-pass-key:123'junk", "-b 'session=dummy'", "-b 'x-pass-key:123; session=dummy'",
    "-b 'x-pass-key:123\r\nOther: dummy'", "-b 'x-pass-key:123' -b 'x-pass-key:456'",
    "-H 'Passkey: dummy' -b 'x-pass-key:123'", "-b 'x-pass-key:123' -H 'PASSKEY: dummy'",
    "-H 'Cookie: dummy'", "-H 'Host: dummy'", "-H 'Bad Name: dummy'", "-H 'A: dummy' -H 'a: other'",
    "-H 'missing-colon'", "-H 'empty:'", "-H 'x: dummy\u0001data'",
    "-H 'First: ok' junk -H 'Last: dummy'", "-H 'First: ok' -H 'unfinished: dummy",
    "-H 'First: ok' --cookie 'session=dummy'", "-H 'First: ok' -H 'Content-Length: 123'",
  ])("rejects invalid service flags or conflicting headers without revealing input %#", input => {
    expect(() => parseAccountHeaders(input)).toThrow(/header/i);
    expect(() => parseAccountHeaders(input)).not.toThrow(/123|456|dummy|abc/);
  });

  it("preserves a pasted multiline dotenv block including continuations, spaces and colons", () => {
    const env = dotenv.parse([
      "ACCOUNT_API_BASE_URL=https://service.example/v1",
      "ACCOUNT_API_HEADERS=\"  -H 'api-key: example' \\",
      "  -H 'api-pass: a:b c=#' \\\"",
    ].join("\r\n"));
    const config = accountConfig(env)!;
    expect(config.baseUrl.href).toBe("https://service.example/v1/");
    expect(Object.fromEntries(config.headers)).toEqual({ "api-key": "example", "api-pass": "a:b c=#" });
  });

  it("keeps the exact configured path without appending a service version", () => {
    const config = accountConfig({ ACCOUNT_API_BASE_URL: "https://service.example/api/", ACCOUNT_API_HEADERS: "-H 'api-key: test'" });
    expect(config?.baseUrl.href).toBe("https://service.example/api/");
  });

  it.each([
    "https://elsewhere.example/api/v3/company/123",
    "https://service.example:444/api/v3/company/123",
    "https://service.example/api/v3/company/456",
    "https://service.example/api/v3/",
    "https://service.example/api/v3/company/123?key=test",
    "https://user:pass@service.example/api/v3/company/123",
    "bad",
  ])("rejects an unsafe or mismatched receipt destination %#", receipt => {
    expect(() => accountConfig({
      ACCOUNT_API_BASE_URL: "https://service.example/api/neo/v1/company/123/olb/ng/",
      ACCOUNT_SALES_RECEIPT_BASE_URL: receipt,
      ACCOUNT_API_HEADERS: "-H 'api-key: test'",
    })).toThrow(/ACCOUNT_SALES_RECEIPT_BASE_URL/);
  });

  it("supports separate paths on a service without company IDs in the URLs", () => {
    const config = accountConfig({
      ACCOUNT_API_BASE_URL: "https://service.example/banking",
      ACCOUNT_SALES_RECEIPT_BASE_URL: "https://service.example/accounting",
      ACCOUNT_API_HEADERS: "-H 'api-key: test'",
    });
    expect(config?.receiptBaseUrl?.href).toBe("https://service.example/accounting/");
  });

  it("uses host settings as a pair without mixing in local credentials", () => {
    const load = jest.spyOn(dotenv, "config");
    jest.replaceProperty(process, "env", {
      ACCOUNT_API_BASE_URL: "http://127.0.0.1:8080",
      ACCOUNT_API_HEADERS: "-H 'api-key: test'",
    });
    expect(loadAccountConfig()?.baseUrl.href).toBe("http://127.0.0.1:8080/");
    delete process.env.ACCOUNT_API_BASE_URL;
    expect(loadAccountConfig).toThrow(/both/);
    delete process.env.ACCOUNT_API_HEADERS;
    process.env.ACCOUNT_SALES_RECEIPT_BASE_URL = "https://service.example/accounting";
    expect(loadAccountConfig).toThrow(/both/);
    expect(load).not.toHaveBeenCalled();
  });

  it("loads the isolated file and distinguishes a missing file from a read error", () => {
    jest.replaceProperty(process, "env", {});
    const load = jest.spyOn(dotenv, "config")
      .mockReturnValueOnce({ parsed: {
        ACCOUNT_API_BASE_URL: "https://service.example",
        ACCOUNT_API_HEADERS: "-H 'api-key: local'",
      } })
      .mockReturnValueOnce({ error: Object.assign(new Error(), { code: "ENOENT" }) })
      .mockReturnValueOnce({ error: Object.assign(new Error(), { code: "EACCES" }) });
    expect(loadAccountConfig()?.headers.get("api-key")).toBe("local");
    expect(load).toHaveBeenCalledWith({ path: expect.stringMatching(/\.env\.account$/), processEnv: {} });
    expect(loadAccountConfig()).toBeUndefined();
    expect(loadAccountConfig).toThrow(/Could not read/);
  });

  it("treats header values as data and supports both quoting styles on one line", () => {
    const headers = parseAccountHeaders(`--header "X-Example: $(echo test)" -H 'x-other: $VALUE'`);
    expect(headers.get("x-example")).toBe("$(echo test)");
    expect(headers.get("X-Other")).toBe("$VALUE");
  });

  it("leaves the module off until configured and rejects partial settings", () => {
    expect(accountConfig({})).toBeUndefined();
    expect(() => accountConfig({ ACCOUNT_API_HEADERS: "-H 'api-key: test'" })).toThrow(/both/);
    expect(() => accountConfig({ ACCOUNT_API_BASE_URL: "https://service.example" })).toThrow(/both/);
  });

  it.each(["bad", "http://service.example", "https://user:pass@service.example",
    "https://service.example/?key=test", "https://service.example/#part"])("rejects %s", base => {
    expect(() => accountConfig({ ACCOUNT_API_BASE_URL: base, ACCOUNT_API_HEADERS: "-H 'x: a'" })).toThrow(/HTTPS/);
  });
});
