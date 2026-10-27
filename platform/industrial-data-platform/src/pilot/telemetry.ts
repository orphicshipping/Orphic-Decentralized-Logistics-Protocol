type Labels = Record<string, string>

export class PilotTelemetry {
  private readonly counters = new Map<string, number>()
  private readonly gauges = new Map<string, number>()

  increment(name: string, labels: Labels = {}, amount = 1): void {
    const key = metricKey(name, labels)
    this.counters.set(key, (this.counters.get(key) ?? 0) + amount)
  }

  gauge(name: string, value: number, labels: Labels = {}): void {
    if (!Number.isFinite(value)) throw new Error("Metric gauges must be finite.")
    this.gauges.set(metricKey(name, labels), value)
  }

  prometheus(): string {
    const lines = [
      "# HELP pilot_build_info Pilot deployment process information.",
      "# TYPE pilot_build_info gauge",
      'pilot_build_info{authority="append_only_journal",mode="shadow"} 1',
    ]
    for (const [key, value] of [...this.counters].sort()) lines.push(`${key} ${value}`)
    for (const [key, value] of [...this.gauges].sort()) lines.push(`${key} ${value}`)
    return `${lines.join("\n")}\n`
  }
}

function metricKey(name: string, labels: Labels): string {
  if (!/^[a-zA-Z_:][a-zA-Z0-9_:]*$/.test(name)) throw new Error("Metric names must use Prometheus syntax.")
  const entries = Object.entries(labels).sort(([left], [right]) => left.localeCompare(right))
  if (!entries.length) return name
  const encoded = entries.map(([key, value]) => `${key}="${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\n")}"`).join(",")
  return `${name}{${encoded}}`
}
