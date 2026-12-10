import { DEFAULT_LOCALE } from "@knopagift/contracts";
import { NextResponse, userAgent, type NextRequest } from "next/server";
import { LOCALE_COOKIE, resolveLocale } from "./i18n/resolve-locale";

/**
 * Sends visitors of `/` to their locale. Only `/` is redirected, and never for crawlers:
 * they get the Polish home page in place (docs/plan.md, section 5).
 */
export function proxy(request: NextRequest): NextResponse {
  if (userAgent(request).isBot) {
    return NextResponse.rewrite(new URL(`/${DEFAULT_LOCALE}`, request.url));
  }

  const locale = resolveLocale({
    cookie: request.cookies.get(LOCALE_COOKIE)?.value,
    acceptLanguage: request.headers.get("accept-language"),
  });
  const response = NextResponse.redirect(new URL(`/${locale}`, request.url));
  response.headers.set("Vary", "Accept-Language, Cookie");
  return response;
}

export const config = {
  matcher: ["/"],
};
