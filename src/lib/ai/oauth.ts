import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { baseSql } from "@/db";
import { isSchemaName } from "@/db/tenant";

// ربط البرنامج بكلود وChatGPT (قرار أحمد 2026-12-11): OAuth 2.1 كما يطلبه الاثنان لموصّل MCP بعيد:
// تسجيل البرنامج نفسه (DCR)، ثم دخول المستخدم وموافقته في صفحة الكمال (/oauth/authorize) مع PKCE (S256)،
// ثم رمز وصول قصير ورمز تجديد يتغير مع كل تجديد. الرموز تُحفظ مُجزّأة فقط، والربط يحمل الشركة والمستخدم.
// جداول platform فقط (baseSql)؛ كل بيانات الشركة تُقرأ بعدها بـ db داخل runInTenant.

export const ACCESS_SECONDS = 60 * 60;
export const REFRESH_DAYS = 60;
const CODE_SECONDS = 5 * 60;

export const sha256 = (v: string) => createHash("sha256").update(v).digest("hex");
const token = () => randomBytes(32).toString("base64url");

/** عنوان رجوع مقبول: https، أو جهاز المستخدم نفسه (localhost) لكلود على الكمبيوتر. */
export function validRedirect(uri: string) {
  try {
    const u = new URL(uri);
    if (u.hash) return false;
    if (u.protocol === "https:") return true;
    return u.protocol === "http:" && (u.hostname === "localhost" || u.hostname === "127.0.0.1");
  } catch {
    return false;
  }
}

const loopback = (u: URL) => u.protocol === "http:" && (u.hostname === "localhost" || u.hostname === "127.0.0.1");

/** يطابق عنوان الرجوع المسجل حرفياً، إلا عنوان الجهاز نفسه فيُتجاهل رقم المنفذ (RFC 8252). */
export function redirectMatches(registered: string[], uri: string) {
  if (registered.includes(uri)) return true;
  let u: URL;
  try {
    u = new URL(uri);
  } catch {
    return false;
  }
  if (!loopback(u)) return false;
  return registered.some((r) => {
    try {
      const x = new URL(r);
      return loopback(x) && x.hostname === u.hostname && x.pathname === u.pathname && x.search === u.search;
    } catch {
      return false;
    }
  });
}

export interface AiClient {
  id: string;
  name: string;
  redirect_uris: string[];
}

export async function registerClient(input: { name?: unknown; redirectUris?: unknown }): Promise<AiClient> {
  const uris = Array.isArray(input.redirectUris) ? input.redirectUris.filter((u): u is string => typeof u === "string") : [];
  if (!uris.length || uris.length > 10 || uris.some((u) => u.length > 500 || !validRedirect(u))) throw new Error("invalid_redirect_uri");
  const name = (typeof input.name === "string" && input.name.trim().slice(0, 120)) || "مساعد ذكاء اصطناعي";
  const id = `alk_${randomBytes(18).toString("base64url")}`;
  await baseSql`insert into platform.ai_clients (id, name, redirect_uris) values (${id}, ${name}, ${uris})`;
  return { id, name, redirect_uris: uris };
}

export async function getClient(id: string): Promise<AiClient | null> {
  if (!id || id.length > 64) return null;
  const [c] = await baseSql<AiClient[]>`select id, name, redirect_uris from platform.ai_clients where id = ${id}`;
  return c ?? null;
}

/** رمز الموافقة (5 دقائق، مرة واحدة) بعد أن يدخل المستخدم ويضغط «سماح». */
export async function createCode(input: { clientId: string; redirectUri: string; codeChallenge: string; schema: string; userId: number }) {
  if (!isSchemaName(input.schema)) throw new Error("مخطط شركة غير صالح");
  const code = token();
  await baseSql`delete from platform.ai_codes where expires_at < now()`;
  await baseSql`insert into platform.ai_codes (code_hash, client_id, redirect_uri, code_challenge, schema_name, user_id, expires_at)
    values (${sha256(code)}, ${input.clientId}, ${input.redirectUri}, ${input.codeChallenge}, ${input.schema}, ${input.userId}, now() + make_interval(secs => ${CODE_SECONDS}))`;
  return code;
}

export interface TokenSet {
  access_token: string;
  token_type: "Bearer";
  expires_in: number;
  refresh_token: string;
  scope: string;
}

const tokenSet = (access: string, refresh: string): TokenSet => ({ access_token: access, token_type: "Bearer", expires_in: ACCESS_SECONDS, refresh_token: refresh, scope: "erp" });

/** PKCE S256: base64url(sha256(verifier)) يساوي التحدي المحفوظ. */
export const pkceOk = (verifier: string, challenge: string) =>
  /^[A-Za-z0-9\-._~]{43,128}$/.test(verifier) && createHash("sha256").update(verifier).digest("base64url") === challenge;

export async function exchangeCode(input: { code: string; clientId: string; redirectUri: string; verifier: string }): Promise<TokenSet | null> {
  const [row] = await baseSql<{ client_id: string; redirect_uri: string; code_challenge: string; schema_name: string; user_id: number; expired: boolean }[]>`
    delete from platform.ai_codes where code_hash = ${sha256(input.code)}
    returning client_id, redirect_uri, code_challenge, schema_name, user_id::int as user_id, expires_at < now() as expired`;
  if (!row || row.expired || row.client_id !== input.clientId || row.redirect_uri !== input.redirectUri || !pkceOk(input.verifier, row.code_challenge)) return null;
  const client = await getClient(row.client_id);
  if (!client) return null;
  const access = token();
  const refresh = token();
  await baseSql`insert into platform.ai_grants (schema_name, user_id, client_id, client_name, access_hash, access_expires_at, refresh_hash, refresh_expires_at)
    values (${row.schema_name}, ${row.user_id}, ${client.id}, ${client.name}, ${sha256(access)}, now() + make_interval(secs => ${ACCESS_SECONDS}),
      ${sha256(refresh)}, now() + make_interval(days => ${REFRESH_DAYS}))`;
  return tokenSet(access, refresh);
}

/** التجديد يغيّر الرمزين معاً، والقديم لا يعمل بعدها. الربط المفصول لا يُجدَّد. */
export async function refreshGrant(input: { refreshToken: string; clientId: string }): Promise<TokenSet | null> {
  const access = token();
  const refresh = token();
  const [row] = await baseSql<{ id: number }[]>`
    update platform.ai_grants set access_hash = ${sha256(access)}, access_expires_at = now() + make_interval(secs => ${ACCESS_SECONDS}),
      refresh_hash = ${sha256(refresh)}, refresh_expires_at = now() + make_interval(days => ${REFRESH_DAYS})
    where refresh_hash = ${sha256(input.refreshToken)} and client_id = ${input.clientId} and revoked_at is null and refresh_expires_at > now()
    returning id::int as id`;
  return row ? tokenSet(access, refresh) : null;
}

export interface Grant {
  id: number;
  schema: string;
  userId: number;
  clientName: string;
}

/** صاحب رمز الوصول: الشركة والمستخدم، أو null إن انتهى أو فُصل. */
export async function grantForToken(accessToken: string): Promise<Grant | null> {
  if (!accessToken || accessToken.length > 200) return null;
  const [g] = await baseSql<{ id: number; schema_name: string; user_id: number; client_name: string; stale: boolean }[]>`
    select id::int as id, schema_name, user_id::int as user_id, client_name, (last_used_at is null or last_used_at < now() - interval '5 minutes') as stale
    from platform.ai_grants where access_hash = ${sha256(accessToken)} and revoked_at is null and access_expires_at > now()`;
  if (!g || !isSchemaName(g.schema_name)) return null;
  if (g.stale) await baseSql`update platform.ai_grants set last_used_at = now() where id = ${g.id}`;
  return { id: g.id, schema: g.schema_name, userId: g.user_id, clientName: g.client_name };
}

export interface GrantRow {
  id: number;
  userId: number;
  clientName: string;
  createdAt: Date;
  lastUsedAt: Date | null;
}

/** الربط القائم في شركة: لمستخدم واحد، أو للكل (المدير). */
export async function listGrants(schema: string, userId?: number): Promise<GrantRow[]> {
  // منصة baseSql قد تعيد الوقت نصاً، فيُحوَّل لتاريخ هنا
  const rows = await baseSql<{ id: number; user_id: number; client_name: string; created_at: Date | string; last_used_at: Date | string | null }[]>`
    select id::int as id, user_id::int as user_id, client_name, created_at, last_used_at from platform.ai_grants
    where schema_name = ${schema} and revoked_at is null and refresh_expires_at > now() ${userId ? baseSql`and user_id = ${userId}` : baseSql``}
    order by created_at desc`;
  return rows.map((r) => ({ id: r.id, userId: r.user_id, clientName: r.client_name, createdAt: new Date(r.created_at), lastUsedAt: r.last_used_at ? new Date(r.last_used_at) : null }));
}

/** فصل الربط فوراً: الرمزان لا يعملان بعده. userId فارغ = المدير يفصل ربط أي مستخدم في شركته. */
export async function revokeGrant(schema: string, id: number, userId?: number) {
  const rows = await baseSql`update platform.ai_grants set revoked_at = now()
    where id = ${id} and schema_name = ${schema} and revoked_at is null ${userId ? baseSql`and user_id = ${userId}` : baseSql``} returning id`;
  return rows.length > 0;
}

/**
 * مفتاح عدم التكرار: يحجز المفتاح قبل التنفيذ. يعيد null إن كان جديداً (نفّذ ثم احفظ النتيجة بـ saveRequest)،
 * أو النتيجة المحفوظة إن نُفّذ من قبل، أو «pending» إن كان التنفيذ الأول ما زال جارياً.
 */
export async function claimRequest(grantId: number, key: string, tool: string): Promise<null | "pending" | { result: unknown }> {
  const inserted = await baseSql`insert into platform.ai_requests (grant_id, key, tool) values (${grantId}, ${key}, ${tool}) on conflict do nothing returning key`;
  if (inserted.length) return null;
  const [r] = await baseSql<{ result: unknown }[]>`select result from platform.ai_requests where grant_id = ${grantId} and key = ${key}`;
  return r?.result == null ? "pending" : { result: r.result };
}

export async function saveRequest(grantId: number, key: string, result: unknown) {
  await baseSql`update platform.ai_requests set result = ${JSON.stringify(result ?? null)}::jsonb where grant_id = ${grantId} and key = ${key}`;
}

/** فشل التنفيذ: يُحرَّر المفتاح لتُعاد المحاولة به بعد التصحيح. */
export async function releaseRequest(grantId: number, key: string) {
  await baseSql`delete from platform.ai_requests where grant_id = ${grantId} and key = ${key} and result is null`;
}
