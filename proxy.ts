import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { DEMO } from "@/lib/demo";

// Refreshes the Supabase session and lets only the owner through. RLS is the real lock; this is the front door.
export async function proxy(req: NextRequest) {
  if (DEMO) return demoProxy(req);
  if (isPublic(req.nextUrl.pathname)) return NextResponse.next();
  let res = NextResponse.next({ request: req });
  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    {
      cookies: {
        getAll: () => req.cookies.getAll(),
        setAll: (list) => {
          list.forEach(({ name, value }) => req.cookies.set(name, value));
          res = NextResponse.next({ request: req });
          list.forEach(({ name, value, options }) => res.cookies.set(name, value, options));
        },
      },
    },
  );
  const { data } = await supabase.auth.getClaims();
  if (!data?.claims.sub || data.claims.sub !== process.env.OWNER_ID) {
    const url = new URL("/login", req.url);
    url.search = "";
    url.searchParams.set("next", req.nextUrl.pathname + req.nextUrl.search);
    if (data?.claims.sub) url.searchParams.set("denied", "1");
    return NextResponse.redirect(url);
  }
  return res;
}

// The demo has no sign-in, and does not offer the endpoints that need one or that reach outside.
function demoProxy(req: NextRequest) {
  const { pathname } = req.nextUrl;
  if (/^\/(login|auth|oauth)(\/|$)/.test(pathname))
    return NextResponse.redirect(new URL("/", req.url));
  if (/^\/(\.well-known|api\/(sync$|mcp|calendar))(\/|$)/.test(pathname))
    return new NextResponse("Not found", { status: 404 });
  return NextResponse.next();
}

// Sign-in, OAuth metadata, and API routes that check their own credentials.
const isPublic = (path: string) =>
  /^\/(login|auth\/callback|api\/(sync|mcp|calendar|rebuild)|\.well-known\/)/.test(path);

export const config = {
  matcher: ["/((?!_next/|favicon\\.ico|manifest\\.webmanifest|icon|apple-icon).*)"],
};
