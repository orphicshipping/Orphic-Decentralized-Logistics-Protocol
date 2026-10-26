import { getDesk, resetDesk } from "@/foundation/desk"
import { handleRequest } from "@/foundation/http"

export const dynamic = "force-dynamic"

async function dispatch(
  request: Request,
  context: { params: Promise<{ path: string[] }> },
) {
  const { path: segments } = await context.params
  return handleRequest(request, segments, {
    foundation: getDesk,
    reset: resetDesk,
  })
}

export { dispatch as GET, dispatch as POST }
