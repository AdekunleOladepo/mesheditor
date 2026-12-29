import fs from 'fs';
import os from 'os';
import path from 'path';
import { describe, expect, it } from 'vitest';

const {
  buildGithubZsyncUpdateInfo,
  deriveZsyncPatternFromFilename,
  embedUpdateInfoInAppImage,
  findElfSection,
} = require('../../scripts/embed-appimage-update-info');

/**
 * Builds a minimal valid ELF64 little-endian buffer containing a `.shstrtab` section,
 * a `.upd_info` section (1024 bytes), and an appended mock SquashFS payload.
 */
function createSyntheticAppImageElf64(updInfoSize = 1024, squashFsPayload = Buffer.from('hsqs-MOCK-SQUASHFS-PAYLOAD')) {
  const shstrtab = Buffer.from('\0.shstrtab\0.upd_info\0', 'utf8');
  const elfHeaderSize = 64;
  const updInfoOffset = elfHeaderSize;
  const shstrtabOffset = updInfoOffset + updInfoSize;
  const sectionHeaderSize = 64;
  const sectionCount = 3; // null, .shstrtab, .upd_info
  const shoff = shstrtabOffset + shstrtab.length;
  const elfTotalSize = shoff + sectionCount * sectionHeaderSize;

  const buf = Buffer.alloc(elfTotalSize + squashFsPayload.length, 0);

  // ELF64 little-endian header
  buf[0] = 0x7f;
  buf[1] = 0x45; // E
  buf[2] = 0x4c; // L
  buf[3] = 0x46; // F
  buf[4] = 2; // EI_CLASS = ELF64
  buf[5] = 1; // EI_DATA = little-endian
  buf[6] = 1; // EI_VERSION
  buf.writeBigUInt64LE(BigInt(shoff), 40); // e_shoff
  buf.writeUInt16LE(sectionHeaderSize, 58); // e_shentsize
  buf.writeUInt16LE(sectionCount, 60); // e_shnum
  buf.writeUInt16LE(1, 62); // e_shstrndx = index 1 (.shstrtab)

  // Write .shstrtab content
  shstrtab.copy(buf, shstrtabOffset);

  // Section 1: .shstrtab
  const sh1 = shoff + 1 * sectionHeaderSize;
  buf.writeUInt32LE(1, sh1); // sh_name -> ".shstrtab"
  buf.writeBigUInt64LE(BigInt(shstrtabOffset), sh1 + 24);
  buf.writeBigUInt64LE(BigInt(shstrtab.length), sh1 + 32);

  // Section 2: .upd_info
  const sh2 = shoff + 2 * sectionHeaderSize;
  buf.writeUInt32LE(11, sh2); // sh_name -> ".upd_info"
  buf.writeBigUInt64LE(BigInt(updInfoOffset), sh2 + 24);
  buf.writeBigUInt64LE(BigInt(updInfoSize), sh2 + 32);

  // Append SquashFS payload after ELF section headers
  squashFsPayload.copy(buf, elfTotalSize);

  return { buf, updInfoOffset, updInfoSize, elfTotalSize, squashFsPayload };
}

describe('AppImage Update Information Embedding', () => {
  it('derives version-wildcarded zsync pattern and gh-releases-zsync string without Linux in filename', () => {
    const pattern = deriveZsyncPatternFromFilename('MeshEditor-1.20.0-x86_64.AppImage');
    expect(pattern).toBe('MeshEditor-*-x86_64.AppImage.zsync');
    expect(deriveZsyncPatternFromFilename('MeshEditor-1.20.0-beta.1-x86_64.AppImage')).toBe(
      'MeshEditor-*-x86_64.AppImage.zsync'
    );

    const updateInfo = buildGithubZsyncUpdateInfo({
      owner: 'peer2p',
      repo: 'mesheditor',
      tag: 'latest',
      zsyncPattern: pattern,
    });
    expect(updateInfo).toBe('gh-releases-zsync|peer2p|mesheditor|latest|MeshEditor-*-x86_64.AppImage.zsync');
  });

  it('locates .upd_info in ELF64 and writes update info in-place without disturbing appended SquashFS payload', () => {
    const { buf, updInfoOffset, updInfoSize, elfTotalSize, squashFsPayload } = createSyntheticAppImageElf64();
    const section = findElfSection(buf, '.upd_info');
    expect(section).toEqual({ offset: updInfoOffset, size: updInfoSize });

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mesheditor-appimage-test-'));
    const fakeAppImage = path.join(tmpDir, 'MeshEditor-1.20.0-x86_64.AppImage');
    fs.writeFileSync(fakeAppImage, buf);

    try {
      const expectedInfo = 'gh-releases-zsync|peer2p|mesheditor|latest|MeshEditor-*-x86_64.AppImage.zsync';
      const res = embedUpdateInfoInAppImage(fakeAppImage, expectedInfo);
      expect(res.offset).toBe(updInfoOffset);
      expect(res.size).toBe(updInfoSize);

      const updated = fs.readFileSync(fakeAppImage);
      expect(updated.length).toBe(buf.length);

      // Verify null-terminated string inside .upd_info
      const sectionBytes = updated.subarray(updInfoOffset, updInfoOffset + updInfoSize);
      const nulIdx = sectionBytes.indexOf(0);
      expect(sectionBytes.subarray(0, nulIdx).toString('utf8')).toBe(expectedInfo);
      expect(sectionBytes.subarray(nulIdx).every((b) => b === 0)).toBe(true);

      // Verify appended SquashFS bytes remain byte-for-byte intact
      expect(updated.subarray(elfTotalSize).equals(squashFsPayload)).toBe(true);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('rejects non-ELF files and oversized update strings', () => {
    expect(() => findElfSection(Buffer.from('not an elf binary at all'), '.upd_info')).toThrow(/ELF/i);

    const { buf } = createSyntheticAppImageElf64(32);
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mesheditor-appimage-oversize-'));
    const fakeAppImage = path.join(tmpDir, 'tiny.AppImage');
    fs.writeFileSync(fakeAppImage, buf);

    try {
      expect(() =>
        embedUpdateInfoInAppImage(fakeAppImage, 'gh-releases-zsync|peer2p|mesheditor|latest|too-long-for-32-bytes')
      ).toThrow(/exceeds \.upd_info/i);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
