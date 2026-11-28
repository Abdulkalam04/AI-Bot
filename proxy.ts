import { NextResponse } from "next/server";
import { auth } from "@/auth";

// Send signed-out visitors to /signin, and signed-in visitors away from it.
// API routes, Next internals and static files are excluded by the matcher below;
// /api/chat does its own session check and returns 401.
export default auth((request) => {
  const { pathname } = request.nextUrl;
  const signedIn = !!request.auth?.user;

  if (pathname === "/signin") {
    return signedIn ? NextResponse.redirect(new URL("/", request.url)) : NextResponse.next();
  }
  if (!signedIn) {
    return NextResponse.redirect(new URL("/signin", request.url));
  }
  return NextResponse.next();
});

export const config = {
  matcher: [
    "/((?!api|_next/static|_next/image|favicon.ico|sw.js|manifest.webmanifest|offline.html|.*\\.(?:png|svg|ico|jpg|jpeg|webp)$).*)",
  ],
};
