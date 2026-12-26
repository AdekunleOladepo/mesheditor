import {
  FloatArray,
  IndicesArray,
  Mesh,
  SubMesh,
  Vector3,
  VertexBuffer,
  VertexData,
} from '@babylonjs/core';

export interface BevelModifierOptions {
  /** Bevel width / radius in world units (0 = disabled, e.g. 0.01 to 0.5) */
  width: number;
  /** Number of bevel segments (1 = flat chamfer, 2..4 = rounded fillet) */
  segments: number;
  /** Minimum dihedral angle in degrees between adjacent faces to consider an edge sharp (default 30) */
  angleThresholdDeg?: number;
  /** Whether non-destructive base geometry should be preserved on the mesh */
  nonDestructive?: boolean;
}

export interface SerializedVertexSnapshot {
  positions: number[];
  indices: number[];
  normals?: number[];
  uvs?: number[];
  colors?: number[];
  subMeshes?: Array<{
    materialIndex: number;
    verticesStart: number;
    verticesCount: number;
    indexStart: number;
    indexCount: number;
  }>;
}

export interface NonDestructiveCSGMetadata {
  isNonDestructive: boolean;
  operation?: 'subtract' | 'union' | 'intersect' | 'bevel_only';
  targetMeshName?: string;
  toolMeshName?: string;
  /** Snapshot of the original target mesh before the boolean / modifier */
  originalTargetSnapshot?: SerializedVertexSnapshot;
  /** Snapshot of the un-beveled boolean result (or original mesh if bevel_only) */
  unbeveledBaseSnapshot: SerializedVertexSnapshot;
  /** Active bevel modifier parameters */
  bevel: {
    enabled: boolean;
    width: number;
    segments: number;
    angleThresholdDeg: number;
    sharpEdgeCount: number;
  };
}

/**
 * Captures a serializable deep copy of a mesh's VertexData and SubMesh layout.
 */
export function captureMeshSnapshot(mesh: Mesh): SerializedVertexSnapshot {
  const positions = Array.from(mesh.getVerticesData(VertexBuffer.PositionKind) || []);
  const indices = Array.from(mesh.getIndices() || []);
  const normalsRaw = mesh.getVerticesData(VertexBuffer.NormalKind);
  const uvsRaw = mesh.getVerticesData(VertexBuffer.UVKind);
  const colorsRaw = mesh.getVerticesData(VertexBuffer.ColorKind);

  const subMeshes =
    mesh.subMeshes && mesh.subMeshes.length > 0
      ? mesh.subMeshes.map((sm) => ({
          materialIndex: sm.materialIndex,
          verticesStart: sm.verticesStart,
          verticesCount: sm.verticesCount,
          indexStart: sm.indexStart,
          indexCount: sm.indexCount,
        }))
      : undefined;

  return {
    positions,
    indices,
    normals: normalsRaw ? Array.from(normalsRaw) : undefined,
    uvs: uvsRaw ? Array.from(uvsRaw) : undefined,
    colors: colorsRaw ? Array.from(colorsRaw) : undefined,
    subMeshes,
  };
}

/**
 * Restores a captured VertexData and SubMesh snapshot onto a target mesh in-place.
 */
export function restoreMeshSnapshot(mesh: Mesh, snapshot: SerializedVertexSnapshot): void {
  const vd = new VertexData();
  vd.positions = snapshot.positions.slice();
  vd.indices = snapshot.indices.slice();

  if (snapshot.normals && snapshot.normals.length === snapshot.positions.length) {
    vd.normals = snapshot.normals.slice();
  } else {
    const computedNormals: number[] = [];
    VertexData.ComputeNormals(vd.positions, vd.indices, computedNormals);
    vd.normals = computedNormals;
  }

  if (snapshot.uvs && snapshot.uvs.length === (snapshot.positions.length / 3) * 2) {
    vd.uvs = snapshot.uvs.slice();
  }
  if (snapshot.colors && snapshot.colors.length === (snapshot.positions.length / 3) * 4) {
    vd.colors = snapshot.colors.slice();
  }

  vd.applyToMesh(mesh, true);

  if (snapshot.subMeshes && snapshot.subMeshes.length > 1) {
    mesh.subMeshes = [];
    for (const sm of snapshot.subMeshes) {
      new SubMesh(
        sm.materialIndex,
        sm.verticesStart,
        sm.verticesCount,
        sm.indexStart,
        sm.indexCount,
        mesh
      );
    }
  }
  mesh.refreshBoundingInfo();
}

/**
 * Computes topological sharp edges and applies a non-destructive Chamfer / Fillet Bevel modifier
 * to a mesh snapshot, returning a new SerializedVertexSnapshot and the detected sharpEdgeCount.
 */
export function computeBeveledSnapshot(
  baseSnapshot: SerializedVertexSnapshot,
  options: BevelModifierOptions
): { snapshot: SerializedVertexSnapshot; sharpEdgeCount: number } {
  const width = Math.max(0, Math.min(options.width || 0, 1.0));
  const segments = Math.max(1, Math.min(Math.round(options.segments || 1), 4));
  const angleThresholdDeg = options.angleThresholdDeg ?? 30;

  if (width <= 0.0001 || baseSnapshot.positions.length < 9 || baseSnapshot.indices.length < 3) {
    return {
      snapshot: {
        positions: baseSnapshot.positions.slice(),
        indices: baseSnapshot.indices.slice(),
        normals: baseSnapshot.normals ? baseSnapshot.normals.slice() : undefined,
        uvs: baseSnapshot.uvs ? baseSnapshot.uvs.slice() : undefined,
        colors: baseSnapshot.colors ? baseSnapshot.colors.slice() : undefined,
        subMeshes: baseSnapshot.subMeshes ? baseSnapshot.subMeshes.map((s) => ({ ...s })) : undefined,
      },
      sharpEdgeCount: 0,
    };
  }

  // Step 1: Weld spatial vertices to build topological connectivity
  const pos = baseSnapshot.positions;
  const ind = baseSnapshot.indices;
  const uvs = baseSnapshot.uvs;
  const colors = baseSnapshot.colors;

  const quantScale = 10000;
  const canonMap = new Map<string, number>();
  const canonPositions: Vector3[] = [];
  const vertToCanon = new Int32Array(pos.length / 3);

  for (let i = 0; i < pos.length / 3; i++) {
    const x = pos[i * 3];
    const y = pos[i * 3 + 1];
    const z = pos[i * 3 + 2];
    const key = `${Math.round(x * quantScale)},${Math.round(y * quantScale)},${Math.round(z * quantScale)}`;
    let cIdx = canonMap.get(key);
    if (cIdx === undefined) {
      cIdx = canonPositions.length;
      canonMap.set(key, cIdx);
      canonPositions.push(new Vector3(x, y, z));
    }
    vertToCanon[i] = cIdx;
  }

  const numTris = Math.floor(ind.length / 3);
  const faceNormals: Vector3[] = new Array(numTris);
  const faceAreas: number[] = new Array(numTris);
  const edgeToFaces = new Map<string, number[]>();

  const makeEdgeKey = (a: number, b: number) => (a < b ? `${a}_${b}` : `${b}_${a}`);

  for (let f = 0; f < numTris; f++) {
    const i0 = ind[f * 3];
    const i1 = ind[f * 3 + 1];
    const i2 = ind[f * 3 + 2];

    const c0 = vertToCanon[i0];
    const c1 = vertToCanon[i1];
    const c2 = vertToCanon[i2];

    const p0 = canonPositions[c0];
    const p1 = canonPositions[c1];
    const p2 = canonPositions[c2];

    const e1 = p1.subtract(p0);
    const e2 = p2.subtract(p0);
    // Babylon.js left-handed outward normal matches VertexData.ComputeNormals: Cross(e2, e1)
    const n = Vector3.Cross(e2, e1);
    const len = n.length();
    faceAreas[f] = len * 0.5;
    if (len > 1e-8) {
      n.scaleInPlace(1 / len);
    } else {
      n.set(0, 1, 0);
    }
    faceNormals[f] = n;

    if (c0 !== c1 && c1 !== c2 && c2 !== c0) {
      const k01 = makeEdgeKey(c0, c1);
      const k12 = makeEdgeKey(c1, c2);
      const k20 = makeEdgeKey(c2, c0);
      if (!edgeToFaces.has(k01)) edgeToFaces.set(k01, []);
      if (!edgeToFaces.has(k12)) edgeToFaces.set(k12, []);
      if (!edgeToFaces.has(k20)) edgeToFaces.set(k20, []);
      edgeToFaces.get(k01)!.push(f);
      edgeToFaces.get(k12)!.push(f);
      edgeToFaces.get(k20)!.push(f);
    }
  }

  // Step 2: Detect sharp edges based on dihedral angle threshold
  const cosThreshold = Math.cos((angleThresholdDeg * Math.PI) / 180);
  const sharpEdges = new Set<string>();
  const sharpCanonVerts = new Set<number>();

  for (const [edgeKey, faces] of edgeToFaces.entries()) {
    if (faces.length >= 2) {
      const nA = faceNormals[faces[0]];
      const nB = faceNormals[faces[1]];
      const dot = Vector3.Dot(nA, nB);
      if (dot <= cosThreshold) {
        sharpEdges.add(edgeKey);
        const sep = edgeKey.indexOf('_');
        sharpCanonVerts.add(Number(edgeKey.slice(0, sep)));
        sharpCanonVerts.add(Number(edgeKey.slice(sep + 1)));
      }
    }
  }

  const sharpEdgeCount = sharpEdges.size;
  if (sharpEdgeCount === 0) {
    return {
      snapshot: {
        positions: baseSnapshot.positions.slice(),
        indices: baseSnapshot.indices.slice(),
        normals: baseSnapshot.normals ? baseSnapshot.normals.slice() : undefined,
        uvs: baseSnapshot.uvs ? baseSnapshot.uvs.slice() : undefined,
        colors: baseSnapshot.colors ? baseSnapshot.colors.slice() : undefined,
        subMeshes: baseSnapshot.subMeshes ? baseSnapshot.subMeshes.map((s) => ({ ...s })) : undefined,
      },
      sharpEdgeCount: 0,
    };
  }

  // Step 3: Flood-fill coplanar / smooth triangles into planar face groups across non-sharp edges.
  // Keeping coplanar triangles in the same group ensures internal quad diagonals are NEVER beveled
  // and adjacent coplanar triangles share identical inset vertex positions, normals, and UVs.
  const faceGroup = new Int32Array(numTris).fill(-1);
  const groupNormals: Vector3[] = [];
  const groupFaces: number[][] = [];

  for (let f = 0; f < numTris; f++) {
    if (faceGroup[f] !== -1) continue;
    const gId = groupNormals.length;
    const stack = [f];
    faceGroup[f] = gId;
    const members: number[] = [];
    const weightedN = new Vector3(0, 0, 0);

    while (stack.length > 0) {
      const cur = stack.pop()!;
      members.push(cur);
      const area = Math.max(faceAreas[cur], 1e-6);
      weightedN.addInPlace(faceNormals[cur].scale(area));

      const c0 = vertToCanon[ind[cur * 3]];
      const c1 = vertToCanon[ind[cur * 3 + 1]];
      const c2 = vertToCanon[ind[cur * 3 + 2]];
      const edges = [makeEdgeKey(c0, c1), makeEdgeKey(c1, c2), makeEdgeKey(c2, c0)];

      for (const ek of edges) {
        if (sharpEdges.has(ek)) continue;
        const adj = edgeToFaces.get(ek);
        if (!adj) continue;
        for (const nb of adj) {
          if (faceGroup[nb] === -1 && Vector3.Dot(faceNormals[cur], faceNormals[nb]) > cosThreshold) {
            faceGroup[nb] = gId;
            stack.push(nb);
          }
        }
      }
    }

    if (weightedN.lengthSquared() > 1e-12) {
      weightedN.normalize();
    } else {
      weightedN.copyFrom(faceNormals[f]);
    }
    groupNormals.push(weightedN);
    groupFaces.push(members);
  }

  // Step 4: Compute one shared canonical crest position & smooth normal per sharp vertex
  // so adjacent faces meeting at a sharp edge or corner are 100% watertight with zero gaps.
  const canonGroups = new Map<number, Set<number>>();
  const canonMinEdgeLen = new Map<number, number>();

  for (let f = 0; f < numTris; f++) {
    const gId = faceGroup[f];
    const cVerts = [
      vertToCanon[ind[f * 3]],
      vertToCanon[ind[f * 3 + 1]],
      vertToCanon[ind[f * 3 + 2]],
    ];
    for (let k = 0; k < 3; k++) {
      const ca = cVerts[k];
      const cb = cVerts[(k + 1) % 3];
      if (!canonGroups.has(ca)) canonGroups.set(ca, new Set());
      canonGroups.get(ca)!.add(gId);

      const len = Vector3.Distance(canonPositions[ca], canonPositions[cb]);
      if (len > 1e-6) {
        const prevA = canonMinEdgeLen.get(ca);
        if (prevA === undefined || len < prevA) canonMinEdgeLen.set(ca, len);
        const prevB = canonMinEdgeLen.get(cb);
        if (prevB === undefined || len < prevB) canonMinEdgeLen.set(cb, len);
      }
    }
  }

  const canonSmoothNormal = new Map<number, Vector3>();
  const canonCrestPos = new Map<number, Vector3>();
  const canonEffectiveInset = new Map<number, number>();

  for (const cIdx of sharpCanonVerts) {
    const groups = canonGroups.get(cIdx);
    const avgN = new Vector3(0, 0, 0);
    if (groups) {
      for (const gId of groups) {
        avgN.addInPlace(groupNormals[gId]);
      }
    }
    if (avgN.lengthSquared() > 1e-12) {
      avgN.normalize();
    } else {
      avgN.set(0, 1, 0);
    }
    canonSmoothNormal.set(cIdx, avgN);

    const minLen = canonMinEdgeLen.get(cIdx) ?? width * 3;
    const effInset = Math.min(width, minLen * 0.42);
    canonEffectiveInset.set(cIdx, effInset);
    // Pull the shared crest slightly inward along the outward smooth normal
    canonCrestPos.set(cIdx, canonPositions[cIdx].subtract(avgN.scale(effInset * 0.35)));
  }

  // Step 5: For each planar group g and each sharp canonical vertex cIdx on its perimeter,
  // compute a single shared in-plane inset position innerP(g, cIdx) perpendicular to g's sharp edges.
  const groupInnerPos = new Map<string, Vector3>();
  const makeGroupVertKey = (gId: number, cIdx: number) => `${gId}_${cIdx}`;

  for (let gId = 0; gId < groupFaces.length; gId++) {
    const gNormal = groupNormals[gId];
    // Collect inward unit normals for sharp boundary edges of group gId per canonical vertex
    const vertInwardDirs = new Map<number, Vector3[]>();

    for (const f of groupFaces[gId]) {
      const cVerts = [
        vertToCanon[ind[f * 3]],
        vertToCanon[ind[f * 3 + 1]],
        vertToCanon[ind[f * 3 + 2]],
      ];
      for (let k = 0; k < 3; k++) {
        const ca = cVerts[k];
        const cb = cVerts[(k + 1) % 3];
        const cc = cVerts[(k + 2) % 3];
        const ek = makeEdgeKey(ca, cb);
        if (!sharpEdges.has(ek)) continue;

        const pa = canonPositions[ca];
        const pb = canonPositions[cb];
        const pc = canonPositions[cc];
        const edgeVec = pb.subtract(pa);
        const edgeLen = edgeVec.length();
        if (edgeLen < 1e-8) continue;
        edgeVec.scaleInPlace(1 / edgeLen);

        // Candidate in-plane perpendicular to sharp edge
        const inward = Vector3.Cross(gNormal, edgeVec);
        if (inward.lengthSquared() < 1e-12) continue;
        inward.normalize();
        // Ensure it points toward the interior of triangle (pa, pb, pc)
        if (Vector3.Dot(inward, pc.subtract(pa)) < 0) {
          inward.scaleInPlace(-1);
        }

        if (!vertInwardDirs.has(ca)) vertInwardDirs.set(ca, []);
        if (!vertInwardDirs.has(cb)) vertInwardDirs.set(cb, []);
        vertInwardDirs.get(ca)!.push(inward);
        vertInwardDirs.get(cb)!.push(inward);
      }
    }

    for (const [cIdx, dirs] of vertInwardDirs.entries()) {
      const effInset = canonEffectiveInset.get(cIdx) ?? width;
      const sumDir = new Vector3(0, 0, 0);
      for (const d of dirs) sumDir.addInPlace(d);
      const sumLen = sumDir.length();

      let offset: Vector3;
      if (sumLen > 1e-6) {
        const unitBisector = sumDir.scale(1 / sumLen);
        // Miter scale so perpendicular distance to each sharp edge equals effInset
        const cosHalf = Math.max(0.5, Vector3.Dot(unitBisector, dirs[0]));
        const miterDist = Math.min(effInset / cosHalf, effInset * 1.6);
        offset = unitBisector.scale(miterDist);
      } else {
        offset = new Vector3(0, 0, 0);
      }

      groupInnerPos.set(makeGroupVertKey(gId, cIdx), canonPositions[cIdx].add(offset));
    }
  }

  // Step 6: Emit seamless inset planar faces + fillet strips strictly along sharp edges
  const outPositions: number[] = [];
  const outNormals: number[] = [];
  const outUVs: number[] = [];
  const outColors: number[] = [];
  const outIndices: number[] = [];

  const hasUVs = !!(uvs && uvs.length >= (pos.length / 3) * 2);
  const hasColors = !!(colors && colors.length >= (pos.length / 3) * 4);

  const pushVertex = (
    p: Vector3,
    n: Vector3,
    u: number,
    v: number,
    r: number,
    g: number,
    b: number,
    a: number
  ): number => {
    const idx = outPositions.length / 3;
    outPositions.push(p.x, p.y, p.z);
    outNormals.push(n.x, n.y, n.z);
    if (hasUVs) outUVs.push(u, v);
    if (hasColors) outColors.push(r, g, b, a);
    return idx;
  };

  const getUV = (vi: number): [number, number] =>
    hasUVs ? [uvs![vi * 2], uvs![vi * 2 + 1]] : [0, 0];
  const getCol = (vi: number): [number, number, number, number] =>
    hasColors
      ? [colors![vi * 4], colors![vi * 4 + 1], colors![vi * 4 + 2], colors![vi * 4 + 3]]
      : [1, 1, 1, 1];

  // Interpolate UV at a point `p` in the plane of triangle (p0, p1, p2) via barycentric coordinates
  // so texture mapping remains continuous across coplanar quad diagonals.
  const projectUV = (
    p: Vector3,
    p0: Vector3,
    p1: Vector3,
    p2: Vector3,
    uv0: [number, number],
    uv1: [number, number],
    uv2: [number, number]
  ): [number, number] => {
    if (!hasUVs) return [0, 0];
    const v0 = p1.subtract(p0);
    const v1 = p2.subtract(p0);
    const v2 = p.subtract(p0);
    const d00 = Vector3.Dot(v0, v0);
    const d01 = Vector3.Dot(v0, v1);
    const d11 = Vector3.Dot(v1, v1);
    const d20 = Vector3.Dot(v2, v0);
    const d21 = Vector3.Dot(v2, v1);
    const denom = d00 * d11 - d01 * d01;
    if (Math.abs(denom) < 1e-10) return uv0;
    const bv = (d11 * d20 - d01 * d21) / denom;
    const bw = (d00 * d21 - d01 * d20) / denom;
    const bu = 1 - bv - bw;
    return [
      bu * uv0[0] + bv * uv1[0] + bw * uv2[0],
      bu * uv0[1] + bv * uv1[1] + bw * uv2[1],
    ];
  };

  for (let f = 0; f < numTris; f++) {
    const i0 = ind[f * 3];
    const i1 = ind[f * 3 + 1];
    const i2 = ind[f * 3 + 2];
    const origVerts = [i0, i1, i2];
    const cVerts = [vertToCanon[i0], vertToCanon[i1], vertToCanon[i2]];
    const gId = faceGroup[f];
    const gNormal = groupNormals[gId];

    const p0 = canonPositions[cVerts[0]];
    const p1 = canonPositions[cVerts[1]];
    const p2 = canonPositions[cVerts[2]];
    const uv0 = getUV(i0);
    const uv1 = getUV(i1);
    const uv2 = getUV(i2);
    const origUVs: Array<[number, number]> = [uv0, uv1, uv2];

    // Inner positions for this triangle (coplanar neighbors share exact same innerP)
    const innerPositions: Vector3[] = [0, 1, 2].map((k) => {
      const cIdx = cVerts[k];
      return groupInnerPos.get(makeGroupVertKey(gId, cIdx)) ?? canonPositions[cIdx];
    });
    const innerUVs: Array<[number, number]> = [0, 1, 2].map((k) =>
      innerPositions[k] === canonPositions[cVerts[k]]
        ? origUVs[k]
        : projectUV(innerPositions[k], p0, p1, p2, uv0, uv1, uv2)
    );

    // 1. Emit the flat inner triangle (seamless across coplanar quad diagonals)
    const coreIdx: number[] = [];
    for (let k = 0; k < 3; k++) {
      const [u, v] = innerUVs[k];
      const [r, g, b, a] = getCol(origVerts[k]);
      coreIdx.push(pushVertex(innerPositions[k], gNormal, u, v, r, g, b, a));
    }
    outIndices.push(coreIdx[0], coreIdx[1], coreIdx[2]);

    // 2. Emit smooth fillet strips ONLY along edges that are actually sharp
    for (let k = 0; k < 3; k++) {
      const kNext = (k + 1) % 3;
      const ca = cVerts[k];
      const cb = cVerts[kNext];
      if (!sharpEdges.has(makeEdgeKey(ca, cb))) continue;

      const crestA = canonCrestPos.get(ca) ?? canonPositions[ca];
      const crestB = canonCrestPos.get(cb) ?? canonPositions[cb];
      const innerA = innerPositions[k];
      const innerB = innerPositions[kNext];
      const smoothNA = canonSmoothNormal.get(ca) ?? gNormal;
      const smoothNB = canonSmoothNormal.get(cb) ?? gNormal;
      const effA = canonEffectiveInset.get(ca) ?? width;
      const effB = canonEffectiveInset.get(cb) ?? width;

      const [uCrestA, vCrestA] = origUVs[k];
      const [uCrestB, vCrestB] = origUVs[kNext];
      const [uInnerA, vInnerA] = innerUVs[k];
      const [uInnerB, vInnerB] = innerUVs[kNext];
      const [rA, gA, bA, aA] = getCol(origVerts[k]);
      const [rB, gB, bB, aB] = getCol(origVerts[kNext]);

      // Build `segments + 1` rows from crest (s = 0) to inner flat face (s = segments)
      const rows: Array<[number, number]> = [];
      for (let s = 0; s <= segments; s++) {
        const t = s / segments;
        const nA = Vector3.Lerp(smoothNA, gNormal, t).normalize();
        const nB = Vector3.Lerp(smoothNB, gNormal, t).normalize();
        const liftA = segments > 1 ? Math.sin(t * Math.PI) * effA * 0.16 : 0;
        const liftB = segments > 1 ? Math.sin(t * Math.PI) * effB * 0.16 : 0;

        const posA = Vector3.Lerp(crestA, innerA, t).addInPlace(nA.scale(liftA));
        const posB = Vector3.Lerp(crestB, innerB, t).addInPlace(nB.scale(liftB));
        const uA = uCrestA + (uInnerA - uCrestA) * t;
        const vA = vCrestA + (vInnerA - vCrestA) * t;
        const uB = uCrestB + (uInnerB - uCrestB) * t;
        const vB = vCrestB + (vInnerB - vCrestB) * t;

        const idxA = pushVertex(posA, nA, uA, vA, rA, gA, bA, aA);
        const idxB = pushVertex(posB, nB, uB, vB, rB, gB, bB, aB);
        rows.push([idxA, idxB]);
      }

      for (let s = 0; s < segments; s++) {
        const [o0, o1] = rows[s];
        const [in0, in1] = rows[s + 1];
        outIndices.push(o0, o1, in1);
        outIndices.push(o0, in1, in0);
      }
    }
  }

  return {
    snapshot: {
      positions: outPositions,
      indices: outIndices,
      normals: outNormals,
      uvs: hasUVs ? outUVs : undefined,
      colors: hasColors ? outColors : undefined,
      // Single unified geometry buffer after beveling
      subMeshes: undefined,
    },
    sharpEdgeCount,
  };
}

