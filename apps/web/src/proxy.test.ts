import { unstable_doesMiddlewareMatch } from "next/experimental/testing/server";
import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";
import { config, proxy } from "./proxy";

const BROWSER =
  "Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Mobile Safari/537.36";
const GOOGLEBOT = "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)";

function request(url: string, headers: Record<string, string> = {}) {
  return new NextRequest(url, { headers: { "user-agent": BROWSER, ...headers } });
}

describe("proxy", () => {
  it("runs only for the root path", () => {
    expect(unstable_doesMiddlewareMatch({ config, url: "/" })).toBe(true);
    expect(unstable_doesMiddlewareMatch({ config, url: "/pl" })).toBe(false);
    expect(unstable_doesMiddlewareMatch({ config, url: "/en/products" })).toBe(false);
  });

  it("redirects people to the resolved locale and keeps the query string", () => {
    const response = proxy(
      request("http://localhost/?utm_source=fair", { "accept-language": "uk-UA,uk;q=0.9" }),
    );
    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe("http://localhost/uk?utm_source=fair");
    expect(response.headers.get("vary")).toBe("Accept-Language, Cookie");
  });

  it("prefers the locale cookie", () => {
    const response = proxy(
      request("http://localhost/", { "accept-language": "uk", cookie: "locale=en" }),
    );
    expect(response.headers.get("location")).toBe("http://localhost/en");
  });

  it("serves crawlers the Polish page without a redirect", () => {
    const response = proxy(
      request("http://localhost/?ref=a", { "user-agent": GOOGLEBOT, "accept-language": "en" }),
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("location")).toBeNull();
    expect(response.headers.get("x-middleware-rewrite")).toBe("http://localhost/pl?ref=a");
  });
});
