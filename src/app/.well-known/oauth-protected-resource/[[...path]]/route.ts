import { CORS, originOf, protectedResource } from "@/lib/ai/urls";

// وصف المورد المحمي (RFC 9728): يخبر كلود وChatGPT أين يسجل المستخدم دخوله
export function GET(req: Request) {
  return Response.json(protectedResource(originOf(req)), { headers: CORS });
}
export function OPTIONS() {
  return new Response(null, { status: 204, headers: CORS });
}
