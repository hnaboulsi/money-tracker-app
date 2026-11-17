import {
  getPublicOrigin,
  metadataCorsOptionsRequestHandler,
  protectedResourceHandler,
} from "mcp-handler";

// RFC 9728: tells MCP clients that Supabase Auth issues tokens for /api/mcp (the resource must be the MCP URL itself).
export const GET = (req: Request) =>
  protectedResourceHandler({
    authServerUrls: [`${process.env.NEXT_PUBLIC_SUPABASE_URL}/auth/v1`],
    resourceUrl: `${getPublicOrigin(req)}/api/mcp`,
  })(req);
export const OPTIONS = metadataCorsOptionsRequestHandler();
