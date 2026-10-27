"use client"

import Link from "next/link"
import { usePathname } from "next/navigation"
import type { ReactNode } from "react"

import { ACTIVITIES } from "@/architecture/vocabulary"

const LINKS = [
  { href: "/", label: "Overview" },
  { href: "/path", label: "Path" },
  { href: "/construction", label: "Construction" },
  ...ACTIVITIES.map((activity) => ({ href: activity.href, label: activity.label })),
  { href: "/portfolio", label: "Sources" },
  { href: "/retrieve", label: "Retrieve" },
  { href: "/commerce", label: "Commerce" },
  { href: "/offering", label: "Offering" },
  { href: "/decision", label: "Decision" },
  { href: "/operations", label: "Operations" },
  { href: "/flows", label: "Flows" },
  { href: "/industrial", label: "Industrial" },
  { href: "/desk", label: "Materials" },
]

export function WorkbenchShell({ children }: { children: ReactNode }) {
  const pathname = usePathname()
  return (
    <div className="min-h-screen">
      <header className="border-b bg-card">
        <div className="mx-auto flex max-w-6xl flex-col gap-3 px-4 py-3">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <Link href="/" className="font-heading text-xl tracking-tight">
              NotationsOS
            </Link>
            <p className="text-muted-foreground text-xs">Internal terminal · production NO-GO</p>
          </div>
          <nav aria-label="Workbench" className="flex gap-1 overflow-x-auto pb-1">
            {LINKS.map((link) => {
              const current = link.href === "/" ? pathname === "/" : pathname === link.href || pathname.startsWith(`${link.href}/`)
              return (
                <Link
                  key={link.href}
                  href={link.href}
                  aria-current={current ? "page" : undefined}
                  className={`shrink-0 rounded-md px-2.5 py-1 text-sm ${current ? "bg-primary text-primary-foreground" : "hover:bg-muted"}`}
                >
                  {link.label}
                </Link>
              )
            })}
          </nav>
        </div>
      </header>
      {children}
    </div>
  )
}
