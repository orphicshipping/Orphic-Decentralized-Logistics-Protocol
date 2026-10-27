/** Source audit metadata only. This registry never loads a provider, registers code or grants authority. */
export type ControlProtocolStatus = "BUILT_IN_EXISTING" | "BUILT_IN_BOUNDED" | "PARTIAL" | "NOT_IMPLEMENTED"
export type ControlProtocolSystem = {
  readonly id: string; readonly title: string; readonly group: string; readonly status: ControlProtocolStatus
  readonly repository: string; readonly sourceRevision: string; readonly sourceFileCount: number
  readonly licenseEvidence: readonly { readonly path: string; readonly label: string; readonly digest: string }[]
  readonly reviewedSourcePaths: readonly string[]; readonly localPaths: readonly string[]; readonly transformationIds: readonly string[]
  readonly implementedScope: string; readonly remainingGaps: readonly string[]
  readonly sourceExecution: "NOT_EXECUTED"; readonly authority: "EXISTING_ORPHIC_BOUNDARIES"
}

/** ControlProtocol and SystemsTerminal resolve to the same audited source identity. */
export const CONTROL_PROTOCOL_SOURCE = Object.freeze({
  repository: "https://github.com/orphicsystems/Notations-Control-Protocol",
  sourceRevision: "861e29fa8f78e3f953991ca7f5f62790a3088df7",
  alias: "https://github.com/atomtrapping/Notations-Systems-Terminal",
  diagramSystems: 28, stackSystems: 29, additionalStackSystem: "ICRH",
} as const)

const systems: ControlProtocolSystem[] = [
  {
    "id": "CIW",
    "title": "Notation Systems Workbench",
    "group": "environment",
    "status": "BUILT_IN_BOUNDED",
    "repository": "https://github.com/atomtrapping/Notations-Systems-Terminal",
    "sourceRevision": "861e29fa8f78e3f953991ca7f5f62790a3088df7",
    "sourceFileCount": 5425,
    "licenseEvidence": [
      {
        "path": "LICENSE",
        "label": "AGPL-3.0",
        "digest": "sha256:8486a10c4393cee1c25392769ddd3b2d6c242d6ec7928e1414efff7dfb2f07ef"
      }
    ],
    "reviewedSourcePaths": [
      "README.md",
      "docs/DIAGRAMS.md",
      "docs/STACK.md",
      "docs/ARCHITECTURE.md",
      "docs/COVARIANCE.md",
      "src/ciw/core/identities.py",
      "src/ciw/core/covariance.py",
      "src/ciw/operations/runner.py",
      "src/ciw/session.py"
    ],
    "localPaths": [
      "src/pilot/instrumentation-investigation.ts",
      "src/pilot/governed-compute.ts",
      "src/scaling/worker.ts",
      "src/scientific/dynamics-reference.ts",
      "src/pilot/instrument-workflows.ts",
      "src/pilot/instrument-replay.ts"
    ],
    "transformationIds": [
      "instrumentation.investigate",
      "simulation.oscillator",
      "instrumentation.calibrated-process",
      "instrumentation.identified-design",
      "instrumentation.replay-check"
    ],
    "implementedScope": "Bounded local investigations, oscillator playback data, named calibrated/identified workflows and explicit fresh-invocation replay through shared retained-request, job and result services. Browser inspection consumes their retained records.",
    "remainingGaps": [
      "No execution of donor Python session, Godot client or arbitrary operation manifest.",
      "No generic equipment gateway or claim that all donor workflows compose.",
      "Bindings are structural, not automatic scientific unit or semantic compatibility checks.",
      "No durable per-step journal or donor save/reopen and failed-occurrence custody: child failures can abort without a retained outer result.",
      "Historical jobs without the new exact submission-custody manifest remain readable but cannot be replayed through the new API without recoverable original bindings."
    ],
    "sourceExecution": "NOT_EXECUTED",
    "authority": "EXISTING_ORPHIC_BOUNDARIES"
  },
  {
    "id": "PPDA",
    "title": "Provenance Preserving Data Acquisition",
    "group": "environment",
    "status": "BUILT_IN_EXISTING",
    "repository": "https://github.com/atomtrapping/Notations-Data-Intake",
    "sourceRevision": "b680efc23cf517ad1003d4d1a16d4d9f7c4cc7d9",
    "sourceFileCount": 538,
    "licenseEvidence": [
      {
        "path": "LICENSE",
        "label": "Apache-2.0",
        "digest": "sha256:44ee6937c3736ac3e355bf1d980d171d74ba49d3cda10bb1b7c1d5d2d7e6c885"
      }
    ],
    "reviewedSourcePaths": [
      "README.md",
      "daf/storage/artifact_store.py",
      "daf/storage/blob_store.py",
      "daf/storage/evidence_store.py",
      "session/intake.py",
      "daf/extractors/noaa_water_level_measurements.py"
    ],
    "localPaths": [
      "src/foundation/foundation.ts",
      "src/pilot/object-store.ts",
      "src/pilot/governed-compute.ts",
      "src/pilot/acquisition-capture.ts",
      "src/app/api/pilot/acquire/route.ts",
      "src/scientific/acquisition-extractors.ts",
      "src/pilot/acquisition-plans.ts",
      "src/scientific/acquisition-science.ts",
      "src/scientific/acquisition-bridge.ts"
    ],
    "transformationIds": [
      "acquisition.extract-usgs",
      "acquisition.extract-noaa",
      "acquisition.plan-assess",
      "acquisition.checkpoint-transition",
      "science.align-observations",
      "science.replicate-covariance",
      "acquisition.intent-match",
      "acquisition.instrument-batch"
    ],
    "implementedScope": "Existing immutable intake plus authenticated local NOAA/USGS payload capture, extraction, due-plan/checkpoint-candidate assessment, exact intent matching, aligned observation tables, paired replicate scatter and explicit instrument-batch projection.",
    "remainingGaps": [
      "No generic live acquisition bus, automatic provider fetching or installed upstream SCOUT/evidence submodule.",
      "Plans and checkpoint transitions produce unadmitted immutable candidates; no autonomous scheduler or atomic global checkpoint head is installed.",
      "Source rights, calibration applicability and physical validity are not established by payload capture or exchange conformance."
    ],
    "sourceExecution": "NOT_EXECUTED",
    "authority": "EXISTING_ORPHIC_BOUNDARIES"
  },
  {
    "id": "SCR",
    "title": "Scientific Computation Runtime",
    "group": "environment",
    "status": "PARTIAL",
    "repository": "https://github.com/atomtrapping/Notations-Compute-Runtime",
    "sourceRevision": "b40abcc2160de5c91d98dd6eeb2ffd0615426fa1",
    "sourceFileCount": 511,
    "licenseEvidence": [
      {
        "path": "LICENSE",
        "label": "Apache-2.0",
        "digest": "sha256:44ee6937c3736ac3e355bf1d980d171d74ba49d3cda10bb1b7c1d5d2d7e6c885"
      }
    ],
    "reviewedSourcePaths": [
      "README.md",
      "crates/execution-core/src/lib.rs",
      "crates/execution-verification/src/lib.rs",
      "crates/execution-commitment/src/lib.rs",
      "crates/execution-kernel/src/lib.rs"
    ],
    "localPaths": [
      "src/scaling/worker.ts",
      "src/pilot/kernel-executor.ts",
      "src/pilot/governed-compute.ts",
      "src/pilot/instrumentation-investigation.ts"
    ],
    "transformationIds": [
      "instrumentation.investigate"
    ],
    "implementedScope": "Existing supervised immutable-worker execution, fixed local method catalog, retained request/result and bounded local composition.",
    "remainingGaps": [
      "Donor Rust execution dispatcher, integer heat engine, SP1/RISC Zero/Nexus proof verification are not implemented here.",
      "Deterministic recomputation is not a proof backend or physical model qualification."
    ],
    "sourceExecution": "NOT_EXECUTED",
    "authority": "EXISTING_ORPHIC_BOUNDARIES"
  },
  {
    "id": "ESM",
    "title": "Evidence and State Management",
    "group": "environment",
    "status": "BUILT_IN_EXISTING",
    "repository": "https://github.com/atomtrapping/Notations-State-Ledger",
    "sourceRevision": "4fef5f488694d0dd526b2a2166f5e5c90f1dd7ec",
    "sourceFileCount": 1083,
    "licenseEvidence": [],
    "reviewedSourcePaths": [
      "README.md",
      "src/governance/ledger.ts",
      "src/governance/principals.ts",
      "src/governance/terminalStore.ts",
      "src/state-kernel/runtime.ts",
      "src/state-kernel/store.ts",
      "docs/TERMINAL_PLANE.md"
    ],
    "localPaths": [
      "src/foundation/foundation.ts",
      "src/scaling/postgres.ts",
      "src/pilot/approval.ts",
      "src/pilot/governed-compute.ts",
      "src/scientific/correction-impact.ts"
    ],
    "transformationIds": [
      "evidence.correction-impact"
    ],
    "implementedScope": "Existing governed observation, review, history and release boundary with bounded conditional correction-impact projections over explicitly supplied reliance edges; no history or delivery is rewritten by projection.",
    "remainingGaps": [
      "No second donor ledger is mounted; later donor demonstration/treasury/state-kernel paths are not wholesale imported.",
      "Donor tree has no root license; this inventory conveys no copying or commercial rights."
    ],
    "sourceExecution": "NOT_EXECUTED",
    "authority": "EXISTING_ORPHIC_BOUNDARIES"
  },
  {
    "id": "GSV",
    "title": "Geospatial State Visualization",
    "group": "environment",
    "status": "BUILT_IN_EXISTING",
    "repository": "https://github.com/atomtrapping/Notations-Real-Time-Globe",
    "sourceRevision": "912cdd88fb92b4cd8eb702afc4cebb734b817211",
    "sourceFileCount": 659,
    "licenseEvidence": [
      {
        "path": "LICENSE",
        "label": "GPL-3.0",
        "digest": "sha256:3972dc9744f6499f0f9b2dbf76696f2ae7ad8af9b23dde66d6af86c9dfb36986"
      }
    ],
    "reviewedSourcePaths": [
      "README.md",
      "src/data/provider.ts",
      "platform/industrial-data-platform/src/twin/world-snapshot.ts",
      "platform/industrial-data-platform/src/foundation/foundation.ts"
    ],
    "localPaths": [
      "src/twin/world-snapshot.ts",
      "src/twin/projection.ts",
      "src/twin/governed-overlay.ts"
    ],
    "transformationIds": [],
    "implementedScope": "Existing read-only geographic/temporal twin projection over the retained backend records and conservative overlays.",
    "remainingGaps": [
      "Rendering creates no admission or physical control authority.",
      "Donor-local UI features are not an assertion of established cross-provider publication."
    ],
    "sourceExecution": "NOT_EXECUTED",
    "authority": "EXISTING_ORPHIC_BOUNDARIES"
  },
  {
    "id": "RCI",
    "title": "Retrofitted Computational Instrumentation",
    "group": "measurement",
    "status": "BUILT_IN_BOUNDED",
    "repository": "https://github.com/atomtrapping/Notations-Metrology-Adapter",
    "sourceRevision": "7dab919776acdd2ceb54bf490469d3f6617d7a02",
    "sourceFileCount": 40,
    "licenseEvidence": [
      {
        "path": "LICENSE",
        "label": "MIT",
        "digest": "sha256:cebe058b14391005f86f2ad1083315e4da1e90626a2e26d827bfce7b62637400"
      }
    ],
    "reviewedSourcePaths": [
      "README.md",
      "src/instrument_chain/calibration.py",
      "src/instrument_chain/uncertainty_budget.py",
      "src/instrument_chain/ciw_adapter_v2.py"
    ],
    "localPaths": [
      "src/scientific/measurement-instrumentation.ts",
      "src/pilot/instrument-workflows.ts"
    ],
    "transformationIds": [
      "measurement.calibration-affine",
      "instrumentation.calibrated-process"
    ],
    "implementedScope": "Declared affine measurement profile applicability with correlated first-order uncertainty and retained raw value.",
    "remainingGaps": [
      "No physical sensor adapter, calibration fitting or certified traceability.",
      "Donor component-level uncertainty budget/cross-assembly composition is not equivalent to the local declared joint covariance."
    ],
    "sourceExecution": "NOT_EXECUTED",
    "authority": "EXISTING_ORPHIC_BOUNDARIES"
  },
  {
    "id": "STFE",
    "title": "Streaming Telemetry Feature Extraction",
    "group": "measurement",
    "status": "BUILT_IN_BOUNDED",
    "repository": "https://github.com/atomtrapping/Notations-Signal-Processing-RunTime",
    "sourceRevision": "c733be17c07112f7ce5633a15868d3664e22edf7",
    "sourceFileCount": 13,
    "licenseEvidence": [
      {
        "path": "LICENSE",
        "label": "MPL-2.0",
        "digest": "sha256:66a3107d5ad6a058aab753eaac2047ccb2ed0e39465dd0fe5844da3e300d5172"
      }
    ],
    "reviewedSourcePaths": [
      "README.md",
      "docs/CONTRACT.md",
      "stfe/window.py"
    ],
    "localPaths": [
      "src/scientific/measurement-instrumentation.ts"
    ],
    "transformationIds": [
      "measurement.streaming-linear"
    ],
    "implementedScope": "Bounded regular-grid causal scalar windows and supplied linear features with full temporal covariance; missing samples remain missing.",
    "remainingGaps": [
      "No FFT pipeline, live bus, irregular-grid interpolation or streaming device driver."
    ],
    "sourceExecution": "NOT_EXECUTED",
    "authority": "EXISTING_ORPHIC_BOUNDARIES"
  },
  {
    "id": "GSIE",
    "title": "Geometric State Inference Engine",
    "group": "estimation",
    "status": "BUILT_IN_BOUNDED",
    "repository": "https://github.com/atomtrapping/Notations-State-Inference-Engine",
    "sourceRevision": "fd8363ca912b386f1d2fb819349a156776dff8a1",
    "sourceFileCount": 24,
    "licenseEvidence": [
      {
        "path": "LICENSE",
        "label": "MPL-2.0",
        "digest": "sha256:1f256ecad192880510e84ad60474eab7589218784b9a50bc7ceee34c2b91f1d5"
      }
    ],
    "reviewedSourcePaths": [
      "README.md",
      "src/geometric_state_inference/estimator.py",
      "src/geometric_state_inference/contracts.py"
    ],
    "localPaths": [
      "src/scientific/estimation-instrumentation.ts",
      "src/pilot/instrument-workflows.ts"
    ],
    "transformationIds": [
      "estimation.linear-gaussian",
      "instrumentation.calibrated-process",
      "instrumentation.identified-design"
    ],
    "implementedScope": "Finite Euclidean linear Gaussian prediction and Joseph covariance update under explicitly independent declared noise.",
    "remainingGaps": [
      "No SO(2)/manifold inference or generic nonlinear fusion.",
      "Fixed model/parameter covariance and physical validity remain unavailable."
    ],
    "sourceExecution": "NOT_EXECUTED",
    "authority": "EXISTING_ORPHIC_BOUNDARIES"
  },
  {
    "id": "SET",
    "title": "State Estimation Evaluation Testbed",
    "group": "estimation",
    "status": "BUILT_IN_BOUNDED",
    "repository": "https://github.com/atomtrapping/Notations-Estimator-Bench",
    "sourceRevision": "a50f5eabd808f9672dd411cca4f3d7f1218d63d9",
    "sourceFileCount": 18,
    "licenseEvidence": [
      {
        "path": "LICENSE",
        "label": "Apache-2.0",
        "digest": "sha256:c71d239df91726fc519c6eb72d318ec65820627232b2f796219e87dcf35d0ab4"
      }
    ],
    "reviewedSourcePaths": [
      "README.md",
      "state_estimation_testbed/evaluation.py",
      "state_estimation_testbed/replay.py"
    ],
    "localPaths": [
      "src/scientific/estimation-instrumentation.ts",
      "src/scientific/instrument-exchange.ts"
    ],
    "transformationIds": [
      "estimation.residual-replay",
      "exchange.inspect-artifact",
      "exchange.map-measurement"
    ],
    "implementedScope": "Scoped retained residual arithmetic plus read-only inspection of three supported notation.instrument.* core profiles and explicitly ordered measurement/covariance mapping; producer identity conventions are not inferred.",
    "remainingGaps": [
      "No universal donor exchange validator, independent algorithm verification or source admission."
    ],
    "sourceExecution": "NOT_EXECUTED",
    "authority": "EXISTING_ORPHIC_BOUNDARIES"
  },
  {
    "id": "CBSR",
    "title": "Constraint Based State Reconciliation",
    "group": "estimation",
    "status": "BUILT_IN_BOUNDED",
    "repository": "https://github.com/atomtrapping/Notations-State-Recompiler",
    "sourceRevision": "ce7d41b27e8bea6b8b4a7519184f880e2f0052a3",
    "sourceFileCount": 16,
    "licenseEvidence": [
      {
        "path": "LICENSE",
        "label": "AGPL-3.0",
        "digest": "sha256:8486a10c4393cee1c25392769ddd3b2d6c242d6ec7928e1414efff7dfb2f07ef"
      }
    ],
    "reviewedSourcePaths": [
      "README.md",
      "src/cbsr/affine.py"
    ],
    "localPaths": [
      "src/scientific/affine-reconciliation.ts",
      "src/scientific/rational-reconciliation.ts"
    ],
    "transformationIds": [
      "reconciliation.affine-exact",
      "reconciliation.rational-constraints"
    ],
    "implementedScope": "Existing binary64 covariance-weighted declared affine-law conditioning plus a separate bounded exact-rational-string feasibility/nullspace kernel.",
    "remainingGaps": [
      "The rational-string method does not perform covariance reconciliation or select a nearest estimate.",
      "The binary64 method does not acquire the donor exact-rational binary64 oracle or its encoded covariance closure guarantees."
    ],
    "sourceExecution": "NOT_EXECUTED",
    "authority": "EXISTING_ORPHIC_BOUNDARIES"
  },
  {
    "id": "FSRT",
    "title": "Fluid State Reconstruction Testbed",
    "group": "measurement",
    "status": "BUILT_IN_BOUNDED",
    "repository": "https://github.com/atomtrapping/Notations-FlowState",
    "sourceRevision": "719cb9339546f5371c9747a4dae709c6361ed964",
    "sourceFileCount": 276,
    "licenseEvidence": [
      {
        "path": "LICENSE",
        "label": "MIT",
        "digest": "sha256:d0271307f7e035693433a0bc2c14ea388b838637837d72badd4a576db01ef995"
      }
    ],
    "reviewedSourcePaths": [
      "README.md",
      "src/set_lcm/bridge/ciw.py",
      "src/set_lcm/bridge/ciw_covariance.py"
    ],
    "localPaths": [
      "src/scientific/measurement-instrumentation.ts"
    ],
    "transformationIds": [
      "measurement.reservoir-linear"
    ],
    "implementedScope": "Two-reservoir snapshot conditioning with supplied correlated prior/measurement joint covariance.",
    "remainingGaps": [
      "No temporal fluid filter, CFD solver, nonlinear tank geometry, hardware or actuation."
    ],
    "sourceExecution": "NOT_EXECUTED",
    "authority": "EXISTING_ORPHIC_BOUNDARIES"
  },
  {
    "id": "TBRR",
    "title": "Time Base Reconciliation Runtime",
    "group": "numerical-foundation",
    "status": "BUILT_IN_BOUNDED",
    "repository": "https://github.com/atomtrapping/Notations-ClockSync",
    "sourceRevision": "e0c69d3b4b756ad1597e1cd7921caa05066e4871",
    "sourceFileCount": 43,
    "licenseEvidence": [
      {
        "path": "LICENSE",
        "label": "MPL-2.0",
        "digest": "sha256:393eaf2b92b3d49bea139e39b6fd205b6e99c499999986aec5554586a830dfdd"
      }
    ],
    "reviewedSourcePaths": [
      "README.md",
      "docs/NUMERICS.md",
      "src/tbrt/clock.py"
    ],
    "localPaths": [
      "src/scientific/measurement-instrumentation.ts"
    ],
    "transformationIds": [
      "measurement.clock-affine"
    ],
    "implementedScope": "Origin-relative supplied affine clock mapping with validity and first-order full joint time/skew/offset covariance.",
    "remainingGaps": [
      "No synchronization discovery, oscillator model, trusted UTC conversion or hardware time validation."
    ],
    "sourceExecution": "NOT_EXECUTED",
    "authority": "EXISTING_ORPHIC_BOUNDARIES"
  },
  {
    "id": "OIT",
    "title": "Observability Identifiability Testbed",
    "group": "numerical-foundation",
    "status": "BUILT_IN_BOUNDED",
    "repository": "https://github.com/atomtrapping/Notations-Observability-Testbed",
    "sourceRevision": "83a89b595203987659adf1b1457bc97444e9f3ae",
    "sourceFileCount": 18,
    "licenseEvidence": [
      {
        "path": "LICENSE",
        "label": "MPL-2.0",
        "digest": "sha256:393eaf2b92b3d49bea139e39b6fd205b6e99c499999986aec5554586a830dfdd"
      }
    ],
    "reviewedSourcePaths": [
      "README.md",
      "docs/NUMERICS.md",
      "src/oit/diagnostics.py"
    ],
    "localPaths": [
      "src/scientific/estimation-instrumentation.ts",
      "src/pilot/instrument-workflows.ts"
    ],
    "transformationIds": [
      "estimation.observability",
      "instrumentation.identified-design"
    ],
    "implementedScope": "Scaled finite-horizon LTI rank/nullspace diagnostics at an explicit numerical threshold.",
    "remainingGaps": [
      "No global/nonlinear identifiability, noise-weighted physical observability or universal update authorization."
    ],
    "sourceExecution": "NOT_EXECUTED",
    "authority": "EXISTING_ORPHIC_BOUNDARIES"
  },
  {
    "id": "MCU",
    "title": "Metrological Calibration Uncertainty Runtime",
    "group": "numerical-foundation",
    "status": "BUILT_IN_BOUNDED",
    "repository": "https://github.com/atomtrapping/Notations-Calibration-Runtime",
    "sourceRevision": "8e2d8364a930eec8236a3e1699d1b9a9e8cb868e",
    "sourceFileCount": 24,
    "licenseEvidence": [
      {
        "path": "LICENSE",
        "label": "MPL-2.0",
        "digest": "sha256:393eaf2b92b3d49bea139e39b6fd205b6e99c499999986aec5554586a830dfdd"
      }
    ],
    "reviewedSourcePaths": [
      "README.md",
      "docs/NUMERICS.md",
      "src/mcur/core.py"
    ],
    "localPaths": [
      "src/scientific/measurement-instrumentation.ts",
      "src/pilot/instrument-workflows.ts"
    ],
    "transformationIds": [
      "measurement.calibration-affine",
      "instrumentation.calibrated-process"
    ],
    "implementedScope": "Declared affine calibration, pinned coefficient covariance block, profile validity and first-order full joint propagation.",
    "remainingGaps": [
      "No calibration fitting, standard traceability certification or inferred independence."
    ],
    "sourceExecution": "NOT_EXECUTED",
    "authority": "EXISTING_ORPHIC_BOUNDARIES"
  },
  {
    "id": "SIDT",
    "title": "System Identification Dynamics Testbed",
    "group": "numerical-foundation",
    "status": "BUILT_IN_BOUNDED",
    "repository": "https://github.com/atomtrapping/Notations-Linear-Dynamics-Testbed",
    "sourceRevision": "4676dce741684e84f91d610de751e32ab9e6d129",
    "sourceFileCount": 22,
    "licenseEvidence": [
      {
        "path": "LICENSE",
        "label": "MPL-2.0",
        "digest": "sha256:393eaf2b92b3d49bea139e39b6fd205b6e99c499999986aec5554586a830dfdd"
      }
    ],
    "reviewedSourcePaths": [
      "README.md",
      "src/sidt/lti.py",
      "src/sidt/declared.py"
    ],
    "localPaths": [
      "src/scientific/estimation-instrumentation.ts",
      "src/pilot/instrument-workflows.ts"
    ],
    "transformationIds": [
      "estimation.linear-fit",
      "instrumentation.identified-design"
    ],
    "implementedScope": "Fully observed bounded discrete linear least-squares fitting with disjoint one-step holdout evaluation.",
    "remainingGaps": [
      "No latent/noisy-state identification, parameter covariance, automatic model adoption or nonlinear dynamics."
    ],
    "sourceExecution": "NOT_EXECUTED",
    "authority": "EXISTING_ORPHIC_BOUNDARIES"
  },
  {
    "id": "FDIR",
    "title": "Fault Detection Isolation Runtime",
    "group": "numerical-foundation",
    "status": "BUILT_IN_BOUNDED",
    "repository": "https://github.com/atomtrapping/Notations-FaultSense-RunTime",
    "sourceRevision": "172aa8e8b01605fc04fca729453c4b4ca12b817b",
    "sourceFileCount": 18,
    "licenseEvidence": [
      {
        "path": "LICENSE",
        "label": "MPL-2.0",
        "digest": "sha256:393eaf2b92b3d49bea139e39b6fd205b6e99c499999986aec5554586a830dfdd"
      }
    ],
    "reviewedSourcePaths": [
      "README.md",
      "src/fdir/diagnostics.py"
    ],
    "localPaths": [
      "src/scientific/estimation-instrumentation.ts",
      "src/pilot/instrument-workflows.ts"
    ],
    "transformationIds": [
      "instrumentation.innovation-monitor",
      "instrumentation.calibrated-process",
      "instrumentation.identified-design"
    ],
    "implementedScope": "Declared innovation whitening/NIS and bounded CUSUM diagnostics under explicit temporal independence declaration.",
    "remainingGaps": [
      "No physical fault causation, calibrated alarm probability or general isolation engine."
    ],
    "sourceExecution": "NOT_EXECUTED",
    "authority": "EXISTING_ORPHIC_BOUNDARIES"
  },
  {
    "id": "EDSP",
    "title": "Experiment Design Sensor Placement Testbed",
    "group": "numerical-foundation",
    "status": "BUILT_IN_BOUNDED",
    "repository": "https://github.com/atomtrapping/Notations-SensorDesign-RunTime",
    "sourceRevision": "6bef817713082eae32662100e80ace13b1b8bc68",
    "sourceFileCount": 21,
    "licenseEvidence": [
      {
        "path": "LICENSE",
        "label": "MPL-2.0",
        "digest": "sha256:393eaf2b92b3d49bea139e39b6fd205b6e99c499999986aec5554586a830dfdd"
      }
    ],
    "reviewedSourcePaths": [
      "README.md",
      "src/edspt/ranking.py",
      "src/edspt/budgeted.py"
    ],
    "localPaths": [
      "src/scientific/estimation-instrumentation.ts",
      "src/pilot/instrument-workflows.ts"
    ],
    "transformationIds": [
      "instrumentation.sensor-information",
      "instrumentation.identified-design"
    ],
    "implementedScope": "Finite single-candidate conditional information/covariance improvement scoring under a fixed linear model.",
    "remainingGaps": [
      "No joint multi-sensor optimizer, live acquisition command or budget reservation."
    ],
    "sourceExecution": "NOT_EXECUTED",
    "authority": "EXISTING_ORPHIC_BOUNDARIES"
  },
  {
    "id": "GTE",
    "title": "Geometric Telemetry Engine",
    "group": "geometry",
    "status": "BUILT_IN_BOUNDED",
    "repository": "https://github.com/atomtrapping/Notations-Telemetry-Engine",
    "sourceRevision": "6775c3ba852807ef6d51d1af8aa6a51148946dc9",
    "sourceFileCount": 19,
    "licenseEvidence": [
      {
        "path": "LICENSE",
        "label": "AGPL-3.0",
        "digest": "sha256:8486a10c4393cee1c25392769ddd3b2d6c242d6ec7928e1414efff7dfb2f07ef"
      }
    ],
    "reviewedSourcePaths": [
      "README.md",
      "src/geodesic_telemetry/geometry.py",
      "src/geodesic_telemetry/operation.py",
      "src/geodesic_telemetry/ciw_adapter.py"
    ],
    "localPaths": [
      "src/scientific/geometry-instrumentation.ts"
    ],
    "transformationIds": [
      "geometry.circle-tangent"
    ],
    "implementedScope": "Fixed-circle Euclidean point projection and first-order intrinsic tangent covariance with full cross-point covariance.",
    "remainingGaps": [
      "Circle geometry is supplied as exact, not estimated.",
      "No physical circle validity, manifold filter or telemetry hardware."
    ],
    "sourceExecution": "NOT_EXECUTED",
    "authority": "EXISTING_ORPHIC_BOUNDARIES"
  },
  {
    "id": "JSPT",
    "title": "Jacobian Sensitivity Propagation Testbed",
    "group": "geometry",
    "status": "BUILT_IN_EXISTING",
    "repository": "https://github.com/atomtrapping/Notations-Sensitivity-Testbed",
    "sourceRevision": "beac1fafbfed370fa7b15d91fe73f11d2fce3304",
    "sourceFileCount": 65,
    "licenseEvidence": [
      {
        "path": "LICENSE",
        "label": "MIT",
        "digest": "sha256:1e2fd6ee248e11edbe320379cc3f320d05e4383a71d967cedd234bdc9a3cbbeb"
      }
    ],
    "reviewedSourcePaths": [
      "README.md",
      "src/sensitivity/covariance_artifact.py",
      "src/sensitivity/ciw_adapter.py",
      "src/sensitivity/covariance.py"
    ],
    "localPaths": [
      "src/scientific/covariance-propagation.ts"
    ],
    "transformationIds": [
      "uncertainty.covariance-propagate"
    ],
    "implementedScope": "Existing ordered full-covariance Jacobian pushforward with unit/frame/basis/source lineage and explicit map assumptions.",
    "remainingGaps": [
      "A supplied Jacobian/reference is not derived or independently validated.",
      "No universal nonlinear uncertainty propagation or donor record-byte compatibility."
    ],
    "sourceExecution": "NOT_EXECUTED",
    "authority": "EXISTING_ORPHIC_BOUNDARIES"
  },
  {
    "id": "FTGR",
    "title": "Flat Torus Geodesic Reference",
    "group": "geometry",
    "status": "BUILT_IN_BOUNDED",
    "repository": "https://github.com/atomtrapping/Notations-Periodic-Space",
    "sourceRevision": "76554c17f81e3ecef51afd3fd8c3e4c7cd702276",
    "sourceFileCount": 50,
    "licenseEvidence": [
      {
        "path": "LICENSE",
        "label": "MIT",
        "digest": "sha256:b2adc5a94d1e8a889897632c8924f662f6bff4d3906e8d7629ce443252583eeb"
      }
    ],
    "reviewedSourcePaths": [
      "README.md",
      "src/flat_torus/lattice.py",
      "src/flat_torus/lengths.py",
      "src/flat_torus/modular.py",
      "src/flat_torus/trajectories.py",
      "src/flat_torus/fold.py",
      "src/flat_torus/companion.py"
    ],
    "localPaths": [
      "src/scientific/geometry-instrumentation.ts"
    ],
    "transformationIds": [
      "geometry.flat-torus"
    ],
    "implementedScope": "Bounded area-one flat-torus lattice distance/ties with search bound and representation T-shear invariant.",
    "remainingGaps": [
      "No full modular fold algorithm, arbitrary lattices or inferred physical geometry."
    ],
    "sourceExecution": "NOT_EXECUTED",
    "authority": "EXISTING_ORPHIC_BOUNDARIES"
  },
  {
    "id": "CSGSR",
    "title": "Curved Surface Geodesic Sensitivity Runtime",
    "group": "geometry",
    "status": "BUILT_IN_BOUNDED",
    "repository": "https://github.com/atomtrapping/Notations-Surface-RunTime",
    "sourceRevision": "22aec8665cf6c183d1e3722fef4c4d7f68750dfe",
    "sourceFileCount": 134,
    "licenseEvidence": [
      {
        "path": "LICENSE",
        "label": "MPL-2.0",
        "digest": "sha256:3f3d9e0024b1921b067d6f7f88deb4a60cbe7a78e76c64e3f1d7fc3b779b9d04"
      }
    ],
    "reviewedSourcePaths": [
      "README.md",
      "src/geodesic_testbed/jacobi.py",
      "src/geodesic_testbed/microtools.py",
      "src/geodesic_testbed/engine/spaceforms.py",
      "src/geodesic_testbed/engine/transfer.py",
      "src/geodesic_testbed/engine/output_covariance.py"
    ],
    "localPaths": [
      "src/scientific/geometry-instrumentation.ts",
      "src/scientific/dynamics-reference.ts"
    ],
    "transformationIds": [
      "geometry.sphere-geodesic",
      "geometry.curvature-transfer"
    ],
    "implementedScope": "Explicit spherical great-circle geometry with bounded local sensitivities and conditional uncertainty.",
    "remainingGaps": [
      "No general curved-surface integration, imported metric, negative-curvature provider or physical Earth model qualification."
    ],
    "sourceExecution": "NOT_EXECUTED",
    "authority": "EXISTING_ORPHIC_BOUNDARIES"
  },
  {
    "id": "CGGT",
    "title": "Covariance Geometry and Geodesic Testbed",
    "group": "geometry",
    "status": "BUILT_IN_BOUNDED",
    "repository": "https://github.com/atomtrapping/Covariance-Geometry-and-Geodesic-Testbed",
    "sourceRevision": "c836ebe8ff6d51fdcd47f1c94f6e5fc260da065d",
    "sourceFileCount": 17,
    "licenseEvidence": [
      {
        "path": "LICENSE",
        "label": "MIT",
        "digest": "sha256:ecc0299c0c4b7f6fa9f4ec889629e1156380117752eae8989c0e8d3875d9a168"
      }
    ],
    "reviewedSourcePaths": [
      "README.md",
      "src/covariance_geometry/api.py"
    ],
    "localPaths": [
      "src/scientific/geometry-instrumentation.ts"
    ],
    "transformationIds": [
      "geometry.spd-affine-invariant"
    ],
    "implementedScope": "Strict two-by-two SPD affine-invariant distance/geodesic reference with conditioning guards.",
    "remainingGaps": [
      "No arbitrary-dimensional SPD engine, singular PSD geometry or implied calibration validity."
    ],
    "sourceExecution": "NOT_EXECUTED",
    "authority": "EXISTING_ORPHIC_BOUNDARIES"
  },
  {
    "id": "ISGT",
    "title": "Intrinsic Surface Geodesics Testbed",
    "group": "geometry",
    "status": "BUILT_IN_BOUNDED",
    "repository": "https://github.com/atomtrapping/Intrinsic-Surface-Geodesics-Testbed",
    "sourceRevision": "c25a60bda3eb8ac084fd4c1a7c2f8e96df01d3fd",
    "sourceFileCount": 19,
    "licenseEvidence": [
      {
        "path": "LICENSE",
        "label": "MIT",
        "digest": "sha256:ecc0299c0c4b7f6fa9f4ec889629e1156380117752eae8989c0e8d3875d9a168"
      }
    ],
    "reviewedSourcePaths": [
      "README.md",
      "src/intrinsic_surface_geodesics/solver.py"
    ],
    "localPaths": [
      "src/scientific/geometry-instrumentation.ts"
    ],
    "transformationIds": [
      "geometry.mesh-edge-path"
    ],
    "implementedScope": "Bounded retained triangle-mesh edge graph shortest path.",
    "remainingGaps": [
      "Continuous intrinsic surface solver is not implemented here or by this pinned donor baseline.",
      "No manifold, self-intersection, physical topology or surface-clearance certificate."
    ],
    "sourceExecution": "NOT_EXECUTED",
    "authority": "EXISTING_ORPHIC_BOUNDARIES"
  },
  {
    "id": "TSDE",
    "title": "Translation Surface Dynamics Explorer",
    "group": "geometry",
    "status": "BUILT_IN_BOUNDED",
    "repository": "https://github.com/atomtrapping/Polygon-Trajectory-Experiments",
    "sourceRevision": "7ac95cb7a95e5646c55d4da78b61e53980d109e1",
    "sourceFileCount": 18,
    "licenseEvidence": [
      {
        "path": "LICENSE",
        "label": "MIT",
        "digest": "sha256:ecc0299c0c4b7f6fa9f4ec889629e1156380117752eae8989c0e8d3875d9a168"
      }
    ],
    "reviewedSourcePaths": [
      "README.md",
      "src/translation_surface_dynamics/flow.py"
    ],
    "localPaths": [
      "src/scientific/geometry-instrumentation.ts"
    ],
    "transformationIds": [
      "geometry.square-tile-flow"
    ],
    "implementedScope": "Bounded exact rational finite square-tile flow prefix with explicit corner/event-budget termination.",
    "remainingGaps": [
      "No general polygon unfolding, infinite trajectory, ergodicity or asymptotic theorem."
    ],
    "sourceExecution": "NOT_EXECUTED",
    "authority": "EXISTING_ORPHIC_BOUNDARIES"
  },
  {
    "id": "PLSR",
    "title": "Parameterized Lyapunov Stability Runtime",
    "group": "domain-resource",
    "status": "BUILT_IN_BOUNDED",
    "repository": "https://github.com/atomtrapping/Parameterized-Lyapunov-Stability-Runtime",
    "sourceRevision": "38aa459fb844bf20b7b9ba1c511fa180ec1e90b7",
    "sourceFileCount": 100,
    "licenseEvidence": [
      {
        "path": "LICENSE",
        "label": "MIT",
        "digest": "sha256:e1fb670b7484a4fae604fc2389672d9d711397c26d3aeea71944f68d2b6f5286"
      }
    ],
    "reviewedSourcePaths": [
      "README.md",
      "src/lyapunov/checks.py",
      "src/lyapunov/certificates.py",
      "src/lyapunov/equation.py"
    ],
    "localPaths": [
      "src/scientific/domain-instrumentation.ts"
    ],
    "transformationIds": [
      "control.lyapunov-verdict"
    ],
    "implementedScope": "Declared fixed linear A/quadratic P continuous/discrete sufficient decrease test with conservative inconclusiveness.",
    "remainingGaps": [
      "No nonlinear/parameter-varying plant qualification, equation solver, controller, actuator or proof execution."
    ],
    "sourceExecution": "NOT_EXECUTED",
    "authority": "EXISTING_ORPHIC_BOUNDARIES"
  },
  {
    "id": "CSE",
    "title": "Construction State Estimator for BIM",
    "group": "domain-resource",
    "status": "BUILT_IN_BOUNDED",
    "repository": "https://github.com/atomtrapping/Notations-Estimator-for-BIM",
    "sourceRevision": "ce84c1f57787bd7a0250cb6117ee960ac86ff193",
    "sourceFileCount": 427,
    "licenseEvidence": [
      {
        "path": "LICENSE",
        "label": "MIT",
        "digest": "sha256:cebe058b14391005f86f2ad1083315e4da1e90626a2e26d827bfce7b62637400"
      }
    ],
    "reviewedSourcePaths": [
      "README.md",
      "gat/engine/decision.py",
      "tests/test_clearance_assurance.py"
    ],
    "localPaths": [
      "src/scientific/domain-instrumentation.ts"
    ],
    "transformationIds": [
      "facility.bim-disposition"
    ],
    "implementedScope": "Scalar facility metre-interval disposition after declared entity/revision/frame/freshness checks.",
    "remainingGaps": [
      "No IFC parser, probabilistic BIM update, point-cloud registration, clearance geometry or construction acceptance."
    ],
    "sourceExecution": "NOT_EXECUTED",
    "authority": "EXISTING_ORPHIC_BOUNDARIES"
  },
  {
    "id": "SRA",
    "title": "Schematics Retrieval Agent",
    "group": "domain-resource",
    "status": "BUILT_IN_BOUNDED",
    "repository": "https://github.com/atomtrapping/Notations-Retrieval-Agent",
    "sourceRevision": "e4049c5295d6329b6b0594563924c12b0b797b75",
    "sourceFileCount": 55,
    "licenseEvidence": [
      {
        "path": "LICENSE",
        "label": "MIT",
        "digest": "sha256:6336ca29c8d58c106a5ac1c82ac0efd3294b33589f79c55563e65890847e407f"
      }
    ],
    "reviewedSourcePaths": [
      "README.md",
      "src/schematics/eligibility.py",
      "src/schematics/retrieve.py",
      "src/schematics/binding.py"
    ],
    "localPaths": [
      "src/scientific/system-graph.ts",
      "src/scientific/domain-instrumentation.ts"
    ],
    "transformationIds": [
      "graph.retrieve-bounded",
      "graph.kernel-eligibility",
      "retrieval.retained-candidate-rank"
    ],
    "implementedScope": "Existing typed bounded graph retrieval/kernel eligibility plus local metadata/term candidate ranking.",
    "remainingGaps": [
      "No semantic embedding search, arbitrary model execution, external companion loading or source admission."
    ],
    "sourceExecution": "NOT_EXECUTED",
    "authority": "EXISTING_ORPHIC_BOUNDARIES"
  },
  {
    "id": "YWIR",
    "title": "Yield Weighted Inference Runtime",
    "group": "domain-resource",
    "status": "BUILT_IN_BOUNDED",
    "repository": "https://github.com/atomtrapping/Notations-Yield-Weighted-Runtime",
    "sourceRevision": "5e2f74d9c722cc976979749628122ce50ef76ae6",
    "sourceFileCount": 38,
    "licenseEvidence": [
      {
        "path": "LICENSE",
        "label": "MIT",
        "digest": "sha256:60a49c4cd2ca350340228ff3fb8ef0f3eb8b59c4b729b408ba3450b6b99ec5d3"
      }
    ],
    "reviewedSourcePaths": [
      "README.md",
      "src/ywir/runtime.py",
      "src/ywir/receipts.py",
      "src/ywir/observation.py"
    ],
    "localPaths": [
      "src/scientific/domain-instrumentation.ts"
    ],
    "transformationIds": [
      "workload.yield-budget"
    ],
    "implementedScope": "Static deterministic declared-yield greedy planning across separate integer token/compute caps with declared-actual comparison.",
    "remainingGaps": [
      "No optimal allocation, real reservation, durable spend, billing settlement or live budget mutation."
    ],
    "sourceExecution": "NOT_EXECUTED",
    "authority": "EXISTING_ORPHIC_BOUNDARIES"
  },
  {
    "id": "ICRH",
    "title": "Instrument Conformance and Replay Harness",
    "group": "conformance",
    "status": "PARTIAL",
    "repository": "https://github.com/atomtrapping/Conformance-and-Replay-Retainer",
    "sourceRevision": "cb9241d9816ba4b4a0dd3f6bd9cd9c248c147be5",
    "sourceFileCount": 213,
    "licenseEvidence": [
      {
        "path": "LICENSE",
        "label": "MPL-2.0",
        "digest": "sha256:3f3d9e0024b1921b067d6f7f88deb4a60cbe7a78e76c64e3f1d7fc3b779b9d04"
      }
    ],
    "reviewedSourcePaths": [
      "README.md",
      "src/icrh/contracts.py",
      "src/icrh/telemetry.py",
      "src/icrh/reconciliation.py",
      "docs/LIMITS.md"
    ],
    "localPaths": [
      "src/pilot/operations-compute.ts",
      "src/pilot/instrumentation-investigation.ts",
      "src/pilot/rehearsal.ts",
      "src/scientific/estimation-instrumentation.ts",
      "src/scientific/instrument-exchange.ts",
      "src/pilot/instrument-replay.ts"
    ],
    "transformationIds": [
      "instrumentation.investigate",
      "estimation.residual-replay",
      "exchange.inspect-artifact",
      "instrumentation.replay-check"
    ],
    "implementedScope": "Local supported-core exchange conformance, deterministic supervisor recomputation and new-invocation replay with original-result commitments; content equality, software bindings and verification remain separate.",
    "remainingGaps": [
      "Donor-specific compiled ICRH profiles, native runtime source/interpreter pins and foreign receipt wire formats are not implemented.",
      "Internal recomputation establishes neither independent verification nor physical truth."
    ],
    "sourceExecution": "NOT_EXECUTED",
    "authority": "EXISTING_ORPHIC_BOUNDARIES"
  }
]

function freezeTree<T>(value: T): T {
  if (value !== null && typeof value === "object") {
    for (const child of Object.values(value)) freezeTree(child)
    Object.freeze(value)
  }
  return value
}

export const CONTROL_PROTOCOL_SYSTEMS: readonly ControlProtocolSystem[] = freezeTree(systems)
export const controlProtocolSystems = CONTROL_PROTOCOL_SYSTEMS
