import { getDesk, resetDesk } from "@/foundation/desk"
import { handleRequest } from "@/foundation/http"

export const dynamic = "force-dynamic"

async function dispatch(
  request: Request,
  context: { params: Promise<{ path: string[] }> },
) {
  if (process.env.PILOT_DEPLOYMENT === "true") {
    return Response.json({ error: "pilot-boundary", message: "Local fixture APIs are disabled in the pilot deployment." }, { status: 404 })
  }
  const { path: segments } = await context.params
  return handleRequest(request, segments, {
    foundation: getDesk,
    reset: resetDesk,
  })
}

export { dispatch as GET, dispatch as POST }
