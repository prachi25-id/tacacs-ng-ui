export function parseLogTimestamp(raw?: string | null): Date | null {
  if (!raw) return null
  const trimmed = raw.trim()

  // TACACS format: "2026-12-15 10:20:30 +0700"
  const tacacsMatch = trimmed.match(
    /^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2}) ([+-]\d{2})(\d{2})$/,
  )
  if (tacacsMatch) {
    const iso = `${tacacsMatch[1]}T${tacacsMatch[2]}${tacacsMatch[3]}:${tacacsMatch[4]}`
    const parsed = new Date(iso)
    return Number.isNaN(parsed.getTime()) ? null : parsed
  }

  // RADIUS device-events.log format: "2026-12-15-10.20.30.123456"
  const radiusLogMatch = trimmed.match(
    /^(\d{4}-\d{2}-\d{2})-(\d{2})\.(\d{2})\.(\d{2})(?:\.(\d+))?$/,
  )
  if (radiusLogMatch) {
    const ms = radiusLogMatch[5]
      ? radiusLogMatch[5].slice(0, 3).padEnd(3, "0")
      : "000"
    const iso = `${radiusLogMatch[1]}T${radiusLogMatch[2]}:${radiusLogMatch[3]}:${radiusLogMatch[4]}.${ms}Z`
    const parsed = new Date(iso)
    return Number.isNaN(parsed.getTime()) ? null : parsed
  }

  const parsed = new Date(trimmed)
  return Number.isNaN(parsed.getTime()) ? null : parsed
}

export function extractDatePart(raw?: string | null): string {
  if (!raw) return ""
  const match = raw.trim().match(/^(\d{4}-\d{2}-\d{2})/)
  if (match) return match[1]
  const parsed = parseLogTimestamp(raw)
  return parsed ? parsed.toISOString().slice(0, 10) : ""
}

export function formatLogTimestamp(raw?: string | null): string {
  if (!raw) return "—"
  const parsed = parseLogTimestamp(raw)
  if (!parsed) return raw
  return parsed.toLocaleString("en-US", { hour12: false })
}
