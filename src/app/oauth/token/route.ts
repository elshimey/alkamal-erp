import { exchangeCode, refreshGrant } from "@/lib/ai/oauth";
import { CORS } from "@/lib/ai/urls";

const H = { ...CORS, "Cache-Control": "no-store", Pragma: "no-cache" };
const err = (error: string, status = 400) => Response.json({ error }, { status, headers: H });

// تبديل رمز الموافقة برمز وصول (مع PKCE)، وتجديد الرمز (يتغير رمز التجديد مع كل تجديد)
export async function POST(req: Request) {
  const type = req.headers.get("content-type") ?? "";
  let p: URLSearchParams;
  if (type.includes("application/json")) {
    const j = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    p = new URLSearchParams(Object.entries(j).map(([k, v]) => [k, String(v ?? "")]));
  } else p = new URLSearchParams(await req.text());
  const clientId = p.get("client_id") ?? "";
  if (!clientId) return err("invalid_client", 401);
  const grant = p.get("grant_type");
  if (grant === "authorization_code") {
    const t = await exchangeCode({ code: p.get("code") ?? "", clientId, redirectUri: p.get("redirect_uri") ?? "", verifier: p.get("code_verifier") ?? "" });
    return t ? Response.json(t, { headers: H }) : err("invalid_grant");
  }
  if (grant === "refresh_token") {
    const t = await refreshGrant({ refreshToken: p.get("refresh_token") ?? "", clientId });
    return t ? Response.json(t, { headers: H }) : err("invalid_grant");
  }
  return err("unsupported_grant_type");
}
export function OPTIONS() {
  return new Response(null, { status: 204, headers: CORS });
}
