import fs from 'node:fs';
import crypto from 'node:crypto';
import { verifyImageScanReports } from '/workspace/orphic-release-gates/platform/industrial-data-platform/src/pilot/image-scan-report.ts';
const directory = '/tmp/orphic-gateway-jose-maintenance/scans';
const proof = JSON.parse(fs.readFileSync(`${directory}/proof.json`, 'utf8'));
if (JSON.stringify(proof.databaseBefore) !== JSON.stringify(proof.databaseAfter)) throw new Error('Scanner advisory DB fingerprint changed');
const results = [];
for (const [role, expected] of Object.entries(proof.images)) {
  const vulnerability = JSON.parse(fs.readFileSync(`${directory}/${role}.vulnerabilities.json`, 'utf8'));
  const sbom = JSON.parse(fs.readFileSync(`${directory}/${role}.cdx.json`, 'utf8'));
  const verified = verifyImageScanReports(vulnerability, sbom, expected as any);
  results.push({ role, ...(expected as object), ...verified, actualOS: vulnerability.Metadata.OS, actualCdxVersion: sbom.specVersion });
}
const result = { contract: 'orphic.auxiliary-final-image-scan-validation.v1', directory, scanner: proof.scanner, database: proof.databaseAfter, sourceValidator: '/workspace/orphic-release-gates/platform/industrial-data-platform/src/pilot/image-scan-report.ts', sourceValidatorSha256: crypto.createHash('sha256').update(fs.readFileSync('/workspace/orphic-release-gates/platform/industrial-data-platform/src/pilot/image-scan-report.ts')).digest('hex'), results, high: results.reduce((sum, r) => sum + r.high, 0), critical: results.reduce((sum, r) => sum + r.critical, 0), limits: ['Exact gateway diagnostic image ID; this is not a clean-source full-release scan or production authorization.'] };
fs.writeFileSync(`${directory}/strict-validation.json`, JSON.stringify(result, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
console.log(JSON.stringify(result, null, 2));
if (result.high || result.critical) process.exitCode = 1;
