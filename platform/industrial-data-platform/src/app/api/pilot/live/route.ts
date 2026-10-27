export const dynamic = "force-dynamic"

export async function GET() {
  return Response.json({ status: "live", mode: "shadow", authority: "none" }, {
    status: 200,
    headers: { "cache-control": "no-store" },
  })
}
