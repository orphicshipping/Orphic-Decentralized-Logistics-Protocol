import { MaterialsDesk } from "@/components/materials-desk"
import { loadDeskView } from "@/foundation/desk"

export const dynamic = "force-dynamic"

export default function DeskPage() {
  const view = loadDeskView()
  return <MaterialsDesk initial={view} />
}
