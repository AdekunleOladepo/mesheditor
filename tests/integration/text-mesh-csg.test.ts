import { Mesh, MeshBuilder, NullEngine } from '@babylonjs/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MeshEditorService } from '../../src/MeshEditorService';
import { AVAILABLE_FONTS, TextMeshController } from '../../src/textMesh/TextMeshController';

function analyzeTopology(mesh: Mesh) {
  mesh.computeWorldMatrix(true);
  const pos = mesh.getVerticesData('position');
  const idx = mesh.getIndices();
  if (!pos || !idx) {
    return { signedVol: 0, multiFace: 0, boundaryEdges: 0, nonManifoldEdges: 0, triangles: 0 };
  }

  let signedVol = 0;
  const faceMap = new Map<string, number>();
  const edgeMap = new Map<string, number>();
  const q = (v: number) => Math.round(v * 100000);
  const vkey = (i: number) => `${q(pos[i * 3])},${q(pos[i * 3 + 1])},${q(pos[i * 3 + 2])}`;

  for (let i = 0; i < idx.length; i += 3) {
    const i0 = idx[i];
    const i1 = idx[i + 1];
    const i2 = idx[i + 2];
    const x0 = pos[i0 * 3], y0 = pos[i0 * 3 + 1], z0 = pos[i0 * 3 + 2];
    const x1 = pos[i1 * 3], y1 = pos[i1 * 3 + 1], z1 = pos[i1 * 3 + 2];
    const x2 = pos[i2 * 3], y2 = pos[i2 * 3 + 1], z2 = pos[i2 * 3 + 2];
    signedVol +=
      (x0 * (y1 * z2 - z1 * y2) +
        y0 * (z1 * x2 - x1 * z2) +
        z0 * (x1 * y2 - y1 * x2)) /
      6;

    const k0 = vkey(i0);
    const k1 = vkey(i1);
    const k2 = vkey(i2);
    const triKey = [k0, k1, k2].sort().join('|');
    faceMap.set(triKey, (faceMap.get(triKey) || 0) + 1);

    for (const [a, b] of [
      [k0, k1],
      [k1, k2],
      [k2, k0],
    ]) {
      const ek = `${a}->${b}`;
      edgeMap.set(ek, (edgeMap.get(ek) || 0) + 1);
    }
  }

  let multiFace = 0;
  for (const count of faceMap.values()) {
    if (count > 1) multiFace++;
  }

  let boundaryEdges = 0;
  let nonManifoldEdges = 0;
  for (const [ek, count] of edgeMap.entries()) {
    const [a, b] = ek.split('->');
    if (count > 1) nonManifoldEdges++;
    if (!edgeMap.get(`${b}->${a}`)) boundaryEdges++;
  }

  return {
    signedVol,
    multiFace,
    boundaryEdges,
    nonManifoldEdges,
    triangles: idx.length / 3,
  };
}

describe('3D Text Mesh Manifold Geometry & CSG Subtraction', () => {
  let canvas: HTMLCanvasElement;
  let engine: NullEngine;
  let service: MeshEditorService;
  let controller: TextMeshController;

  beforeEach(() => {
    canvas = document.createElement('canvas');
    canvas.id = 'renderCanvas';
    document.body.appendChild(canvas);

    engine = new NullEngine();
    service = new MeshEditorService(
      canvas,
      {
        onSelectionChanged: vi.fn(),
        onSceneModified: vi.fn(),
        onHistoryChanged: vi.fn(),
        onToast: vi.fn(),
        onStatsUpdated: vi.fn(),
      },
      engine,
    );
    controller = new TextMeshController(service);
  });

  afterEach(() => {
    service.dispose();
    engine.dispose();
    canvas.remove();
  });

  it('generates watertight outward-facing manifold 3D text across all bundled fonts', async () => {
    for (const font of AVAILABLE_FONTS) {
      const textMesh = await controller.createTextMesh({
        text: 'Hello 3D AOB8',
        fontUrl: font.url,
        size: 1.0,
        depth: 0.3,
        resolution: 6,
      });

      const stats = analyzeTopology(textMesh);
      expect(stats.triangles).toBeGreaterThan(0);
      expect(stats.signedVol).toBeLessThan(0);
      expect(stats.multiFace).toBe(0);
      expect(stats.boundaryEdges).toBe(0);
      expect(stats.nonManifoldEdges).toBe(0);
    }
  });

  it('cleanly subtracts 3D text as a CSG cutter from a box without corrupting volume', async () => {
    const box = MeshBuilder.CreateBox('TargetBox', { size: 2 }, service.scene);
    box.position.set(0, 0.5, 0);
    service.importedMeshes.push(box);

    const textMesh = await controller.createTextMesh({
      text: 'A',
      fontUrl: AVAILABLE_FONTS[0].url,
      size: 1.0,
      depth: 0.6,
      resolution: 4,
      position: [0, 0.05, 0],
    });

    const boxStats = analyzeTopology(box);
    const textStats = analyzeTopology(textMesh);

    expect(boxStats.signedVol).toBeCloseTo(-8, 4);
    expect(textStats.signedVol).toBeLessThan(-0.1);
    expect(textStats.boundaryEdges).toBe(0);
    expect(textStats.nonManifoldEdges).toBe(0);

    const result = await service.performCSGOperation(box, textMesh, 'subtract', false, {
      nonDestructive: true,
    });

    expect(result).not.toBeNull();
    const resStats = analyzeTopology(result!);

    // Subtracting text fully embedded inside the 2x2x2 box should reduce absolute volume by |textVol|
    expect(resStats.multiFace).toBe(0);
    expect(resStats.nonManifoldEdges).toBe(0);
    expect(Math.abs(resStats.signedVol)).toBeCloseTo(
      Math.abs(boxStats.signedVol) - Math.abs(textStats.signedVol),
      2,
    );
  });

  it('produces watertight seam-free geometry when Bevel Modifier is applied to a Box', () => {
    const box = MeshBuilder.CreateBox('BevelBox', { size: 2 }, service.scene);
    service.importedMeshes.push(box);

    const { sharpEdgeCount } = service.applyNonDestructiveBevel(box, {
      width: 0.08,
      segments: 2,
      angleThresholdDeg: 30,
      nonDestructive: true,
    });

    expect(sharpEdgeCount).toBe(12);
    const stats = analyzeTopology(box);
    expect(stats.triangles).toBeGreaterThan(12);
    expect(stats.signedVol).toBeLessThan(0);
    expect(stats.multiFace).toBe(0);
    expect(stats.nonManifoldEdges).toBe(0);
    // Planar-group beveling must produce a 100% closed watertight mesh with zero diagonal seams
    expect(stats.boundaryEdges).toBe(0);
  });

  it('keeps flat faces seamless without diagonal creases for Box minus Box with Bevel Modifier', async () => {
    const outerBox = MeshBuilder.CreateBox('OuterBox', { size: 2 }, service.scene);
    const innerBox = MeshBuilder.CreateBox('InnerBox', { size: 1.2 }, service.scene);
    innerBox.position.set(0, 0.5, 0);
    service.importedMeshes.push(outerBox, innerBox);

    const result = await service.performCSGOperation(outerBox, innerBox, 'subtract', false, {
      nonDestructive: true,
      bevelWidth: 0.04,
      bevelSegments: 2,
      angleThresholdDeg: 30,
    });

    expect(result).not.toBeNull();
    const stats = analyzeTopology(result!);
    expect(stats.triangles).toBeGreaterThan(0);
    expect(stats.signedVol).toBeLessThan(0);
    expect(stats.multiFace).toBe(0);
    expect(stats.nonManifoldEdges).toBe(0);
  });
});
