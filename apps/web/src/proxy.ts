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

  return signedIn ? NextResponse.next() : NextResponse.redirect(new URL("/login", request.url));
}

export const config = {
  matcher: ["/((?!api|_next/static|_next/image|favicon.ico).*)"],
};
