import { grantForToken } from "@/lib/ai/oauth";
import { handleMcp } from "@/lib/ai/mcp-server";
import { CORS, originOf } from "@/lib/ai/urls";

// نقطة ربط كلود وChatGPT (MCP عبر HTTP). تعمل من الخادم مباشرة: لا يحتاج المستخدم فتح البرنامج أو المتصفح بعد الربط الأول.
export const maxDuration = 60;

function unauthorized(req: Request) {
  const meta = `${originOf(req)}/.well-known/oauth-protected-resource/mcp`;
  return Response.json(
    { jsonrpc: "2.0", id: null, error: { code: -32001, message: "سجّل الدخول لحسابك في الكمال ERP أولاً" } },
    { status: 401, headers: { ...CORS, "WWW-Authenticate": `Bearer resource_metadata="${meta}", scope="erp"` } },
  );
}

export async function POST(req: Request) {
  const auth = req.headers.get("authorization") ?? "";
  const token = auth.toLowerCase().startsWith("bearer ") ? auth.slice(7).trim() : "";
  const grant = token ? await grantForToken(token) : null;
  if (!grant) return unauthorized(req);
  const body = await req.json().catch(() => undefined);
  const out = await handleMcp(body, grant);
  if (out === null) return new Response(null, { status: 202, headers: CORS });
  return Response.json(out, { headers: { ...CORS, "Cache-Control": "no-store" } });
}

// لا بث من الخادم (SSE)؛ الرد JSON مع كل طلب كما يسمح البروتوكول
export function GET() {
  return new Response(null, { status: 405, headers: { ...CORS, Allow: "POST, OPTIONS" } });
}
export function DELETE() {
  return new Response(null, { status: 405, headers: { ...CORS, Allow: "POST, OPTIONS" } });
}
export function OPTIONS() {
  return new Response(null, { status: 204, headers: CORS });
}
