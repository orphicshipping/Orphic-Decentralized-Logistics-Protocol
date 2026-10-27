import { FoundationError } from "../foundation/canonical"

/**
 * GeoJSON / WGS 84 interchange adapter.
 * Axis order is longitude then latitude. That is CRS84, not the EPSG:4326 axis order.
 */

export const LON_LAT_ADAPTER = {
  id: "adapter.lon-lat.v1",
  convention: "longitude-then-latitude",
  namedSystem: "OGC:CRS84",
  datum: "WGS 84",
  epsgAxisOrderClaimed: false,
  dimensions: 2,
  longitudeDomain: [-180, 180],
  latitudeDomain: [-90, 90],
} as const

export function acceptLonLat(input: {
  longitude: number
  latitude: number
  uncertainty: string
}): {
  coordinates: [number, number]
  role: "lon-lat-adapter"
  referenceSystem: "OGC:CRS84"
  datum: "WGS 84"
  realization: null
  epoch: null
  axisOrder: "lon,lat"
  unit: "degree"
  geodetic: true
  convention: "longitude-then-latitude"
  heightType: "unknown"
  uncertainty: string
} {
  if (!Number.isFinite(input.longitude) || !Number.isFinite(input.latitude)) {
    throw new FoundationError("geometry", "Longitude and latitude must be finite numbers.")
  }
  if (input.longitude < -180 || input.longitude > 180 || input.latitude < -90 || input.latitude > 90) {
    throw new FoundationError("geometry", "The longitude/latitude adapter rejects values outside its domain.")
  }
  if (!input.uncertainty) {
    throw new FoundationError("geometry", "The longitude/latitude adapter requires an uncertainty statement.")
  }
  return {
    coordinates: [input.longitude, input.latitude],
    role: "lon-lat-adapter",
    referenceSystem: "OGC:CRS84",
    datum: "WGS 84",
    realization: null,
    epoch: null,
    axisOrder: "lon,lat",
    unit: "degree",
    geodetic: true,
    convention: "longitude-then-latitude",
    heightType: "unknown",
    uncertainty: `${input.uncertainty} WGS 84 interchange, longitude then latitude. This is not the EPSG:4326 axis order and not a NAD83(CSRS) position.`,
  }
}

export function schematicPoint(input: {
  coordinates: readonly number[]
  axisOrder: "lon,lat" | "lat,lon"
  uncertainty: string
}): {
  coordinates: [number, number]
  role: "schematic"
  referenceSystem: null
  datum: null
  realization: null
  epoch: null
  axisOrder: "lon,lat" | "lat,lon"
  unit: "degree"
  geodetic: false
  convention: "schematic-display"
  heightType: "unknown"
  uncertainty: string
} {
  if (input.coordinates.length !== 2) {
    throw new FoundationError("geometry", "A schematic point has two coordinates. Other dimensions are unsupported.")
  }
  const [first, second] = input.coordinates
  if (typeof first !== "number" || typeof second !== "number" || !Number.isFinite(first) || !Number.isFinite(second)) {
    throw new FoundationError("coordinate-missing", "A schematic point needs two finite coordinates. Missing values are not zero.")
  }
  return {
    coordinates: [first, second],
    role: "schematic",
    referenceSystem: null,
    datum: null,
    realization: null,
    epoch: null,
    axisOrder: input.axisOrder,
    unit: "degree",
    geodetic: false,
    convention: "schematic-display",
    heightType: "unknown",
    uncertainty: `${input.uncertainty} Schematic display point. Not a geodetic position and not a WGS 84 coordinate.`,
  }
}

function pair(value: readonly number[], label: string): [number, number] {
  if (value.length !== 2) {
    throw new FoundationError("geometry", `${label} has two coordinates.`)
  }
  const [first, second] = value
  if (typeof first !== "number" || typeof second !== "number" || !Number.isFinite(first) || !Number.isFinite(second)) {
    throw new FoundationError("coordinate-missing", `${label} needs two finite coordinates. Missing values are not zero.`)
  }
  return [first, second]
}

export function acceptLonLatLine(input: {
  coordinates: readonly (readonly number[])[]
  uncertainty: string
}): {
  coordinates: [number, number][]
  role: "lon-lat-adapter"
  referenceSystem: "OGC:CRS84"
  datum: "WGS 84"
  realization: null
  epoch: null
  axisOrder: "lon,lat"
  unit: "degree"
  geodetic: true
  convention: "longitude-then-latitude"
  heightType: "unknown"
  uncertainty: string
} {
  if (input.coordinates.length < 2) {
    throw new FoundationError("geometry", "A longitude/latitude line needs at least two positions.")
  }
  const coordinates = input.coordinates.map((value, index) => {
    const [longitude, latitude] = pair(value, `Position ${index + 1}`)
    acceptLonLat({ longitude, latitude, uncertainty: input.uncertainty })
    return [longitude, latitude] as [number, number]
  })
  return {
    coordinates,
    role: "lon-lat-adapter",
    referenceSystem: "OGC:CRS84",
    datum: "WGS 84",
    realization: null,
    epoch: null,
    axisOrder: "lon,lat",
    unit: "degree",
    geodetic: true,
    convention: "longitude-then-latitude",
    heightType: "unknown",
    uncertainty: `${input.uncertainty} WGS 84 interchange line, longitude then latitude. Not a Cesium geometry and not a NAD83(CSRS) path.`,
  }
}

export function schematicLine(input: {
  coordinates: readonly (readonly number[])[]
  axisOrder: "lon,lat" | "lat,lon"
  uncertainty: string
}): {
  coordinates: [number, number][]
  role: "schematic"
  referenceSystem: null
  datum: null
  realization: null
  epoch: null
  axisOrder: "lon,lat" | "lat,lon"
  unit: "degree"
  geodetic: false
  convention: "schematic-display"
  heightType: "unknown"
  uncertainty: string
} {
  if (input.coordinates.length < 2) {
    throw new FoundationError("geometry", "A schematic line needs at least two positions.")
  }
  return {
    coordinates: input.coordinates.map((value, index) => pair(value, `Position ${index + 1}`)),
    role: "schematic",
    referenceSystem: null,
    datum: null,
    realization: null,
    epoch: null,
    axisOrder: input.axisOrder,
    unit: "degree",
    geodetic: false,
    convention: "schematic-display",
    heightType: "unknown",
    uncertainty: `${input.uncertainty} Schematic display line. Not a geodetic path and not a Cesium geometry.`,
  }
}
