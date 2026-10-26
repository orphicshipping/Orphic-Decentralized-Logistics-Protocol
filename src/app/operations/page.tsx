import { OperationsDesk } from "@/components/operations-desk"
import { planEnquiry, WORKED_ENQUIRY } from "@/logistics/workflow"

export const dynamic = "force-dynamic"

export default function OperationsPage() {
  const worked = planEnquiry(WORKED_ENQUIRY)
  return (
    <main className="mx-auto grid max-w-3xl gap-4 px-4 py-6">
      <header className="grid gap-2">
        <p className="text-muted-foreground font-mono text-[11px] tracking-[0.18em] uppercase">Operator desk</p>
        <h1 className="font-heading text-3xl tracking-tight">Enquiry, all-in quote, dry-run booking</h1>
        <p className="text-sm">
          One copper move by land, sea, and land. The sell quote is 2,400 USD and the buy freight is 1,800 USD.
          Handling is missing and taxes are unreviewed, so the quoted margin stays unknown. A supplier reference does not finish the shipment: execution is not authorized.
          Records stay in the existing ledger. This desk does not open a second book.
        </p>
      </header>
      <section className="grid gap-1 border px-3 py-2 text-sm">
        <p>Worked result: quoted margin {worked.margins.quoted.amount.amount ?? "unknown"}. Booking {worked.booking.status}. Production {worked.production}.</p>
        <p>Pass-through amounts are left out of the company margin. Invoice price minus freight alone is not the reconciled result.</p>
      </section>
      <OperationsDesk />
    </main>
  )
}
