# Optional Julia report and developer tooling

> Environment update, 29 October: host Julia is installed and the two existing governed Julia methods have execution evidence. The optional Makie/JETLS environments described here remain separate and unqualified; the earlier “unavailable” statement is historical.

These opt-in tools do not alter the production worker environment, submit jobs, admit observations, connect services or execute physical actions. No donor source is vendored. The Node preparation path is implemented and tested; Julia rendering and JETLS diagnostics are **unexecuted in this workspace because The optional environments are unqualified**.

## Prepare a retained analytical result

Export the `{ job, result }` response from the existing governed compute result read. Obtain the expected tenant, job ID and result SHA-256 from the governed job/read boundary separately; accepting all three from an arbitrary file does not authenticate its origin.

From `platform/industrial-data-platform`:

```bash
node --import tsx scripts/optional-julia/prepare-report.ts \
  pilot-huron-south '<job-id>' '<expected-output-sha256>' \
  governed-result.json prepared-report.json
```

The command verifies the expected completed job binding and retained result digest using the existing `validateRetainedComputeResult`, rejects foreign/promoted receipts, and writes a new mode-0600 file without overwriting an existing one. It prints only output metadata and hashes, not the retained analytical values. Supported adapters are supply-chain risk intervals, additive-model contributions, truck replay stopping-model margins, and environmental available-member envelopes. Unsupported contracts are refused rather than guessed by numeric field names. Each adapter carries explicit source lineage, units, declared support and `UNADMITTED` standing.

The strict report contract keeps missing values null. No missing interval becomes zero; rows are plotted independently and no line crosses missing samples. Environmental member envelopes are not probabilities; truck replay margins are model hypotheses, not measured gap or continuous safety guarantees. Finite intervals show endpoints without inventing a central prediction.

## Render with CairoMakie

The separate `Project.toml` declares the supplied archive's CairoMakie version `0.15.16`, JSON `1.12.2`, and Julia `1.13.2`. It does not include a resolved transitive `Manifest.toml`; no dependency resolution or version availability was claimed here. Resolve in an approved Julia environment and retain its manifest, artifact and image digests before treating renderer outputs as reproducible release artifacts.

```bash
# Explicit optional installation in an approved Julia environment.
julia --startup-file=no --history-file=no --project=scripts/optional-julia \
  -e 'using Pkg; Pkg.instantiate()'

# Use fileSha256 printed by the preparation command, not a hash supplied by an unrelated file.
julia --startup-file=no --history-file=no --project=scripts/optional-julia \
  scripts/optional-julia/render-report.jl prepared-report.json \
  '<expected-prepared-file-sha256>' report.svg
```

The renderer requires exact prepared bytes by SHA-256 and accepts SVG, PDF or PNG output. It labels standing, tenant, job and retained output digest; missing rows are listed without plotted values. It neither opens a browser nor starts a service. A rendered report is a presentation derivative, not canonical evidence or an action approval. Retain the report file and renderer/dependency identities through the existing artifact process if sharing it operationally.

## JETLS for trusted Julia projects

The supplied JETLS checkout is explicitly experimental, declares package version `0.0.0`, includes development preferences, and pins a JET source revision. It belongs in an opt-in developer environment. It must not become a production kernel dependency or a claim that numerical methods are validated.

```bash
bash scripts/optional-julia/check-with-jetls.sh \
  /path/to/approved/pinned/JETLS-checkout /path/to/trusted/Julia-project
```

No checkout is downloaded and no dependency is installed by that launcher. The selected JETLS project must be independently approved and provisioned. Stable Julia 1.12.2 through 1.14 is accepted, matching the supplied README; nightly/prerelease runtimes are refused by this launcher. Diagnostics may load code and execute macros or top-level expressions. Analyze trusted projects only; JETLS is not an untrusted-code sandbox, and missing inference or skipped analysis is not a successful qualification.

## Executed checks

```bash
node --import tsx --test scripts/optional-julia/prepare-report.test.ts
npx eslint scripts/optional-julia/prepare-report.ts scripts/optional-julia/prepare-report.test.ts
bash -n scripts/optional-julia/check-with-jetls.sh
npx tsc --noEmit
```

The report tests exercise actual existing risk/explanation and new truck/environment kernels, retained result binding, tenant/digest/tampering refusal, partial data, output hashes, CLI privacy and overwrite refusal. Julia package resolution, rendering, fonts, graphics artifacts, JETLS CLI behavior and numerical kernel qualification remain separate, unexecuted checks.
