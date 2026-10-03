# Recheckable industrial source review

The existing industrial.html entry now presents measurement freshness and delivery
verification separately, with an explicit **Recheck retained capture** control.
The original default globe, synthetic scene, source adapters, admission/release
rules and terrain representation are unchanged. No provider is acquired here.

## Loaded capture versus current access

Initial loading still uses the fixed local index and its digest-named artifact.
The original loadLocalReview API delegates to the shared transport and keeps its
return shape. Index, byte-size, SHA256, schema, datum, redirect and loopback gates
remain enforced; requests carry only same-origin credentials. The new transfer
result also retains bounded delivery headers from that same response.

A recheck makes one GET for the already selected digest. It never fetches the
current index, selects a newer capture, grants access or invokes a refresh worker.
On success it preserves the camera, selected observation and wireframe state.
The local server can retain inspection/access audits as before; viewing does not
write source evidence, acquisition history or canonical state.

The displayed data is hidden while a recheck is pending. Failure hides the mesh,
marker, graph and evidence details, disables data interaction, and exposes a fixed
unavailable code. Previously loaded data is not silently labelled current. A
later recovery needs an explicit user recheck. Duplicate requests coalesce;
requests time out after 15 seconds; disposal aborts work and rejects late updates.
This is display suppression, not secure memory erasure or recall of copies a
reader already saved. Revocation is observed on the next explicit request, not
by a continuous subscription. A loaded page is not a continuing access lease.

## Two different assessments

The server may report RETAINED_BYTES_AND_DIRECT_BINDINGS with its retained
inspection reference and numeric observation age, or ARTIFACT_ONLY. An ordinary
static package without those headers is labelled NOT_REPORTED for server
verification, even though the client verifies its artifact hash. Unknown,
malformed, incomplete or contradictory headers refuse loading. A recheck cannot
silently downgrade a previously reported verification level. The artifact
response must not downgrade the initial index's reported level either.

These are assertions from a trusted local server. The client does not fetch or
independently verify the underlying retained inspection report, authenticate a
remote provider, decode TIFF, certify source rights, or grant admission/release.
The response-received timestamp uses the browser clock; it is not labelled as
the server's assessment instant, which the current header contract does not send.

The main age display now uses the latest numeric observation, not the latest
returned row. Trailing null rows do not renew numeric freshness; zero is numeric.
The details retain both timestamps, missing-value counts and retrieval age.
All-null and empty data report NO_NUMERIC_OBSERVATIONS and unknown numeric age.
Browser clock errors are explicit. The 18-minute inclusive threshold is the
existing display policy, not a provider SLA or measurement-accuracy assessment.
Quality flags and uncertainty qualifications remain visible with the sample.
Source publication and terrain survey time remain unknown.

The original row-based freshness helper remains exported for compatibility;
this UI explicitly uses the new measurementFreshness function. Local age text
updates without network requests. No recurring collector or polling is installed.

## Validation

Node tests execute the shared loader, delivery-header validator and request
lifecycle against bounded fixtures. They preserve the earlier suite and add
null/zero/time boundaries, scope/header disagreement, exact-digest pinning,
no anonymous fallback, coalescing, timeout and post-disposal behavior.

Real-data Chromium qualification is performed against the private ESM server
using its retained-result inspector, rather than a public imitation of admission.
Tests exercise an unchanged capture, scratch-source corruption, explicit retry,
credential revocation and mobile display. Qualification results are recorded per
commit/run; a local browser blocked by host policy is not counted as a pass.

Source references for browser transport primitives: the MDN AbortController and
Request.credentials documentation. No dependency upgrade or external speech,
map, weather, camera or aircraft feed is introduced by this change.
