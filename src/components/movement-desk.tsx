"use client"

import { useState } from "react"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { draftMovement, recordMovementStatus, type Mode, type Movement } from "@/products/movement"

const MODES: Mode[] = ["land", "air", "sea"]

export function MovementDesk({ initial }: { initial: Movement }) {
  const [commodity, setCommodity] = useState(initial.commodity)
  const [stops, setStops] = useState(initial.stops.join(" → "))
  const [modes, setModes] = useState<Mode[]>(initial.modes)
  const [constraint, setConstraint] = useState(initial.constraints.join(", "))
  const [movement, setMovement] = useState(initial)
  const [status, setStatus] = useState("handed off at the port")
  const [notice, setNotice] = useState<string | null>(null)

  function draft() {
    const next = draftMovement({
      commodity,
      stops: stops.split("→").map((item) => item.trim()),
      modes,
      constraints: constraint.split(",").map((item) => item.trim()).filter(Boolean),
      massKg: null,
    })
    setMovement(next)
    setNotice(next.status === "refused" ? `Scope refused: ${next.missing.join(", ")}.` : "Scope drafted. No operator, price, or booking.")
  }

  function observe() {
    try {
      const next = recordMovementStatus(movement, {
        status,
        role: "receipt",
        value: "2026-10-24T22:00:00.000Z",
        scale: "UTC",
      })
      setMovement(next)
      setNotice("Status recorded against the receipt stamp. It is not a live feed.")
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Status refused.")
    }
  }

  return (
    <form className="grid gap-3 text-sm" onSubmit={(event) => event.preventDefault()}>
      <label className="grid gap-1">
        Commodity
        <Input value={commodity} onChange={(event) => setCommodity(event.target.value)} />
      </label>
      <label className="grid gap-1">
        Stops, separated by arrows
        <Input value={stops} onChange={(event) => setStops(event.target.value)} />
      </label>
      <fieldset className="grid gap-1">
        <legend>Modes, in leg order</legend>
        <div className="flex flex-wrap gap-2">
          {MODES.map((mode) => (
            <Button
              key={mode}
              type="button"
              variant={modes.includes(mode) ? "default" : "outline"}
              onClick={() => setModes((current) => current.includes(mode) ? current.filter((item) => item !== mode) : [...current, mode])}
            >
              {mode}
            </Button>
          ))}
        </div>
      </fieldset>
      <label className="grid gap-1">
        Constraints
        <Input value={constraint} onChange={(event) => setConstraint(event.target.value)} />
      </label>
      <div className="flex flex-wrap gap-2">
        <Button type="button" onClick={draft}>Draft the scope</Button>
        <Button type="button" variant="outline" onClick={observe}>Record a receipt-stamped status</Button>
      </div>
      <label className="grid gap-1">
        Status text
        <Input value={status} onChange={(event) => setStatus(event.target.value)} />
      </label>
      {notice && <p>{notice}</p>}
      <dl className="grid gap-1 border px-3 py-2">
        <div>Status {movement.status}. Legs {movement.legs.length}. Handoffs {movement.handoffs.length}. Mass {movement.mass.presence}.</div>
        <div>Price is unset. Insurance is not offered. Customs is not offered.</div>
        {movement.legs.map((leg) => (
          <div key={leg.index}>{leg.mode}: {leg.from} to {leg.to}. Operator unnamed. Not booked.</div>
        ))}
        {movement.events.map((event, index) => (
          <div key={index}>{event.status} · {event.stamp.role} {event.stamp.value} {event.stamp.scale}</div>
        ))}
      </dl>
    </form>
  )
}
