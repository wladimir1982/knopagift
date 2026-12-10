import { DEFAULT_LOCALE } from "@knopagift/contracts";
import { NextResponse, userAgent, type NextRequest } from "next/server";
import { LOCALE_COOKIE, resolveLocale } from "./i18n/resolve-locale";

/**
 * Sends visitors of `/` to their locale. Only `/` is redirected, and never for crawlers:
 * they get the Polish home page in place (docs/plan.md, section 5). The query string
 * (campaign and referral parameters) is kept.
 */
export function proxy(request: NextRequest): NextResponse {
  const url = request.nextUrl.clone();

  if (userAgent(request).isBot) {
    url.pathname = `/${DEFAULT_LOCALE}`;
    return NextResponse.rewrite(url);
  }

  url.pathname = `/${resolveLocale({
    cookie: request.cookies.get(LOCALE_COOKIE)?.value,
    acceptLanguage: request.headers.get("accept-language"),
  })}`;
  const response = NextResponse.redirect(url);
  response.headers.set("Vary", "Accept-Language, Cookie");
  return response;
}

export const config = {
  matcher: ["/"],
};
