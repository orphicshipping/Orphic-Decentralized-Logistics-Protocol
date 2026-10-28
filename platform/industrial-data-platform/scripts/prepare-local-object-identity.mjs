/** Local S3 identity from existing private key files. Never rotates credentials. */
import fs from 'node:fs';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';

const [directoryValue, bucket] = process.argv.slice(2);
if (process.argv.length !== 4 || !directoryValue || !/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(bucket || '') || bucket.includes('..') || /^\d+\.\d+\.\d+\.\d+$/.test(bucket)) throw new Error('Supply the existing secret directory and one bounded local bucket name.');
const directory = path.resolve(directoryValue), stat = fs.lstatSync(directory);
if (!stat.isDirectory() || stat.isSymbolicLink() || fs.realpathSync(directory) !== directory || (stat.mode & 0o077)) throw new Error('The local identity needs an ordinary private secret directory.');
function read(name, maximum) {
  const file = path.join(directory, name), info = fs.lstatSync(file);
  if (!info.isFile() || info.isSymbolicLink() || info.nlink !== 1 || info.size < 1 || info.size > maximum) throw new Error('An existing local identity or credential file is unsafe.');
  return fs.readFileSync(file, 'utf8');
}
const accessKey = read('object_access_key', 4096).trim(), secretKey = read('object_secret_key', 4096).trim();
if (!/^[A-Za-z0-9_+=/-]{8,128}$/.test(accessKey) || !/^[A-Za-z0-9_+=/-]{16,256}$/.test(secretKey)) throw new Error('Local object credentials are outside their bounded encoding contract.');
const expected = { identities: [{ name: 'pilot-application', credentials: [{ accessKey, secretKey }], actions: [`Admin:${bucket}`] }] };
const destination = path.join(directory, 'object_server_identity');
function verifyExisting() {
  let value;
  try { value = JSON.parse(read('object_server_identity', 32768)); } catch { throw new Error('Existing local object identity is invalid; its bytes were preserved.'); }
  // Compare decoded trees with closed keys. Formatting is preserved, authority
  // additions and credential/bucket drift require a separate explicit migration.
  if (!isDeepStrictEqual(value, expected)) throw new Error('Existing local object identity differs from configured credentials or bucket; migrate it explicitly.');
}
if (fs.existsSync(destination)) verifyExisting();
else {
  const staging = fs.mkdtempSync(path.join(directory, '.object-identity-'));
  const file = path.join(staging, 'identity');
  try {
    fs.writeFileSync(file, `${JSON.stringify(expected)}\n`, { flag: 'wx', mode: 0o644 });
    try { fs.linkSync(file, destination); }
    catch (error) { if (error.code !== 'EEXIST') throw error; }
    fs.unlinkSync(file);
  } finally { fs.rmSync(staging, { recursive: true, force: true }); }
  verifyExisting();
}
console.log(JSON.stringify({ contract: 'pilot.local-object-identity.v1', bucket, credentialValuesEmitted: false, existingCredentialsPreserved: true, scope: 'one-local-bucket' }));
