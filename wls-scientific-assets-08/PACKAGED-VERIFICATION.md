# Packaged verification

25 October 2026. The assembled directory was checked after copying the individual kits.

- SOFA guardrail tests: pass.
- EOP seven tests and exact-date CLI: pass.
- Packaged SOFA builder, upstream make check and iauDtdb smoke: pass.
- No WLS target integration or hosted CI was performed.

Actual smoke result:

```text
iauDtdb actual=-0.001280368005937002453 expected=-0.001280368005936998984 abs_error=3.47e-18 tolerance=1e-15 PASS
```
