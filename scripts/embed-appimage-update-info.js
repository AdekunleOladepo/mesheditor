#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

/**
 * Builds the standardized AppImage gh-releases-zsync update information string.
 */
function buildGithubZsyncUpdateInfo({
  owner = 'peer2p',
  repo = 'mesheditor',
  tag = 'latest',
  zsyncPattern = 'MeshEditor-*-x86_64.AppImage.zsync',
} = {}) {
  return `gh-releases-zsync|${owner}|${repo}|${tag}|${zsyncPattern}`;
}

/**
 * Locates a named ELF section (e.g. `.upd_info`) in an ELF32 or ELF64 little-endian buffer
 * without modifying or truncating any appended payload (such as an AppImage SquashFS).
 *
 * @param {Buffer} buffer
 * @param {string} targetName
 * @returns {{ offset: number, size: number }}
 */
function findElfSection(buffer, targetName) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 64) {
    throw new Error('Input is not a valid ELF binary (too small).');
  }

  // Verify ELF magic: 0x7f 'E' 'L' 'F'
  if (buffer[0] !== 0x7f || buffer[1] !== 0x45 || buffer[2] !== 0x4c || buffer[3] !== 0x46) {
    throw new Error('Input is not a valid ELF binary (missing ELF magic).');
  }

  const eiClass = buffer[4]; // 1 = ELF32, 2 = ELF64
  const eiData = buffer[5]; // 1 = little-endian, 2 = big-endian
  if (eiData !== 1) {
    throw new Error(`Unsupported ELF endianness (EI_DATA=${eiData}); only little-endian is supported.`);
  }

  let shoff;
  let shentsize;
  let shnum;
  let shstrndx;

  if (eiClass === 2) {
    shoff = Number(buffer.readBigUInt64LE(40));
    shentsize = buffer.readUInt16LE(58);
    shnum = buffer.readUInt16LE(60);
    shstrndx = buffer.readUInt16LE(62);
  } else if (eiClass === 1) {
    shoff = buffer.readUInt32LE(32);
    shentsize = buffer.readUInt16LE(46);
    shnum = buffer.readUInt16LE(48);
    shstrndx = buffer.readUInt16LE(50);
  } else {
    throw new Error(`Unsupported ELF class (EI_CLASS=${eiClass}).`);
  }

  if (!shoff || !shnum || shstrndx >= shnum) {
    throw new Error('ELF binary has no valid section header table.');
  }

  const sectionHeadersEnd = shoff + shnum * shentsize;
  if (sectionHeadersEnd > buffer.length) {
    throw new Error('ELF section header table extends past buffer length.');
  }

  const readSectionHeader = (index) => {
    const base = shoff + index * shentsize;
    if (eiClass === 2) {
      return {
        nameOffset: buffer.readUInt32LE(base),
        offset: Number(buffer.readBigUInt64LE(base + 24)),
        size: Number(buffer.readBigUInt64LE(base + 32)),
      };
    }
    return {
      nameOffset: buffer.readUInt32LE(base),
      offset: buffer.readUInt32LE(base + 16),
      size: buffer.readUInt32LE(base + 20),
    };
  };

  const shstr = readSectionHeader(shstrndx);
  if (shstr.offset + shstr.size > buffer.length) {
    throw new Error('ELF section string table extends past buffer length.');
  }

  const readCString = (start) => {
    const end = buffer.indexOf(0, start);
    if (end === -1 || end > shstr.offset + shstr.size) {
      return buffer.toString('utf8', start, shstr.offset + shstr.size);
    }
    return buffer.toString('utf8', start, end);
  };

  for (let i = 0; i < shnum; i++) {
    const sec = readSectionHeader(i);
    const name = readCString(shstr.offset + sec.nameOffset);
    if (name === targetName) {
      if (sec.offset + sec.size > buffer.length) {
        throw new Error(`ELF section ${targetName} extends past buffer length.`);
      }
      return { offset: sec.offset, size: sec.size };
    }
  }

  throw new Error(`ELF section ${targetName} not found in AppImage runtime.`);
}

/**
 * Embeds a UTF-8 AppImage update information string directly into the `.upd_info` ELF section
 * in-place, zero-padding the remaining bytes of the section so the appended SquashFS is untouched.
 *
 * @param {string} appImagePath
 * @param {string} updateInfo
 * @returns {{ offset: number, size: number, updateInfo: string }}
 */
function embedUpdateInfoInAppImage(appImagePath, updateInfo) {
  if (!updateInfo || typeof updateInfo !== 'string') {
    throw new Error('Update information string must be a non-empty string.');
  }

  // Only the ELF runtime header at the beginning of the file is needed to locate `.upd_info`.
  // Modern Type 2 AppImage runtimes are ~150-300 KB, so reading up to 2 MB is plenty and fast.
  const stat = fs.statSync(appImagePath);
  const headerReadLength = Math.min(stat.size, 2 * 1024 * 1024);
  const headerBuf = Buffer.alloc(headerReadLength);

  const fd = fs.openSync(appImagePath, 'r+');
  try {
    fs.readSync(fd, headerBuf, 0, headerReadLength, 0);
    const section = findElfSection(headerBuf, '.upd_info');
    const encoded = Buffer.from(updateInfo, 'utf8');

    // Reserve at least 1 trailing NUL terminator byte
    if (encoded.length >= section.size) {
      throw new Error(
        `Update information (${encoded.length} bytes) exceeds .upd_info section capacity (${section.size} bytes).`
      );
    }

    const payload = Buffer.alloc(section.size, 0);
    encoded.copy(payload, 0);
    fs.writeSync(fd, payload, 0, payload.length, section.offset);

    return {
      offset: section.offset,
      size: section.size,
      updateInfo,
    };
  } finally {
    fs.closeSync(fd);
  }
}

/**
 * Generates a companion `.zsync` file next to the AppImage using `zsyncmake`.
 * Uses the AppImage basename for `-u` so AppImageUpdate resolves it relative to the `.zsync` URL.
 *
 * @param {string} appImagePath
 * @returns {string} Path to the generated `.zsync` file
 */
function generateZsyncFile(appImagePath) {
  const resolved = path.resolve(appImagePath);
  const basename = path.basename(resolved);
  const zsyncPath = `${resolved}.zsync`;

  execFileSync('zsyncmake', ['-u', basename, '-o', zsyncPath, resolved], {
    stdio: 'inherit',
  });

  return zsyncPath;
}

function parseArgs(argv) {
  const opts = {
    dir: 'release',
    file: '',
    owner: 'peer2p',
    repo: 'mesheditor',
    tag: 'latest',
    zsync: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--dir' && argv[i + 1]) opts.dir = argv[++i];
    else if (arg === '--file' && argv[i + 1]) opts.file = argv[++i];
    else if (arg === '--owner' && argv[i + 1]) opts.owner = argv[++i];
    else if (arg === '--repo' && argv[i + 1]) opts.repo = argv[++i];
    else if (arg === '--tag' && argv[i + 1]) opts.tag = argv[++i];
    else if (arg === '--zsync') opts.zsync = true;
  }

  return opts;
}

function deriveZsyncPatternFromFilename(filename) {
  // Turn "MeshEditor-1.20.0-x86_64.AppImage" (or prerelease "MeshEditor-1.20.0-beta.1-x86_64.AppImage")
  // into "MeshEditor-*-x86_64.AppImage.zsync"
  const replaced = filename.replace(
    /-\d+\.\d+\.\d+(?:-(?:alpha|beta|rc|pre|next|dev)[0-9A-Za-z.]*)?(?=-|\.)/i,
    '-*'
  );
  return `${replaced}.zsync`;
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  const targets = [];

  if (opts.file) {
    targets.push(path.resolve(opts.file));
  } else {
    const dir = path.resolve(opts.dir);
    if (!fs.existsSync(dir)) {
      throw new Error(`Directory not found: ${dir}`);
    }
    for (const entry of fs.readdirSync(dir)) {
      if (entry.endsWith('.AppImage')) {
        targets.push(path.join(dir, entry));
      }
    }
  }

  if (targets.length === 0) {
    throw new Error('No .AppImage files found to process.');
  }

  for (const appImagePath of targets) {
    const basename = path.basename(appImagePath);
    const zsyncPattern = deriveZsyncPatternFromFilename(basename);
    const updateInfo = buildGithubZsyncUpdateInfo({
      owner: opts.owner,
      repo: opts.repo,
      tag: opts.tag,
      zsyncPattern,
    });

    const result = embedUpdateInfoInAppImage(appImagePath, updateInfo);
    console.log(
      `[AppImage] Embedded update info into ${basename} (.upd_info @ 0x${result.offset.toString(16)}, ${result.size} bytes): ${result.updateInfo}`
    );

    if (opts.zsync) {
      const zsyncPath = generateZsyncFile(appImagePath);
      console.log(`[AppImage] Generated zsync file: ${path.basename(zsyncPath)}`);
    }
  }
}

if (require.main === module) {
  try {
    main();
  } catch (err) {
    console.error(`[AppImage] Error: ${err?.message || err}`);
    process.exit(1);
  }
}

module.exports = {
  buildGithubZsyncUpdateInfo,
  deriveZsyncPatternFromFilename,
  embedUpdateInfoInAppImage,
  findElfSection,
  generateZsyncFile,
};
