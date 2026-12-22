import { NextRequest, NextResponse } from "next/server";

// Password-protects the dashboard with HTTP Basic auth.
// Replace with your site's own login if you already have one.
export function middleware(req: NextRequest) {
  const user = process.env.DASHBOARD_USER;
  const pass = process.env.DASHBOARD_PASSWORD;
  if (!user || !pass) {
    return new NextResponse("Set DASHBOARD_USER and DASHBOARD_PASSWORD to open the dashboard.", { status: 503 });
  }
  const header = req.headers.get("authorization") ?? "";
  if (header.startsWith("Basic ")) {
    const [u, ...rest] = atob(header.slice(6)).split(":");
    if (u === user && rest.join(":") === pass) return NextResponse.next();
  }
  return new NextResponse("Authentication required", {
    status: 401,
    headers: { "WWW-Authenticate": 'Basic realm="WhatsApp dashboard"' },
  });
}

export const config = { matcher: ["/dashboard/:path*"] };
