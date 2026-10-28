import { getDesk, resetDesk } from "@/foundation/desk"
import { handleRequest } from "@/foundation/http"
import { fixtureDeskEnabled } from "@/foundation/fixture-policy"

export const dynamic = "force-dynamic"

async function dispatch(
  request: Request,
  context: { params: Promise<{ path: string[] }> },
) {
  if (!fixtureDeskEnabled()) {
    return Response.json({ error: "fixture-disabled", message: "Local fixture APIs are disabled." }, { status: 404, headers: { "cache-control": "no-store" } })
  }
  const { path: segments } = await context.params
  return handleRequest(request, segments, {
    foundation: getDesk,
    reset: resetDesk,
  })
}

export { dispatch as GET, dispatch as POST }
