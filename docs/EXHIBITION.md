# Exhibition presentation

`?presentation=exhibit` is an opt-in presentation of the same GSV client.
Without it, the existing inspection interface and arrival behavior are retained.
Unknown or repeated presentation parameters default to inspection.

The exhibition starts with geographic land/ocean context only: thematic layers,
synthetic night lights and decorative stars are not shown. The original sphere,
projection, shader, provider, immutable WorldStore and snapshot remain in use.
The camera starts farther out, without automatic rotation. Drag and wheel still
operate the globe. Press `/` inside the frame to reveal the existing view-command
bar; Escape returns to the uncluttered view. No homepage command bridge exists.

The original `SYNTHETIC / DEMO DATA` chip remains visible. Only its containing
status bar is positioned centrally; the chip's wording, warning colors and
typography are unchanged. Renderer metrics are not displayed in exhibition mode.
No data is removed from the snapshot and no live data is added.

The homepage uses a square iframe so the renderer's viewport aspect is 1:1.
This is an undistorted spherical geographic exhibit, **not** a literal physical
1:1 Earth, survey-grade ellipsoid, satellite photograph or live digital twin.
The existing generalized cartography and schematic painted textures remain.

Source regressions accompany real-production browser tests in the independent
homepage build. Normal inspection and exhibition are tested separately.
