import { NextRequest, NextResponse } from "next/server";
import { jwtVerify } from "jose";

const SECRET = new TextEncoder().encode(process.env.JWT_SECRET ?? "");

const PUBLIC_PATHS = ["/login", "/signup", "/invite"];

// Page-level auth redirect only. /api/* is excluded in the matcher: it is
// forwarded to Express, which enforces auth itself (and this way large PDF
// uploads are not buffered by the proxy's 10MB body limit).
export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;

  if (PUBLIC_PATHS.some((p) => pathname.startsWith(p))) {
    return NextResponse.next();
  }

  const token = request.cookies.get("token")?.value;
  const signedIn = token ? await jwtVerify(token, SECRET).then(() => true, () => false) : false;

  // "/" is the public landing page; signed-in people go straight to their dashboard.
  if (pathname === "/") {
    return signedIn ? NextResponse.redirect(new URL("/dashboard", request.url)) : NextResponse.next();
  }

  if (signedIn) return NextResponse.next();
  const login = new URL("/login", request.url);
  // An AI assistant's sign-in (OAuth consent) comes back to the same request after login.
  if (pathname.startsWith("/oauth/")) login.searchParams.set("next", pathname + request.nextUrl.search);
  return NextResponse.redirect(login);
}

export const config = {
  // .well-known: OAuth discovery for AI assistants, forwarded to the API (next.config.ts).
  matcher: ["/((?!api|\\.well-known|_next/static|_next/image|favicon.ico).*)"],
};
