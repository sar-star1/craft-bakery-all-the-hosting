import { NextResponse, type NextRequest } from "next/server";
import { SESSION_COOKIE, verifySessionToken } from "@/lib/authToken";

// Password gate for the dashboard. Public on purpose: the /order storefront
// (clients place orders there), the Telegram webhook and the cron routes (both
// authenticate themselves with their own secrets), the login page, and the
// read-only published website text the public site builds from.
// The short ordering domain (STORE_URL) shows the storefront and nothing else: its front page is
// the storefront, and any dashboard address there goes back to it.
function isStoreHost(request: NextRequest): boolean {
  const store = process.env.STORE_URL;
  if (!store) return false;
  try {
    const want = new URL(store).host.toLowerCase();
    const got = (request.headers.get("host") ?? "").toLowerCase();
    return got === want;
  } catch {
    return false;
  }
}

export async function middleware(request: NextRequest) {
  if (isStoreHost(request)) {
    const url = request.nextUrl.clone();
    if (url.pathname === "/") {
      url.pathname = "/order";
      return NextResponse.rewrite(url);
    }
    url.pathname = "/";
    url.search = "";
    return NextResponse.redirect(url);
  }

  const password = process.env.DASHBOARD_PASSWORD;
  const hasRealData = Boolean(process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY);

  if (!password) {
    if (!hasRealData) return noIndex(NextResponse.next());
    return redirectToLogin(request, "config");
  }

  if (await verifySessionToken(request.cookies.get(SESSION_COOKIE)?.value, password)) {
    return noIndex(NextResponse.next());
  }
  return redirectToLogin(request);
}

function redirectToLogin(request: NextRequest, error?: string) {
  const url = request.nextUrl.clone();
  const next = request.nextUrl.pathname + request.nextUrl.search;
  url.pathname = "/login";
  url.search = `?${error ? `error=${error}&` : ""}next=${encodeURIComponent(next)}`;
  return noIndex(NextResponse.redirect(url));
}

// Dashboard pages must never show up in search results.
function noIndex(res: NextResponse) {
  res.headers.set("X-Robots-Tag", "noindex, nofollow, noarchive");
  res.headers.set("Cache-Control", "private, no-store");
  return res;
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon\\.ico|robots\\.txt|login|order(?:/|$)|api/telegram/webhook|api/cron/|api/website-content$|.*\\.(?:png|jpg|jpeg|gif|svg|webp|ico|css|js|woff2?)$).*)",
  ],
};
