import Link from "next/link"

const LINKS = [
  { href: "/offering", id: "map", label: "Map" },
  { href: "/offering/services", id: "services", label: "Services" },
  { href: "/offering/industries", id: "industries", label: "Industries" },
  { href: "/offering/case-studies", id: "case-studies", label: "Case studies" },
  { href: "/offering/insights", id: "insights", label: "Insights" },
  { href: "/offering/platform", id: "platform", label: "Platform" },
  { href: "/offering/network", id: "network", label: "Network" },
  { href: "/offering/track", id: "track", label: "Track" },
  { href: "/offering/contact", id: "contact", label: "Contact" },
] as const

export function OfferingNav({ current }: { current: string }) {
  return (
    <nav aria-label="Offering" className="flex gap-1 overflow-x-auto pb-1">
      {LINKS.map((link) => (
        <Link
          key={link.href}
          href={link.href}
          aria-current={link.id === current ? "page" : undefined}
          className={`shrink-0 rounded-md px-2.5 py-1 text-sm ${link.id === current ? "bg-primary text-primary-foreground" : "hover:bg-muted"}`}
        >
          {link.label}
        </Link>
      ))}
    </nav>
  )
}
