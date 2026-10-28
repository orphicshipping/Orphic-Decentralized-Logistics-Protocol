/** File custody for the local secret generator; never follows destination links. */
import fs from 'node:fs';
import path from 'node:path';

const [operation, suppliedDirectory, name] = process.argv.slice(2);
const roles = ['admin', 'worker_node', 'worker_python', 'worker_rust', 'worker_julia', 'publisher', 'api', 'metrics', 'reviewer'];
const names = new Set(['twin_cookie_secret', 'twin_oidc_client_secret', 'minio_root_user', 'minio_root_password', 'object_access_key', 'object_secret_key', 'object_server_identity', 'restore_object_access_key', 'restore_object_secret_key', 'object_encryption_key', 'backup_encryption_key', 'metrics_token', ...roles.flatMap(role => [`postgres_${role}_password`, `postgres_${role}_url`])]);
const maximum = 32_768;
function refuse(message) { throw new Error(message); }
if (!['preflight', 'publish', 'permissions', 'database-url'].includes(operation) || !suppliedDirectory || (operation === 'publish' ? !names.has(name) : operation === 'database-url' ? !roles.includes(name) : name !== undefined)) refuse('Invalid private secret-file operation.');
const directory = path.resolve(suppliedDirectory);
function ordinary(file, label) {
  const info = fs.lstatSync(file);
  if (!info.isFile() || info.isSymbolicLink() || info.nlink !== 1 || info.size > maximum) refuse(`${label} must be an ordinary regular non-symlink file with one link and bounded bytes.`);
  return info;
}
function present(file) { try { fs.lstatSync(file); return true; } catch (error) { if (error.code === 'ENOENT') return false; throw error; } }
function validateDirectory() {
  const info = fs.lstatSync(directory);
  if (!info.isDirectory() || info.isSymbolicLink() || fs.realpathSync(directory) !== directory) refuse('Secret directory and its parents must be ordinary paths without symlinks.');
}
function validateFilesAndPairs() {
  validateDirectory();
  for (const key of names) if (present(path.join(directory, key))) ordinary(path.join(directory, key), key);
  for (const role of roles) {
    const urlFile = path.join(directory, `postgres_${role}_url`), passwordFile = path.join(directory, `postgres_${role}_password`);
    if (!present(urlFile)) continue;
    if (!present(passwordFile)) refuse('Existing database URL needs its matching password file; migrate explicitly.');
    let url;
    try { url = new URL(fs.readFileSync(urlFile, 'utf8')); } catch { refuse('Existing database URL is invalid; bytes were preserved.'); }
    const password = fs.readFileSync(passwordFile, 'utf8');
    let username, decodedPassword;
    try { username = decodeURIComponent(url.username); decodedPassword = decodeURIComponent(url.password); }
    catch { refuse('Existing database URL has invalid credential encoding; migrate explicitly.'); }
    if (!['postgres:', 'postgresql:'].includes(url.protocol) || url.hostname !== 'postgres' || url.port !== '5432' || url.pathname !== '/pilot' || url.search || url.hash || username !== `pilot_${role}` || decodedPassword !== password) refuse('Existing database URL and password differ; migrate explicitly without implicit credential rotation.');
  }
}

if (operation === 'preflight') {
  if (!present(directory)) {
    let parent = path.dirname(directory);
    while (!present(parent)) parent = path.dirname(parent);
    if (!fs.lstatSync(parent).isDirectory() || fs.realpathSync(parent) !== parent) refuse('Secret directory parent must be an ordinary path without symlinks.');
    fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  }
  validateFilesAndPairs(); fs.chmodSync(directory, 0o700);
  // The shell must use this same normalized directory for cookie and OIDC
  // operations, including paths that contain a lexical dot component.
  process.stdout.write(directory);
} else if (operation === 'publish') {
  validateFilesAndPairs();
  if (fs.statSync(directory).mode & 0o077) refuse('Secret publication requires a private directory.');
  const chunks = []; let bytes = 0;
  for (;;) {
    const chunk = Buffer.alloc(4096), count = fs.readSync(0, chunk);
    if (!count) break;
    bytes += count; if (bytes > maximum) refuse('Secret input exceeds its byte bound.');
    chunks.push(chunk.subarray(0, count));
  }
  const destination = path.join(directory, name);
  if (present(destination)) ordinary(destination, name);
  else {
    const staging = fs.mkdtempSync(path.join(directory, '.pilot-secret-')), file = path.join(staging, 'value');
    try {
      fs.writeFileSync(file, Buffer.concat(chunks), { flag: 'wx', mode: 0o600 });
      try { fs.linkSync(file, destination); } catch (error) { if (error.code !== 'EEXIST') throw error; }
      fs.unlinkSync(file); ordinary(destination, name);
    } finally { fs.rmSync(staging, { recursive: true, force: true }); }
  }
} else if (operation === 'database-url') {
  validateFilesAndPairs();
  const passwordFile = path.join(directory, `postgres_${name}_password`); ordinary(passwordFile, 'Database password');
  const url = new URL('postgresql://postgres:5432/pilot');
  url.username = `pilot_${name}`; url.password = encodeURIComponent(fs.readFileSync(passwordFile, 'utf8'));
  // Called only through shell capture into the private publisher. No secret
  // value is passed in a process argument or printed by the setup command.
  process.stdout.write(url.toString());
} else {
  validateFilesAndPairs();
  // Only our named files are touched. A foreign hardlink or unrelated file in
  // this directory must never become the target of recursive permission edits.
  for (const key of names) {
    const file = path.join(directory, key); if (!present(file)) continue;
    const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
    try {
      const info = fs.fstatSync(fd);
      if (!info.isFile() || info.nlink !== 1 || info.size > maximum) refuse('Secret file changed during permission verification.');
      fs.fchmodSync(fd, 0o644);
    } finally { fs.closeSync(fd); }
  }
}
