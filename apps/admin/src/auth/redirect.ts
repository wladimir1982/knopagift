// Where to go after signing in: the `redirect` search parameter of /sign-in and /new-device.
// Anyone can write that parameter into a link, so only a path inside the admin app is accepted;
// everything else means "the home page" (no open redirect).

const HOME = "/";
/** Only used to resolve a path; never requested. */
const BASE = "https://admin.invalid";
/** Decoding more often than any real path needs is an attempt to hide something. */
const MAX_DECODINGS = 5;

/** True when a browser or a router could read the path as another host, however it is decoded. */
function canLeaveTheApp(pathname: string): boolean {
  let path = pathname;
  for (let i = 0; i <= MAX_DECODINGS; i += 1) {
    if (path.includes("//") || path.includes("\\") || hasControlCharacter(path)) return true;
    let decoded: string;
    try {
      decoded = decodeURIComponent(path);
    } catch {
      return true;
    }
    if (decoded === path) return false;
    path = decoded;
  }
  return true;
}

/** URL parsers drop tabs and line breaks, so "/<tab>/evil.com" would become "//evil.com". */
function hasControlCharacter(value: string): boolean {
  return /\p{Cc}/u.test(value);
}

/** The path, search and hash to open after signing in; the home page unless `value` is safe. */
export function safeRedirect(value: unknown): string {
  if (typeof value !== "string" || !value.startsWith("/") || hasControlCharacter(value)) {
    return HOME;
  }
  const rawPath = value.split(/[?#]/, 1)[0] ?? "";
  if (canLeaveTheApp(rawPath)) return HOME;

  let url: URL;
  try {
    url = new URL(value, BASE);
  } catch {
    return HOME;
  }
  // Checked again after "." and ".." segments are resolved: "/.//evil.com" becomes "//evil.com".
  if (url.origin !== BASE || canLeaveTheApp(url.pathname)) return HOME;
  // Back to the sign-in page would be a dead end.
  if (/^\/sign-in\/?$/.test(url.pathname)) return HOME;
  return `${url.pathname}${url.search}${url.hash}`;
}

export interface RedirectSearch {
  redirect?: string | undefined;
}

/**
 * `validateSearch` of the public pages: keeps a safe target and drops anything else. The router
 * merges this result over the raw search, so an unsafe value must be overwritten, not left out.
 */
export function redirectSearch(search: Record<string, unknown>): RedirectSearch {
  const redirect = safeRedirect(search.redirect);
  return { redirect: redirect === HOME ? undefined : redirect };
}
