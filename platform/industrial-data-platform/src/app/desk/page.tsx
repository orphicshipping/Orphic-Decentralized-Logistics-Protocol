import { MaterialsDesk } from "@/components/materials-desk"
import { loadDeskView } from "@/foundation/desk"
import { fixtureDeskEnabled } from "@/foundation/fixture-policy"
import { notFound } from "next/navigation"

export const dynamic = "force-dynamic"

export default function DeskPage() {
  if (!fixtureDeskEnabled()) notFound()
  const view = loadDeskView()
  return <MaterialsDesk initial={view} />
}
