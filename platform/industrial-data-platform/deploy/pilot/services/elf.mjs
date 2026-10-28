// Host-only bounded ELF/Go build-information reader; no image code is executed.
const insist = (condition, message) => { if (!condition) throw new Error(message); };

function number64(bytes, offset) {
  insist(offset >= 0 && offset + 8 <= bytes.length, 'ELF offset is out of bounds');
  const value = bytes.readBigUInt64LE(offset);
  insist(value <= BigInt(Number.MAX_SAFE_INTEGER), 'ELF offset exceeds safe integer range');
  return Number(value);
}

function range(bytes, start, length) {
  insist(Number.isSafeInteger(start) && Number.isSafeInteger(length) && start >= 0 && length >= 0 && start + length <= bytes.length, 'Binary range is out of bounds');
  return bytes.subarray(start, start + length);
}

function inlineString(bytes, start) {
  let length = 0n;
  let cursor = start;
  for (let i = 0; i < 10; i += 1) {
    insist(cursor < bytes.length, 'Truncated Go build information');
    const byte = bytes[cursor++];
    length |= BigInt(byte & 127) << BigInt(7 * i);
    if ((byte & 128) === 0) {
      insist(length <= 4_194_304n, 'Oversized Go build information');
      const value = range(bytes, cursor, Number(length));
      return { value, next: cursor + Number(length) };
    }
  }
  throw new Error('Malformed Go build information length');
}

// The supported target is deliberately narrow: little-endian Linux AMD64 ELF
// with Go's inline build-information format. Offsets and framing are checked
// before parsing; arbitrary strings found elsewhere in a binary are ignored.
export function parseGoBinary(bytes, { allowNoDependencies = false } = {}) {
  insist(bytes.length >= 64 && bytes.subarray(0, 4).equals(Buffer.from([127, 69, 76, 70])), 'Gateway is not ELF');
  insist(bytes[4] === 2 && bytes[5] === 1 && bytes.readUInt16LE(18) === 62, 'Gateway must be ELF64/LSB/AMD64');
  const programs = number64(bytes, 32);
  const programSize = bytes.readUInt16LE(54);
  const programCount = bytes.readUInt16LE(56);
  insist(programSize >= 56 && programCount > 0 && programCount < 1024, 'Invalid ELF program table');
  range(bytes, programs, programSize * programCount);
  for (let i = 0; i < programCount; i += 1) {
    const type = bytes.readUInt32LE(programs + i * programSize);
    insist(type !== 2 && type !== 3, 'Gateway contains a dynamic loader or interpreter');
  }
  const sections = number64(bytes, 40);
  const sectionSize = bytes.readUInt16LE(58);
  const sectionCount = bytes.readUInt16LE(60);
  const namesIndex = bytes.readUInt16LE(62);
  insist(sectionSize >= 64 && sectionCount > 0 && sectionCount < 4096 && namesIndex < sectionCount, 'Invalid ELF section table');
  range(bytes, sections, sectionSize * sectionCount);
  const namesSection = sections + namesIndex * sectionSize;
  const names = range(bytes, number64(bytes, namesSection + 24), number64(bytes, namesSection + 32));
  let info;
  for (let i = 0; i < sectionCount; i += 1) {
    const section = sections + i * sectionSize;
    const nameOffset = bytes.readUInt32LE(section);
    insist(nameOffset < names.length, 'ELF section name is out of bounds');
    const end = names.indexOf(0, nameOffset);
    insist(end >= nameOffset, 'Unterminated ELF section name');
    if (names.subarray(nameOffset, end).toString('utf8') === '.go.buildinfo') {
      insist(info === undefined, 'Duplicate Go build-information section');
      info = range(bytes, number64(bytes, section + 24), number64(bytes, section + 32));
    }
  }
  insist(info?.length >= 32 && info.subarray(0, 14).equals(Buffer.from('\xff Go buildinf:', 'latin1')), 'Missing Go build-information magic');
  insist(info[14] === 8 && info[15] === 2, 'Unsupported Go build-information encoding');
  const version = inlineString(info, 32);
  const moduleData = inlineString(info, version.next).value;
  insist(moduleData.length >= 32 && moduleData.subarray(0, 16).equals(Buffer.from('3077af0c9274080241e1c107e6d618e6', 'hex')) && moduleData.subarray(-16).equals(Buffer.from('f932433186182072008242104116d8f2', 'hex')), 'Invalid Go module framing');
  const lines = moduleData.subarray(16, -16).toString('utf8').split('\n');
  const result = { goVersion: version.value.toString('utf8'), path: '', settings: {}, modules: [], elf: 'ELF64/LSB/AMD64/static' };
  for (const line of lines) {
    const fields = line.split('\t');
    if (fields[0] === 'path') result.path = fields[1];
    if (fields[0] === '=>') throw new Error('Replaced Go dependency is not qualified');
    if (fields[0] === 'dep') {
      insist(fields.length === 4 && fields[1] && fields[2] && fields[3].startsWith('h1:'), 'Malformed Go dependency information');
      result.modules.push({ path: fields[1], version: fields[2], sum: fields[3] });
    }
    if (fields[0] === 'build') {
      const separator = fields[1].indexOf('=');
      if (separator > 0) result.settings[fields[1].slice(0, separator)] = fields[1].slice(separator + 1);
    }
  }
  insist(result.modules.length >= (allowNoDependencies ? 0 : 1) && result.modules.length <= 512 && new Set(result.modules.map((m) => m.path)).size === result.modules.length, 'Unexpected binary dependency count');
  return result;
}
