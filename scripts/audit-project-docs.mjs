import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, existsSync, writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Inventory and requirement candidates are mechanical evidence, not a semantic
// pass. Historical execution receipts and vendor/archive prose stay distinct.
export function auditProjectDocs(root) {
  const git = args => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
  const tracked = git(['ls-files', '-z']).split('\0').filter(Boolean), files = [];
  for (const name of tracked.filter(name => /\.(md|rst|adoc)$/i.test(name)).sort()) {
    const bytes = readFileSync(path.join(root, name)), text = bytes.toString('utf8'), lines = text.split(/\r?\n/);
    const category = /\/evidence\//.test(name) ? 'RETAINED_EVIDENCE'
      : /\/vendor\/|\/licenses?\/|\/retained\//i.test(name) ? 'THIRD_PARTY_NOTICE'
      : /\/assets-08-parts\/|\/wls-|\/E27-/.test(name) ? 'ARCHIVED_SOURCE_PAYLOAD' : 'PROJECT_DOCUMENT';
    const requirements = [], links = [];
    let fence = false;
    for (const [i, line] of lines.entries()) {
      if (/^\s*(```|~~~)/.test(line)) { fence = !fence; continue; }
      if (fence) continue;
      if (/\b(must|required|remaining|unimplemented|pending|not yet|proposed|not implemented|requires initiation|partial|acceptance)\b/i.test(line)) {
        requirements.push({ line: i + 1, text: line.slice(0, 2000), review: 'CANDIDATE_REQUIRES_CONTEXT_AND_CODE_CHECK' });
      }
      for (const match of line.matchAll(/\[[^\]]*\]\(([^\s)]+)(?:\s+"[^"]*")?\)/g)) {
        const target = match[1].replace(/^<|>$/g, ''), resource = target.split(/[?#]/)[0];
        if (!resource || /^[a-z][a-z0-9+.-]*:/i.test(resource)) continue;
        let decoded;
        try { decoded = decodeURIComponent(resource); } catch { decoded = resource; }
        const resolved = path.resolve(path.dirname(path.join(root, name)), decoded);
        const inside = resolved === root || resolved.startsWith(`${root}${path.sep}`);
        links.push({ line: i + 1, target, scope: inside ? 'REPOSITORY' : 'EXTERNAL_WORKSPACE', exists: existsSync(resolved) });
      }
    }
    files.push({ path: name, bytes: bytes.length, lines: lines.length, sha256: createHash('sha256').update(bytes).digest('hex'), category,
      review: 'FULL_TEXT_MECHANICAL_SCAN_NOT_SEMANTIC_QUALIFICATION', requirements, links });
  }
  return { contract: 'orphic.documentation-audit-inventory.v1', sourceCommit: git(['rev-parse', 'HEAD']).trim(),
    sourceDirty: git(['status', '--porcelain']).length > 0, scope: 'ALL_TRACKED_MARKDOWN_RST_ADOC',
    files, counts: { files: files.length, bytes: files.reduce((n, f) => n + f.bytes, 0), requirementCandidates: files.reduce((n, f) => n + f.requirements.length, 0),
      missingRepositoryLinks: files.reduce((n, f) => n + f.links.filter(l => l.scope === 'REPOSITORY' && !l.exists).length, 0) },
    limits: ['Candidate text includes explicit future scope and historical statements; it is not an implementation backlog without contextual review.',
      'Link existence checks files, not heading validity, remote URLs, semantic adequacy or actual execution.', 'SourceDirty is explicit; content hashes bind the scanned bytes.'] };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const args = process.argv.slice(2);
  if (args.length !== 2 || args[0] !== '--output') throw new Error('Use --output with a new audit JSON path.');
  const output = path.resolve(args[1]); mkdirSync(path.dirname(output), { recursive: true });
  const result = auditProjectDocs(root); writeFileSync(output, `${JSON.stringify(result, null, 2)}\n`, { flag: 'wx', mode: 0o600 });
  process.stdout.write(`${JSON.stringify({ output, sourceCommit: result.sourceCommit, sourceDirty: result.sourceDirty, ...result.counts })}\n`);
}
