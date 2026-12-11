import "server-only";
import { getClient, redirectMatches, type AiClient } from "@/lib/ai/oauth";

// طلب الدخول القادم من كلود أو ChatGPT: يُفحص التطبيق وعنوان الرجوع قبل أي تحويل، فلا يصير البرنامج بوابة تحويل لمواقع أخرى.
export interface AuthorizeRequest {
  clientId: string;
  redirectUri: string;
  codeChallenge: string;
  state: string;
  client: AiClient;
}

type Raw = Record<string, string | string[] | undefined> | FormData;
const read = (p: Raw, k: string) => {
  const v = p instanceof FormData ? p.get(k) : p[k];
  return typeof v === "string" ? v : Array.isArray(v) ? (v[0] ?? "") : "";
};

/** يعيد الطلب الصحيح أو رسالة الخطأ التي تظهر في الصفحة (بلا تحويل). */
export async function parseAuthorize(p: Raw): Promise<AuthorizeRequest | { error: string }> {
  const clientId = read(p, "client_id");
  const redirectUri = read(p, "redirect_uri");
  const client = await getClient(clientId);
  if (!client) return { error: "التطبيق الذي طلب الربط غير معروف. ابدأ الربط من جديد من Claude أو ChatGPT." };
  if (!redirectUri || !redirectMatches(client.redirect_uris, redirectUri)) return { error: "عنوان الرجوع غير مسجل لهذا التطبيق. ابدأ الربط من جديد." };
  if (read(p, "response_type") && read(p, "response_type") !== "code") return { error: "نوع الطلب غير مدعوم." };
  const codeChallenge = read(p, "code_challenge");
  const method = read(p, "code_challenge_method") || "S256";
  if (!/^[A-Za-z0-9_-]{43,128}$/.test(codeChallenge) || method !== "S256") return { error: "طلب الربط ناقص (PKCE). ابدأ الربط من جديد." };
  return { clientId, redirectUri, codeChallenge, state: read(p, "state").slice(0, 500), client };
}

/** رابط صفحة الموافقة نفسها لإعادة فتحها بعد الدخول. */
export function authorizeHref(r: AuthorizeRequest) {
  const q = new URLSearchParams({ response_type: "code", client_id: r.clientId, redirect_uri: r.redirectUri, code_challenge: r.codeChallenge, code_challenge_method: "S256" });
  if (r.state) q.set("state", r.state);
  return `/oauth/authorize?${q}`;
}

/** رابط الرجوع إلى كلود أو ChatGPT بالنتيجة. */
export function backTo(r: AuthorizeRequest, params: Record<string, string>, issuer: string) {
  const u = new URL(r.redirectUri);
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
  if (r.state) u.searchParams.set("state", r.state);
  u.searchParams.set("iss", issuer);
  return u.toString();
}
