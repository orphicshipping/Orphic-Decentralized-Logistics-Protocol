# Responsive read-only exhibit

The Notation Systems homepage's production browser acceptance found that the
original status bar placed its `SYNTHETIC / DEMO DATA` chip outside a 390px
viewport. The command row and timeline also overflowed. Desktop acceptance
passed, including the four advertised commands and immutable snapshot check.

`src/ui/responsive.css` is an additive layout stylesheet loaded after the
existing theme and inspector CSS. It wraps the status metrics and prioritizes
the original chip, gives the search input a full row, wraps the preset tabs,
constrains panels, and separates the timeline from the status bar. The chip's
wording, warning colors, typography and provenance binding are unchanged.
Every existing control remains present; layer contents continue to scroll.

No provider, schema, state, command, renderer, package identity, or Node
requirement changes. No GSC integration or other backend is introduced.

The two source-level regression tests run in the existing `npm run check`.
Actual geometry, keyboard commands, immutable state and local-only requests
are checked against the production client by the homepage's browser suite.
CSS tests alone are not evidence that a layout is usable on a device.
