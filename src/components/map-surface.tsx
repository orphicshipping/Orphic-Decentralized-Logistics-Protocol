export function MapSurface({
  lon,
  lat,
  label,
}: {
  lon: number
  lat: number
  label: string
}) {
  const x = ((lon + 84) / 6) * 280 + 20
  const y = ((44 - lat) / 3) * 160 + 16
  return (
    <figure className="border bg-card">
      <svg viewBox="0 0 320 190" role="img" aria-label={`${label} at ${lat}, ${lon}`} className="h-44 w-full">
        <rect width="320" height="190" fill="oklch(0.94 0.02 210)" />
        <path
          d="M20 40 L70 28 L120 46 L160 30 L210 48 L260 36 L300 58 L300 150 L240 140 L180 158 L120 136 L60 150 L20 132 Z"
          fill="oklch(0.9 0.03 95)"
          stroke="oklch(0.4 0.03 55)"
          strokeWidth="1"
        />
        <circle cx={x} cy={y} r="5" fill="oklch(0.47 0.14 32)" />
        <text x={x + 8} y={y + 4} fontSize="11" fill="oklch(0.23 0.02 55)">
          {label}
        </text>
      </svg>
      <figcaption className="text-muted-foreground border-t px-3 py-2 text-xs">
        Display view only. This drawing is not a datum, not a Web Mercator ground distance, and not a NAD83(CSRS) position. The Huron South pin is schematic. LineString admission stays refused.
      </figcaption>
    </figure>
  )
}
