import { FoundationError, hashCanonical } from "../foundation/canonical"

export type TransformationReceipt = {
  contract: "transformation.receipt.v1"
  id: string
  workspaceId: string
  inputId: string
  outputId: string | null
  chain: readonly string[]
  implementation: string
  parameterDigest: string
  dependencyDigests: readonly string[]
  coverage: string
  errorAssumption: string
  result: "derived" | "refused"
  refusal: string | null
  admission: "UNADMITTED"
  accuracyImproved: false
  identityEquivalence: false
  historical: true
}

export function receipt(input: Omit<TransformationReceipt, "contract" | "parameterDigest" | "admission" | "accuracyImproved" | "identityEquivalence" | "historical">): TransformationReceipt {
  const parameterDigest = hashCanonical({ chain: input.chain, dependencies: input.dependencyDigests, implementation: input.implementation })
  return {
    ...input,
    contract: "transformation.receipt.v1",
    parameterDigest,
    admission: "UNADMITTED",
    accuracyImproved: false,
    identityEquivalence: false,
    historical: true,
  }
}

export function supersedeDependency(prior: TransformationReceipt, nextDigest: string): {
  historical: TransformationReceipt
  next: TransformationReceipt
  recompute: string[]
} {
  if (prior.dependencyDigests.includes(nextDigest)) {
    throw new FoundationError("dependency", "The new pin is already on that receipt.")
  }
  const next = receipt({
    id: `${prior.id}-r2`,
    workspaceId: prior.workspaceId,
    inputId: prior.inputId,
    outputId: null,
    chain: [...prior.chain, "dependency-supersession.v1"],
    implementation: prior.implementation,
    dependencyDigests: [nextDigest],
    coverage: prior.coverage,
    errorAssumption: "A changed pin invalidates the previous derivation. The historical receipt stays.",
    result: "refused",
    refusal: "Dependent results must be recomputed. They were not silently reused.",
  })
  return {
    historical: prior,
    next,
    recompute: prior.outputId ? [prior.outputId] : [],
  }
}

export const DEPENDENCY_MANIFEST = {
  revision: "spatial-dependencies.v1",
  proj: { sourcePinned: true, installed: false, effect: "PROJ 9.9.0 source is pinned and not built. Grid operations and national datum shifts are refused." },
  spice: { kernelsPinned: true, installed: false, effect: "de440s.bsp and naif0012.tls are pinned bytes. The SPICE toolkit is not installed and the kernels are not loaded." },
  sgp4: { present: true, package: "satellite.js@5.0.0", referenceZip: "AIAA-2006-6753.zip", effect: "Propagation returns a TEME state inside the implementation's 72-hour window. The Vallado archive is not extracted. TEME is not GCRS." },
  iersEop: { present: true, file: "finals2000A.all", installedService: false, effect: "Bulletin A fields are parsed. A blank is unavailable. The row is not a celestial rotation." },
  leapSeconds: { present: true, id: "leap-seconds.pinned.v1", coverageThrough: "2027-01-01T00:00:00Z", authority: "evidence/spatial-pins/tai-utc.dat plus the USNO announcement that no leap second is introduced at the end of December 2026." },
  pinnedAcquisition: {
    script: "tools/fetch_spatial_dependencies.py",
    priorScript: "scripts/fetch-spatial-artifacts.py",
    presentInGit: false,
    verifiedCopies: ["evidence/spatial-pins/tai-utc.dat", "evidence/spatial-pins/usno-leap-second-announcement.html"],
    sofaInstalled: false,
    fileCount: 15,
    effect: "The fetcher is not run by tests or startup. Downloaded source is not extracted or executed. The leap table follows tai-utc.dat and the December 2026 announcement through 2027-01-01T00:00:00Z.",
  },
} as const
