export function parseStrictJson(source: string): unknown {
  let offset = 0

  const fail = (message: string): never => {
    throw new SyntaxError(`${message} at byte ${Buffer.byteLength(source.slice(0, offset), "utf8")}.`)
  }

  const whitespace = (): void => {
    while (offset < source.length && /[\t\n\r ]/.test(source[offset])) offset += 1
  }

  const string = (): string => {
    if (source[offset] !== '"') fail("Expected a JSON string")
    const start = offset
    offset += 1
    while (offset < source.length) {
      const character = source[offset]
      if (character === '"') {
        offset += 1
        return JSON.parse(source.slice(start, offset)) as string
      }
      if (character === "\\") {
        offset += 2
        continue
      }
      if (character.charCodeAt(0) < 0x20) fail("Unescaped control character in JSON string")
      offset += 1
    }
    return fail("Unterminated JSON string")
  }

  const value = (): unknown => {
    whitespace()
    const character = source[offset]
    if (character === '"') return string()
    if (character === "{") return object()
    if (character === "[") return array()
    for (const [literal, parsed] of [["true", true], ["false", false], ["null", null]] as const) {
      if (source.startsWith(literal, offset)) {
        offset += literal.length
        return parsed
      }
    }
    const match = source.slice(offset).match(/^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?/)
    if (!match) return fail("Expected a JSON value")
    offset += match[0].length
    const parsed = Number(match[0])
    if (!Number.isFinite(parsed)) fail("JSON number is outside the finite range")
    if (parsed === 0 && /[1-9]/.test(match[0].split(/[eE]/)[0])) fail("Nonzero JSON number underflows binary64")
    return parsed
  }

  const object = (): Record<string, unknown> => {
    offset += 1
    whitespace()
    const output: Record<string, unknown> = Object.create(null) as Record<string, unknown>
    const keys = new Set<string>()
    if (source[offset] === "}") {
      offset += 1
      return output
    }
    while (offset < source.length) {
      whitespace()
      const key = string()
      if (keys.has(key)) fail(`Duplicate JSON object member ${JSON.stringify(key)}`)
      keys.add(key)
      whitespace()
      if (source[offset] !== ":") fail("Expected ':' after JSON object member")
      offset += 1
      output[key] = value()
      whitespace()
      if (source[offset] === "}") {
        offset += 1
        return output
      }
      if (source[offset] !== ",") fail("Expected ',' or '}' in JSON object")
      offset += 1
    }
    return fail("Unterminated JSON object")
  }

  const array = (): unknown[] => {
    offset += 1
    whitespace()
    const output: unknown[] = []
    if (source[offset] === "]") {
      offset += 1
      return output
    }
    while (offset < source.length) {
      output.push(value())
      whitespace()
      if (source[offset] === "]") {
        offset += 1
        return output
      }
      if (source[offset] !== ",") fail("Expected ',' or ']' in JSON array")
      offset += 1
    }
    return fail("Unterminated JSON array")
  }

  whitespace()
  const parsed = value()
  whitespace()
  if (offset !== source.length) fail("Unexpected trailing data after JSON value")
  return parsed
}
