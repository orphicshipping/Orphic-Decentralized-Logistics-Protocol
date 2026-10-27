import { surfaceReadRoute } from "@/pilot/surface-read"
export const dynamic = "force-dynamic"
export const POST = (request: Request) => surfaceReadRoute(request,true)
