import { FoundationError } from "../foundation/canonical"

export const SPATIAL_INDEX_CONTRACT_VERSION = "spatial.rtree.v1" as const

export type Bounds = {
  minX: number
  minY: number
  maxX: number
  maxY: number
}

export type SpatialIndexItem = {
  id: string
  frame: string
  bounds: Bounds
  sourceIds: string[]
}

type Node = {
  bounds: Bounds
  leaf: boolean
  children: (Node | SpatialIndexItem)[]
}

export type SpatialView = {
  contract: "spatial.rtree"
  contractVersion: typeof SPATIAL_INDEX_CONTRACT_VERSION
  frame: string
  query: Bounds
  items: SpatialIndexItem[]
  sourceIds: string[]
  authoritative: false
}

export type SpatialIndex = {
  contract: "spatial.rtree"
  contractVersion: typeof SPATIAL_INDEX_CONTRACT_VERSION
  frame: string
  size: number
  search: (query: Bounds, frame: string) => SpatialView
}

export function buildSpatialIndex(items: SpatialIndexItem[], options: { maxEntries?: number } = {}): SpatialIndex {
  if (items.length === 0) throw new FoundationError("spatial-index", "An R-tree needs at least one indexed observation.")
  const maxEntries = options.maxEntries ?? 8
  if (!Number.isInteger(maxEntries) || maxEntries < 2) {
    throw new FoundationError("spatial-index", "An R-tree node capacity must be an integer of at least two.")
  }
  const frame = items[0]?.frame
  if (!frame) throw new FoundationError("spatial-index", "Every indexed item declares a coordinate frame.")
  const ids = new Set<string>()
  const normalized = items.map((item) => {
    validateBounds(item.bounds)
    if (!item.id || ids.has(item.id) || item.frame !== frame || item.sourceIds.length === 0) {
      throw new FoundationError("spatial-index", "Indexed items need unique IDs, one shared frame, and source lineage.")
    }
    ids.add(item.id)
    return { ...item, bounds: { ...item.bounds }, sourceIds: [...new Set(item.sourceIds)] }
  })
  const root = pack(normalized, maxEntries)

  return {
    contract: "spatial.rtree",
    contractVersion: SPATIAL_INDEX_CONTRACT_VERSION,
    frame,
    size: normalized.length,
    search(query, queryFrame) {
      validateBounds(query)
      if (queryFrame !== frame) {
        throw new FoundationError("spatial-index", `The index frame ${frame} cannot answer a ${queryFrame} query without a declared conversion.`)
      }
      const found: SpatialIndexItem[] = []
      visit(root, query, found)
      found.sort((left, right) => left.id.localeCompare(right.id))
      return {
        contract: "spatial.rtree",
        contractVersion: SPATIAL_INDEX_CONTRACT_VERSION,
        frame,
        query: { ...query },
        items: found.map((item) => ({ ...item, bounds: { ...item.bounds }, sourceIds: [...item.sourceIds] })),
        sourceIds: [...new Set(found.flatMap((item) => item.sourceIds))],
        authoritative: false,
      }
    },
  }
}

function pack(items: SpatialIndexItem[], maxEntries: number): Node {
  let level: (Node | SpatialIndexItem)[] = [...items].sort((left, right) => left.bounds.minX - right.bounds.minX)
  let leaf = true
  while (level.length > maxEntries) {
    const next: Node[] = []
    for (let index = 0; index < level.length; index += maxEntries) {
      const children = level.slice(index, index + maxEntries)
      next.push({ bounds: union(children.map((child) => child.bounds)), leaf, children })
    }
    level = next.sort((left, right) => left.bounds.minX - right.bounds.minX)
    leaf = false
  }
  return { bounds: union(level.map((child) => child.bounds)), leaf, children: level }
}

function visit(node: Node, query: Bounds, found: SpatialIndexItem[]) {
  if (!intersects(node.bounds, query)) return
  for (const child of node.children) {
    if (isNode(child)) visit(child, query, found)
    else if (intersects(child.bounds, query)) found.push(child)
  }
}

function isNode(value: Node | SpatialIndexItem): value is Node {
  return "children" in value
}

function union(bounds: Bounds[]): Bounds {
  return bounds.reduce((result, item) => ({
    minX: Math.min(result.minX, item.minX),
    minY: Math.min(result.minY, item.minY),
    maxX: Math.max(result.maxX, item.maxX),
    maxY: Math.max(result.maxY, item.maxY),
  }))
}

function intersects(left: Bounds, right: Bounds): boolean {
  return left.minX <= right.maxX && left.maxX >= right.minX && left.minY <= right.maxY && left.maxY >= right.minY
}

function validateBounds(bounds: Bounds) {
  const values = [bounds.minX, bounds.minY, bounds.maxX, bounds.maxY]
  if (!values.every(Number.isFinite) || bounds.minX > bounds.maxX || bounds.minY > bounds.maxY) {
    throw new FoundationError("spatial-index", "Spatial bounds must be finite and ordered.")
  }
}
