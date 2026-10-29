# Geographic scene workspace

> Build update, 29 October: this document retains the original scene-workspace scope. Root `vite.config.ts` now builds five entrypoints; the shared control panel remains the governed request surface. Optional donor/native renderers are not thereby qualified.

This opt-in GSV entry extends the existing Three.js engine and camera substrate.
The original index/main entry and public homepage pin are unchanged. It does not
create another firm domain, replace NET, change canonical state, admit evidence,
or install any live provider. All bundled contacts and weather are synthetic.

## Build and open

```sh
npm ci
npm run scene:assets   # explicit download of five pinned, attributed GLBs
npm run build:scene   # checks plus separate dist-scene/ output
npm run dev:scene     # separate scene.html entry
```

The regular `npm run build` remains the original GSV entry. The scene asset
installer does not run during that build. The scene build copies only the five
verified models and attribution into its own output; no bulk upstream data is
copied. No API key is needed for the synthetic scene. No operational site has
been deployed by this change.

## Delivered behavior

- Select projected aircraft, vessels, fires, quakes, satellites, datacenters,
  dams and camera/ALPR infrastructure. The 250 km roster is a spherical-distance
  query over **loaded, unexpired records**, not everything that exists nearby.
  It filters and ranks by kind, distance, name and altitude. Next-aircraft
  preserves cockpit mode. Metadata includes source, evidence, time and units.
- Cockpit and follow cameras use local tangent directions and a display-surface
  clearance floor. An explicit `TerrainBinding` can supply a rendered mesh and
  matching ellipsoidal height sampler. **Default terrain is the existing smooth
  spherical globe, not real DEM or photogrammetric terrain.** No navigation,
  flight-dynamics, altitude-datum conversion or terrain accuracy is claimed.
- Render interpolation is bounded to adjacent samples at most 120 seconds apart.
  Long gaps hold the last sample; expired records are unavailable. Observed
  trails do not manufacture future samples; satellite rings show supplied
  ephemeris, which must not be confused with an observed ground track.
- Five per-class GLBs load at close range: 787-9, ATR 72, Citation, Bell 206 and
  MQ-9. Model choice comes from a supplied class, not image recognition. Models
  retain their native metre scale and local -X nose orientation; selected
  cockpit models are hidden so the camera is not inside an opaque fuselage.
- Seven GLSL RGB styles: Normal, CRT, NVG, Ironbow, Noir, Snow, Blueprint.
  **These are appearance effects, not thermal/NVG sensor data.** Screen-space
  boxes label known projected contacts; no computer-vision detection is run.
- HUD, north-up/top-down/35-degree tracking views, keyboard shortcuts, reset and
  global-context restore. Input focus owns keystrokes while typing.
- World marks, routes and validated simple polygons, explicitly user-authored
  drafts. Export proper GeoJSON geometry, including closed polygon rings.
  Lines and small fills are subdivided above the spherical display surface.
  Wide fills exceeding the vertex budget remain outline-only; GeoJSON keeps
  every authored vertex. Drafts are not clamped to provider terrain.
  Scene drafts never become evidence or operations.
- Bounded voice/typed command grammar with preview/apply. Example sequence:
  `boundary Research plot`, `vertex 43.65, -79.40`, further vertices, then
  `finish drawing`. Browser speech is optional and opt-in; it may use the
  browser vendor's remote speech service. Typed entry remains available.
  **No OpenAI voice service or API-key storage is implemented.**
- Director anchors, camera tour playback, browser canvas video capture where
  MediaRecorder is supported, and bounded preview-before-apply scene bundles.
  Bundles contain view state, local annotations and projection references, not
  executable provider configurations, credentials or automatic data downloads.
- Share hashes retain camera, style, layers, viewed time and target reference.
  A target must resolve in the already loaded projection. Released-data share
  export is refused pending a deliberate publication policy; synthetic links
  work. Import is not an authority escalation or an acquisition path.
- A time-indexed weather projection draws supplied wind vectors, cloud/radar
  glyphs and lightning markers. Issued and valid times remain separate. The
  demo is synthetic; **no GFS/ECMWF, radar, satellite-cloud, lightning or cyclone
  feed is connected and no volumetric atmospheric reconstruction is performed.**
- Satellite rise/peak/set interpolation over supplied ephemeris for the map
  camera's ground subpoint. Gaps break passes; horizon times are approximate
  with sample-gap metadata. Optical visibility remains unknown. **No TLE/SGP4
  propagation, solar visibility computation or future acquisition is provided.**
- Local coordinate/landmark search and loaded-contact search. The bundled
  landmarks are coarse display centres, not survey positions. Unlisted names
  remain unsupported; Google/Photon/Nominatim fallback is not wired.

## Camera and ALPR boundaries

`bindCameraMedia` accepts an explicitly supplied, already authorized video
element. It never fetches a URL from a file or share link. Nearest-camera handoff
requires a bound media element; a mapped camera location alone is not live
video. Video appears on a scene plane, **not as calibrated projective texture
on a photogrammetric city**. The FOV envelope uses supplied heading, aperture,
range and calibration reference; it is not a terrain-occluded viewshed solver.

ALPR records are infrastructure locations only. There are no plate strings,
vehicle sightings, identity joins, camera-hopping person tracks or image
recognition. No OpenStreetMap collection adapter was added.

## Evidence and execution separation

The contact projection is a bounded viewer payload, not a second evidence
store. `ProjectionBinding` is supplied separately by operator setup. This code
checks declared source/identity/time/mode bindings, but does not authenticate
release receipts, discover omitted lineage or prove that an upstream source
classification is truthful. The default entry binds only synthetic fixtures.
Operational adapters must use GSC/ESM eligibility and admission before supplying
read-only projections. NET still owns operation selection and retained runs.

Terrain and video bindings are renderer integration hooks, not exposed as
untrusted file or URL commands. Ordinary viewing and annotations do not invoke
scientific execution, freight writes, source acquisition or evidence release.

## Reference and asset attribution

Interaction reference: `bilawalsidhu/gods-eye-view` at commit
`e7707d9a0f34d9fbffc300023c319f95caa5be30`. Its source is MIT; its bundled data and
models have separate terms. No reference implementation source or datasets
were copied in this slice. The five GLBs are CC BY 4.0 as listed in the upstream
`public/models/README.md`. Exact creators, original source links, Git blob
hashes, byte sizes, license and modification notices are retained in
`scene-models.json` and displayed in the hangar. Bytes remain unchanged after
upstream optimization; GSV applies runtime placement/scale/orientation only.
No creator or aircraft manufacturer endorsement is implied.

## Qualification

`tests/scene-workspace.test.mjs` exercises projection/source boundaries,
interpolation, stale data, dateline distance, bounded weather/pass inspection,
polygon topology, GeoJSON export, share and scene validation, finite command
grammar, and separation of the default build. The browser qualification script
checks the real built page and all five GLBs, tracking/cockpit/styles, scene
roundtrips, restore, mobile bounds, errors and unexpected network requests.

A passing synthetic test is not qualification of live telemetry, real terrain,
licensed external providers, microphone transcription accuracy or operational
remote-sensing measurements. CI results are tied to their exact commit; source,
built scene and browser reports/screenshots are retained as separate artifacts.
