# Transient Julia build trust review

A real image build exposed an invalid system-CA-tool assumption in the Node slim payload. The correction merges the pinned Julia public roots and optional build proxy CA in tmpfs, exports trust only for that build command, and removes the transient bundle. TLS verification remains enabled. Both package commands, separate environments/manifests, read-only Julia mount and entire final runtime stage remain unchanged.

The independent review passed14 focused checks and five additional offline probes, plus TypeScript and ESLint. The merged14 trust/guardian checks passed with zero failures/skips. These suites overlap. Actual Julia package preparation, image assembly, runtime compatibility and complete stack/recovery qualification still require a fresh build.
