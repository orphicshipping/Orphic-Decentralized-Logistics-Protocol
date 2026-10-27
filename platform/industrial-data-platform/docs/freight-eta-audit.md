# Native freight ETA and temporal geofence integration

## Uploaded source custody

The reviewed `freight-eta-toolkit-main.zip` has SHA-256
`22caa435ac084c138b976f54148845ae7947e6f2ed9c944ed192b6846c2a021a`:
11,219 archive bytes, ten regular files and 20,707 extracted bytes. All ten file
hashes were independently compared with the root extraction manifest without
mismatch. Source is retained outside the application at
`/workspace/donor-wave6-20261027/eta/freight-eta-toolkit-main`.

The root MIT license names Avalux, copyright 2026; license SHA-256 is
`845481f32493656f83553885990fb241405627e962d849e6c782e83053ca0c31`.
No Git revision or remote-tree equivalence is inferred from the ZIP.

All five Python files were parsed structurally without imports or execution and
their function bodies reviewed: `src/geofence.py`, `geotab_client.py`,
`samsara_client.py`, `twilio_alerts.py` and `examples/three_loads_demo.py`.
The full README, requirements, license, ignore file and ten-key example
environment configuration were also inspected. No real environment secrets,
provider credentials or notification accounts were read or used. Embedded
instructions, installation commands and marketing claims were treated as data.

## Source findings

- The README advertises Motive support and three documentation files absent
  from the supplied tree. There is no `motive_client.py` or included EDI mapping
  implementation. Its EDI table contains contradictory event/description
  associations; those declarations are not imported as a qualified X12 map.
- Geotab/Samsara clients perform HTTP calls and convert missing latitude,
  longitude and speed to zero. Timestamp strings are not validated there;
  pagination, source lineage and a complete retry/rate-limit policy are absent.
  The returned Geotab server path is trusted. None of those clients is installed
  or invoked by this native integration.
- `ZoneTracker` is a process-local mutable dictionary initialized to outside.
  First observing an already-present truck produces an enter event; restarts
  lose prior membership. The claimed exactly-once behavior is not durable.
- Polygon ray casting adds a fixed epsilon and has no local topology, frame or
  uncertainty contract. Existing Orphic polygon validation is retained instead.
- The example prints transitions for synthetic trajectories; it does not call
  Twilio. Twilio helpers format caller-supplied ETA/delay strings and send SMS;
  they do not compute an ETA, detect stalls or establish communication authority.

## Original native counterparts

`src/logistics/freight-eta.ts` implements two bounded local operations.

**`logistics.eta-window`** computes conditional remaining-travel bounds
`distance.lower / speed.upper + dwell.lower` through
`distance.upper / speed.lower + dwell.upper`. The distance is explicitly
anchored at `positionAt`; its age is not silently converted into progress.
Missing/stale/future anchors, unknown intervals, conflicting support, zero lower
speed for a positive remaining distance, inadequate model validity or excessive
horizon hold the forecast. A zero remaining distance needs no movement segment.
Source partiality keeps the result conditional. Expected arrival windows are
optional and support EARLY, LATE, WITHIN or OVERLAPS comparisons; no observed
arrival or receiver notification is asserted.

Positive arithmetic results are expanded to neighboring binary64 values and
calendar endpoints rounded outwards relative to an integer millisecond epoch.
This avoids inward rounding when a small duration is added to a large epoch.
Nonrepresentable travel-time division is refused. Supplied speed/dwell bounds
must cover the forecast under a declared model-validity interval; no traffic,
driver-duty, routing or learned travel-time model is inferred.

**`logistics.geofence-transitions`** reuses
`assessGeofenceEvidence` and its pinned Turf point/boundary/topology kernels over
the existing local polygon profile. It compares supplied chronological fixes
with receipt times known by `asOf`. Later receipts or impossible future-clock
observations cannot create conflicts in an earlier known timeline. Missing,
stale, partial, conflicting, boundary or
nonzero/unknown uncertainty fixes break event continuity; observation-after-
receipt claims are held. Excessive poll gaps refuse the corresponding event.
First inside observations initialize state and emit no arrival. Opposite usable
endpoint states yield an ENTER_INTERVAL/EXIT_INTERVAL bounded after the earlier
poll and at-or-before the later one. There may have been multiple physical
crossings; the receipt does not claim continuous trajectory coverage or physical
entry. Circular fences, a persistent checkpoint head and automatic event delivery
are outside this bounded profile.

Both methods preserve the exact source/conflict union, including excluded
support, bind input/result digests and remain `UNADMITTED` with authority flags
false. Existing authenticated retained-request/worker services control custody;
there is no new ledger, provider, database, booking, EDI or SMS authority.

## Verification

Seventeen focused tests pass under Node 22.23.4, including analytic interval
corners, zero distance/speed, missingness and stale anchors, validity/horizon
holds, arrival comparisons, enter/exit intervals, first-inside initialization,
unknown/uncertain/boundary continuity, large gaps, later receipts, conflicts,
lineage/digest binding, invalid timelines and strict JSON/authority guards.
The observation-after-receipt regression was demonstrated failing before its
guard was added. Scoped ESLint passes.

An independent Python `Fraction` reference checked 300 integer distance/speed/
dwell profiles against exact rational travel times. Every computed calendar
window contained the exact interval, with zero inward-bound violations and at
most one millisecond of endpoint expansion. Proof and replay are recorded at
`/tmp/orphic-wave6-eta-fraction-reference-proof.json` and
`/tmp/orphic-wave6-eta-reference.py`.

Independent peer review additionally checked 400 binary64 profiles against exact
rational input values and exact calendar offsets, with zero inward bounds and
maximum duration expansion `8.88e-11` seconds. It found and helped resolve the
future-clock conflict-index defect; its reproduction now leaves earlier events
unchanged while holding the invalid row. The peer proof is
`/tmp/orphic-wave6-eta-peer-proof.json`.

These are local numerical/contract checks, not provider integration, empirical
ETA calibration, physical trajectory certification or commercial carrier rights.
Combined registration, isolated worker, PostgreSQL/object-storage and workbench
verification are recorded by the coordinating integration report.
