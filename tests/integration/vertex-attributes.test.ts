import { Mesh, MeshBuilder, NullEngine, Scene, VertexBuffer } from '@babylonjs/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { captureMeshSurfaceSnapshot } from '../../src/geometry/facetSurfaceUtils';
import {
  ensureVertexAttributesMatchPositions,
  normalizeMeshesForMerge,
} from '../../src/geometry/vertexAttributeUtils';

describe('ensureVertexAttributesMatchPositions', () => {
  let engine: NullEngine;
  let scene: Scene;

  beforeEach(() => {
    engine = new NullEngine();
    scene = new Scene(engine);
  });

  afterEach(() => {
    scene.dispose();
    engine.dispose();
  });

  function createSkinnedTriangle(): Mesh {
    const mesh = new Mesh('SkinnedTriangle', scene);
    mesh.setVerticesData(VertexBuffer.PositionKind, [0, 0, 0, 1, 0, 0, 0, 1, 0], true);
    mesh.setVerticesData(VertexBuffer.MatricesIndicesKind, [0, 0, 0, 0, 1, 0, 0, 0, 2, 0, 0, 0], true, 4);
    mesh.setVerticesData(VertexBuffer.MatricesWeightsKind, [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0], true, 4);
    mesh.setIndices([0, 1, 2]);
    return mesh;
  }

  function boneOf(mesh: Mesh, vertex: number): number {
    return mesh.getVerticesData(VertexBuffer.MatricesIndicesKind)![vertex * 4];
  }

  it('keeps skin data on the same vertex when a rebuild reorders vertices', () => {
    const mesh = createSkinnedTriangle();
    const snapshot = captureMeshSurfaceSnapshot(mesh);

    // Rebuild: reversed vertex order plus one new vertex next to the old vertex 1.
    mesh.setVerticesData(VertexBuffer.PositionKind, [0, 1, 0, 1, 0, 0, 0, 0, 0, 1.1, 0, 0], true);
    mesh.setIndices([0, 1, 2, 1, 3, 2]);
    ensureVertexAttributesMatchPositions(mesh, snapshot);

    expect(mesh.getVerticesData(VertexBuffer.MatricesIndicesKind)).toHaveLength(16);
    expect(boneOf(mesh, 0)).toBe(2);
    expect(boneOf(mesh, 1)).toBe(1);
    expect(boneOf(mesh, 2)).toBe(0);
    expect(boneOf(mesh, 3)).toBe(1);
  });

  it('keeps index mapping for vertices that moved in place', () => {
    const mesh = createSkinnedTriangle();
    const snapshot = captureMeshSurfaceSnapshot(mesh);

    mesh.setVerticesData(VertexBuffer.PositionKind, [0, 0, 0.5, 1, 0, 0.5, 0, 1, 0.5, 0.5, 0.5, 0.5], true);
    mesh.setIndices([0, 1, 2, 1, 3, 2]);
    ensureVertexAttributesMatchPositions(mesh, snapshot);

    expect([0, 1, 2].map((vertex) => boneOf(mesh, vertex))).toEqual([0, 1, 2]);
  });
});

describe('normalizeMeshesForMerge', () => {
  let engine: NullEngine;
  let scene: Scene;

  beforeEach(() => {
    engine = new NullEngine();
    scene = new Scene(engine);
  });

  afterEach(() => {
    scene.dispose();
    engine.dispose();
  });

  it('normalizes mismatched normals, uvs, uv2, tangents, colors, and skinning attributes so Mesh.MergeMeshes succeeds', () => {
    // Mesh 1: raw mesh with ONLY positions and indices (no normals, no UVs)
    const rawMesh = new Mesh('RawTri', scene);
    rawMesh.setVerticesData(VertexBuffer.PositionKind, [0, 0, 0, 1, 0, 0, 0, 1, 0]);
    rawMesh.setIndices([0, 1, 2]);

    // Mesh 2: box with tangents and uv2
    const tangentBox = MeshBuilder.CreateBox('TangentBox', { size: 1 }, scene);
    const boxVerts = tangentBox.getTotalVertices();
    const tangents = new Float32Array(boxVerts * 4);
    for (let i = 0; i < tangents.length; i += 4) {
      tangents[i] = 1;
      tangents[i + 3] = 1;
    }
    tangentBox.setVerticesData(VertexBuffer.TangentKind, tangents, false, 4);
    tangentBox.setVerticesData(VertexBuffer.UV2Kind, new Float32Array(boxVerts * 2), false, 2);

    // Mesh 3: box with vertex colors + skinning weights
    const coloredSkinnedBox = MeshBuilder.CreateBox('ColoredSkinnedBox', { size: 0.5 }, scene);
    const cVerts = coloredSkinnedBox.getTotalVertices();
    const colors = new Float32Array(cVerts * 4).fill(0.5);
    coloredSkinnedBox.setVerticesData(VertexBuffer.ColorKind, colors, false, 4);
    coloredSkinnedBox.setVerticesData(VertexBuffer.MatricesIndicesKind, new Float32Array(cVerts * 4), false, 4);
    const weights = new Float32Array(cVerts * 4);
    for (let i = 0; i < weights.length; i += 4) weights[i] = 1;
    coloredSkinnedBox.setVerticesData(VertexBuffer.MatricesWeightsKind, weights, false, 4);

    normalizeMeshesForMerge([rawMesh, tangentBox, coloredSkinnedBox], { ensureNormals: true });

    const merged = Mesh.MergeMeshes([rawMesh, tangentBox, coloredSkinnedBox], true, true, undefined, false, false);
    expect(merged).not.toBeNull();
    expect(merged!.getTotalVertices()).toBe(3 + boxVerts + cVerts);
    expect(merged!.isVerticesDataPresent(VertexBuffer.NormalKind)).toBe(true);
    expect(merged!.isVerticesDataPresent(VertexBuffer.TangentKind)).toBe(true);
    expect(merged!.isVerticesDataPresent(VertexBuffer.UVKind)).toBe(true);
    expect(merged!.isVerticesDataPresent(VertexBuffer.UV2Kind)).toBe(true);
    expect(merged!.isVerticesDataPresent(VertexBuffer.ColorKind)).toBe(true);
    expect(merged!.isVerticesDataPresent(VertexBuffer.MatricesIndicesKind)).toBe(true);
    expect(merged!.isVerticesDataPresent(VertexBuffer.MatricesWeightsKind)).toBe(true);
  });

  it('does not mutate geometry of sibling clones outside the merge list', () => {
    const base = MeshBuilder.CreateBox('BaseBox', { size: 1 }, scene);
    const outsideClone = base.clone('OutsideClone', null, true) as Mesh;
    const mergeClone = base.clone('MergeClone', null, true) as Mesh;

    const colored = MeshBuilder.CreateBox('ColoredBox', { size: 1 }, scene);
    colored.setVerticesData(
      VertexBuffer.ColorKind,
      new Float32Array(colored.getTotalVertices() * 4).fill(1),
      false,
      4
    );

    normalizeMeshesForMerge([mergeClone, colored]);

    expect(mergeClone.isVerticesDataPresent(VertexBuffer.ColorKind)).toBe(true);
    expect(outsideClone.isVerticesDataPresent(VertexBuffer.ColorKind)).toBe(false);
    expect(base.isVerticesDataPresent(VertexBuffer.ColorKind)).toBe(false);
  });
});
