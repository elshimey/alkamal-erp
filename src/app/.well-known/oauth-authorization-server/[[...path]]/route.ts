import { authorizationServer, CORS, originOf } from "@/lib/ai/urls";

// وصف خادم الدخول (RFC 8414)
export function GET(req: Request) {
  return Response.json(authorizationServer(originOf(req)), { headers: CORS });
}
export function OPTIONS() {
  return new Response(null, { status: 204, headers: CORS });
}
