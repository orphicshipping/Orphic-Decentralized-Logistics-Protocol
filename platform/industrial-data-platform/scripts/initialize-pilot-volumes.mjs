import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Fixed pre-start maintenance, not an application command or a source-admission
// authority. Compose starts writers only after this one-shot has completed.
export function initializePilotVolume(kind, options = {}) {
  if (!['kernel-sockets', 'journal'].includes(kind)) throw new Error('Unknown pilot volume.');
  const root = options.root ?? (kind === 'journal' ? '/ledger' : '/sockets');
  const own = options.setOwner ?? fs.lchownSync;
  function inspect(file, expected) {
    const stat = fs.lstatSync(file);
    if (stat.isSymbolicLink() || (!stat.isDirectory() && !stat.isFile())
      || (expected === 'directory' && !stat.isDirectory())
      || (expected === 'file' && !stat.isFile())) throw new Error('Pilot volumes require real directories and ordinary files.');
    return stat;
  }
  if (kind === 'kernel-sockets') {
    const directories = ['node', 'python', 'rust', 'julia'].map(name => path.join(root, name));
    inspect(root, 'directory');
    for (const directory of directories) inspect(directory, 'directory');
    for (const directory of directories) { own(directory, 0, 0); fs.chmodSync(directory, 0o755); }
    return { contract: 'pilot.volume-init.v1', volume: kind, entries: directories.length };
  }
  inspect(root, 'directory');
  const blobs = path.join(root, 'blobs'), journal = path.join(root, 'journal.jsonl');
  for (const [file, expected] of [[blobs, 'directory'], [journal, 'file']]) {
    try { inspect(file, expected); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  fs.mkdirSync(blobs, { recursive: true, mode: 0o755 });
  fs.closeSync(fs.openSync(journal, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_APPEND | fs.constants.O_NOFOLLOW, 0o644));
  const pending = [root], entries = [];
  while (pending.length) {
    const file = pending.pop();
    const stat = inspect(file);
    entries.push(file);
    if (entries.length + pending.length > 1_000_000) throw new Error('Pilot volume initialization exceeds its one-million-entry bound.');
    if (stat.isDirectory()) for (const name of fs.readdirSync(file)) pending.push(path.join(file, name));
  }
  // Validate the full tree before privileged ownership changes; lchown never
  // dereferences a link introduced after validation. Data bytes are untouched.
  for (const file of entries) own(file, 10001, 10001);
  return { contract: 'pilot.volume-init.v1', volume: kind, entries: entries.length };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    if (process.argv.length !== 3 || process.getuid?.() !== 0) throw new Error('A fixed volume mode and root initialization identity are required.');
    console.log(JSON.stringify(initializePilotVolume(process.argv[2])));
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
