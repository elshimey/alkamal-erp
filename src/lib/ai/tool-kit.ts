import "server-only";
import { z } from "zod";
import type { CurrentUser } from "@/lib/auth";

// أداة يستدعيها كلود أو ChatGPT: اسمها ووصفها ومدخلاتها (zod، ومنها يُبنى مخطط JSON)، وهل تقرأ فقط.

export interface ToolContext {
  user: CurrentUser;
  company: { name: string; code: string };
  clientName: string;
  /** الأدوات المتاحة لهذا المستخدم، والمخفية وسببها (مثل get_capabilities في وافق) */
  tools: { available: string[]; hidden: { name: string; missingPermission: string }[] };
}

export interface AiTool {
  name: string;
  title: string;
  description: string;
  readOnly: boolean;
  input: z.ZodObject;
  run: (args: never, ctx: ToolContext) => Promise<unknown>;
}

export function defineTool<S extends z.ZodObject>(t: { name: string; title: string; description: string; readOnly: boolean; input: S; run: (args: z.infer<S>, ctx: ToolContext) => Promise<unknown> }): AiTool {
  return t as unknown as AiTool;
}

/** خطأ يُرسل نصه للمساعد كما هو (رسالة عربية مفهومة). */
export type AiErrorCode = "permission_denied" | "invalid_input" | "not_found" | "conflict";
export class AiError extends Error {
  constructor(
    message: string,
    readonly code: AiErrorCode = "invalid_input",
  ) {
    super(message);
  }
}
export const aiError = (message: string, code?: AiErrorCode) => new AiError(message, code ?? (/صلاحية/.test(message) ? "permission_denied" : /لا توجد|غير موجود/.test(message) ? "not_found" : "invalid_input"));

export function inputSchema(t: AiTool) {
  const schema = z.toJSONSchema(t.input, { target: "draft-2020-12", io: "input" }) as Record<string, unknown>;
  delete schema.$schema;
  return schema;
}
