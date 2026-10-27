"use client"

import { useState } from "react"

import { Button } from "@/components/ui/button"

export function PortfolioRunner() {
  const [pending, setPending] = useState(false)
  const [message, setMessage] = useState<string | null>(null)

  return (
    <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
      <Button
        disabled={pending}
        onClick={async () => {
          setPending(true)
          setMessage(null)
          try {
            const response = await fetch("/api/portfolio", {
              method: "POST",
              headers: {
                authorization: "Bearer local.ada",
                "content-type": "application/json",
              },
              body: "{}",
            })
            const body = (await response.json()) as { error?: string; message?: string; runs?: { acquisition: string }[] }
            if (!response.ok) throw new Error(body.message ?? body.error ?? "Qualification failed.")
            const qualified = body.runs?.filter((run) => run.acquisition === "qualified" || run.acquisition === "existing").length ?? 0
            setMessage(`${qualified} sources qualified internally. Blocked rows were not fetched. Reload to read the matrix.`)
            window.location.reload()
          } catch (error) {
            setMessage(error instanceof Error ? error.message : "Qualification failed closed.")
            setPending(false)
          }
        }}
      >
        {pending ? "Qualifying the eligible sources…" : "Run bounded qualification"}
      </Button>
      {message && <p className="text-sm">{message}</p>}
    </div>
  )
}
