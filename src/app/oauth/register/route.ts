import { registerClient } from "@/lib/ai/oauth";
import { CORS } from "@/lib/ai/urls";

// تسجيل التطبيق آلياً (RFC 7591): كلود وChatGPT يسجلان نفسيهما أول مرة. لا يمنح أي وصول؛ الوصول بدخول المستخدم وموافقته فقط.
export async function POST(req: Request) {
  const body = (await req.json().catch(() => null)) as { client_name?: unknown; redirect_uris?: unknown } | null;
  try {
    const c = await registerClient({ name: body?.client_name, redirectUris: body?.redirect_uris });
    return Response.json(
      {
        client_id: c.id,
        client_name: c.name,
        redirect_uris: c.redirect_uris,
        grant_types: ["authorization_code", "refresh_token"],
        response_types: ["code"],
        token_endpoint_auth_method: "none",
        client_id_issued_at: Math.floor(Date.now() / 1000),
      },
      { status: 201, headers: CORS },
    );
  } catch (err) {
    return Response.json({ error: "invalid_redirect_uri", error_description: err instanceof Error ? err.message : "invalid" }, { status: 400, headers: CORS });
  }
}
export function OPTIONS() {
  return new Response(null, { status: 204, headers: CORS });
}
