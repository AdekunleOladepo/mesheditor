import { Mesh, VertexBuffer, VertexData } from '@babylonjs/core';

export interface VertexBufferFormatSnapshot {
  type: number;
  normalized: boolean;
  stride: number;
  isUpdatable: boolean;
  isInstanced: boolean;
}

export interface VertexAttributeSnapshot {
  buffers: Record<string, number[]>;
  bufferFormats?: Record<string, VertexBufferFormatSnapshot>;
}

export function setVertexBufferData(
  mesh: Mesh,
  kind: string,
  source: VertexBufferFormatSnapshot,
  values: number[],
  stride: number
): void {
  let type = source.type;
  let normalized = source.normalized;
  let data: Float32Array | Uint8Array | Int8Array | Uint16Array | Int16Array | Uint32Array | Int32Array;

  switch (type) {
    case VertexBuffer.BYTE:
      data = Int8Array.from(values, (value) =>
        normalized ? Math.round(Math.max(-1, Math.min(1, value)) * 127) : Math.round(value)
      );
      break;
    case VertexBuffer.UNSIGNED_BYTE:
      data = Uint8Array.from(values, (value) =>
        normalized ? Math.round(Math.max(0, Math.min(1, value)) * 255) : Math.round(value)
      );
      break;
    case VertexBuffer.SHORT:
      data = Int16Array.from(values, (value) =>
        normalized ? Math.round(Math.max(-1, Math.min(1, value)) * 32767) : Math.round(value)
      );
      break;
    case VertexBuffer.UNSIGNED_SHORT:
      data = Uint16Array.from(values, (value) =>
        normalized ? Math.round(Math.max(0, Math.min(1, value)) * 65535) : Math.round(value)
      );
      break;
    case VertexBuffer.INT:
      data = Int32Array.from(values, Math.round);
      break;
    case VertexBuffer.UNSIGNED_INT:
      data = Uint32Array.from(values, Math.round);
      break;
    case VertexBuffer.HALF_FLOAT:
      data = Float32Array.from(values);
      type = VertexBuffer.FLOAT;
      normalized = false;
      break;
    default:
      data = Float32Array.from(values);
      type = VertexBuffer.FLOAT;
      normalized = false;
      break;
  }

  mesh.setVerticesBuffer(
    new VertexBuffer(
      mesh.getEngine(),
      data,
      kind,
      source.isUpdatable,
      false,
      stride,
      source.isInstanced,
      0,
      stride,
      type,
      normalized
    )
  );
}

function createNearestVertexLookup(sourcePositions: number[], vertexCount: number): (x: number, y: number, z: number) => number {
  const axisRanges = [0, 1, 2].map((axis) => {
    let min = Infinity;
    let max = -Infinity;
    for (let vertex = 0; vertex < vertexCount; vertex++) {
      const value = sourcePositions[vertex * 3 + axis];
      min = Math.min(min, value);
      max = Math.max(max, value);
    }
    return max - min;
  });
  const axis = axisRanges.indexOf(Math.max(...axisRanges));
  if (axisRanges[axis] === 0) return () => 0;

  const sortedVertices = Array.from({ length: vertexCount }, (_, index) => index).sort(
    (a, b) => sourcePositions[a * 3 + axis] - sourcePositions[b * 3 + axis]
  );

  return (x, y, z) => {
    const point = [x, y, z];
    let low = 0;
    let high = sortedVertices.length;
    while (low < high) {
      const mid = (low + high) >>> 1;
      if (sourcePositions[sortedVertices[mid] * 3 + axis] < point[axis]) low = mid + 1;
      else high = mid;
    }

    let left = low - 1;
    let right = low;
    let closest = sortedVertices[0];
    let closestDistance = Infinity;
    while (left >= 0 || right < sortedVertices.length) {
      const leftDelta =
        left >= 0
          ? Math.abs(sourcePositions[sortedVertices[left] * 3 + axis] - point[axis])
          : Infinity;
      const rightDelta =
        right < sortedVertices.length
          ? Math.abs(sourcePositions[sortedVertices[right] * 3 + axis] - point[axis])
          : Infinity;
      if (Math.min(leftDelta, rightDelta) ** 2 > closestDistance) break;

      const candidate = leftDelta <= rightDelta ? sortedVertices[left--] : sortedVertices[right++];
      const dx = sourcePositions[candidate * 3] - x;
      const dy = sourcePositions[candidate * 3 + 1] - y;
      const dz = sourcePositions[candidate * 3 + 2] - z;
      const distance = dx * dx + dy * dy + dz * dz;
      if (distance < closestDistance) {
        closest = candidate;
        closestDistance = distance;
        if (distance === 0) break;
      }
    }
    return closest;
  };
}

function positionKey(x: number, y: number, z: number): string {
  return `${x},${y},${z}`;
}

/**
 * Finds, for every current vertex, the pre-edit vertex it most likely came from:
 * 1. the vertex at the same index if it still sits at the same position,
 * 2. otherwise a pre-edit vertex at exactly the same position (vertex reordered),
 * 3. otherwise the vertex at the same index (vertex moved in place),
 * 4. otherwise the nearest pre-edit vertex (vertex newly created).
 */
function mapVerticesToSource(
  positions: ArrayLike<number>,
  vertexCount: number,
  sourcePositions: number[],
  sourceVertexCount: number
): Int32Array {
  const map = new Int32Array(vertexCount);
  let exactLookup: Map<string, number> | null = null;
  let nearestLookup: ((x: number, y: number, z: number) => number) | null = null;

  for (let vertex = 0; vertex < vertexCount; vertex++) {
    const x = positions[vertex * 3];
    const y = positions[vertex * 3 + 1];
    const z = positions[vertex * 3 + 2];

    if (
      vertex < sourceVertexCount &&
      sourcePositions[vertex * 3] === x &&
      sourcePositions[vertex * 3 + 1] === y &&
      sourcePositions[vertex * 3 + 2] === z
    ) {
      map[vertex] = vertex;
      continue;
    }

    if (!exactLookup) {
      exactLookup = new Map();
      for (let source = 0; source < sourceVertexCount; source++) {
        const key = positionKey(
          sourcePositions[source * 3],
          sourcePositions[source * 3 + 1],
          sourcePositions[source * 3 + 2]
        );
        if (!exactLookup.has(key)) exactLookup.set(key, source);
      }
    }
    const exact = exactLookup.get(positionKey(x, y, z));
    if (exact !== undefined) {
      map[vertex] = exact;
      continue;
    }

    if (vertex < sourceVertexCount) {
      map[vertex] = vertex;
      continue;
    }

    if (!nearestLookup) nearestLookup = createNearestVertexLookup(sourcePositions, sourceVertexCount);
    map[vertex] = nearestLookup(x, y, z);
  }
  return map;
}

export function ensureVertexAttributesMatchPositions(
  mesh: Mesh,
  sourceSnapshot: VertexAttributeSnapshot,
  forceFromSource: boolean = false
): void {
  const sourceBuffers = sourceSnapshot.buffers;
  const positions = mesh.getVerticesData(VertexBuffer.PositionKind);
  const sourcePositions = sourceBuffers[VertexBuffer.PositionKind];
  if (!positions || positions.length % 3 !== 0 || !sourcePositions) return;

  const vertexCount = positions.length / 3;
  const sourceVertexCount = Math.floor(sourcePositions.length / 3);
  if (sourceVertexCount === 0) return;

  // Maps each current vertex to the pre-edit vertex it was derived from. Built lazily, so
  // meshes whose attribute streams are already complete pay nothing.
  let sourceVertexMap: Int32Array | null = null;
  const getSourceVertexMap = (): Int32Array => {
    if (!sourceVertexMap) {
      sourceVertexMap = mapVerticesToSource(positions, vertexCount, sourcePositions, sourceVertexCount);
    }
    return sourceVertexMap;
  };

  const kinds = new Set([
    ...mesh.getVerticesDataKinds(),
    ...Object.keys(sourceBuffers),
    ...Object.keys(sourceSnapshot.bufferFormats || {}),
  ]);
  for (const kind of kinds) {
    if (kind === VertexBuffer.PositionKind) continue;
    const buffer = mesh.getVertexBuffer(kind);
    const sourceFormat = sourceSnapshot.bufferFormats?.[kind];
    const format =
      sourceFormat ||
      (buffer
        ? {
            type: buffer.type,
            normalized: buffer.normalized,
            stride: buffer.getSize(),
            isUpdatable: buffer.isUpdatable(),
            isInstanced: buffer.getIsInstanced(),
          }
        : undefined);
    if (!format || format.isInstanced || buffer?.getIsInstanced()) continue;
    const stride = format.stride || buffer?.getSize() || 0;
    if (stride <= 0) continue;

    let currentValues: number[] | null = null;
    try {
      const data = buffer ? mesh.getVerticesData(kind) : null;
      if (data) currentValues = Array.from(data);
    } catch {
      // Rebuild this stream from the pre-edit snapshot below.
    }
    const expectedLength = vertexCount * stride;
    const formatMismatch =
      !!buffer &&
      !!sourceFormat &&
      (buffer.type !== sourceFormat.type ||
        buffer.normalized !== sourceFormat.normalized ||
        buffer.getSize() !== sourceFormat.stride);
    if (!forceFromSource && currentValues?.length === expectedLength && !formatMismatch) continue;

    // A stream whose length no longer matches the vertex count is stale: its entries are
    // ordered like the pre-edit vertices, so it is rebuilt from the snapshot by vertex identity
    // instead of being reused by index.
    const sourceValues = sourceBuffers[kind] || [];
    const availableSourceVertices = Math.floor(sourceValues.length / stride);
    const sourceMap = getSourceVertexMap();
    const values: number[] = [];

    for (let vertex = 0; vertex < vertexCount; vertex++) {
      const sourceVertex = sourceMap[vertex];
      if (sourceVertex < availableSourceVertices) {
        values.push(...sourceValues.slice(sourceVertex * stride, (sourceVertex + 1) * stride));
      } else {
        const defaults = new Array<number>(stride).fill(0);
        if (kind === VertexBuffer.MatricesWeightsKind) defaults[0] = 1;
        values.push(...defaults);
      }
    }

    setVertexBufferData(mesh, kind, format, values, stride);
  }
}

interface MergeAttributeSpec {
  kind: string;
  stride: number;
}

const MERGE_ATTRIBUTE_SPECS: readonly MergeAttributeSpec[] = [
  { kind: VertexBuffer.NormalKind, stride: 3 },
  { kind: VertexBuffer.TangentKind, stride: 4 },
  { kind: VertexBuffer.UVKind, stride: 2 },
  { kind: VertexBuffer.UV2Kind, stride: 2 },
  { kind: VertexBuffer.UV3Kind, stride: 2 },
  { kind: VertexBuffer.UV4Kind, stride: 2 },
  { kind: VertexBuffer.UV5Kind, stride: 2 },
  { kind: VertexBuffer.UV6Kind, stride: 2 },
  { kind: VertexBuffer.ColorKind, stride: 4 },
  { kind: VertexBuffer.MatricesIndicesKind, stride: 4 },
  { kind: VertexBuffer.MatricesWeightsKind, stride: 4 },
  { kind: VertexBuffer.MatricesIndicesExtraKind, stride: 4 },
  { kind: VertexBuffer.MatricesWeightsExtraKind, stride: 4 },
];

function hasValidMergeAttribute(mesh: Mesh, kind: string, stride: number, vertexCount: number): boolean {
  if (!mesh.isVerticesDataPresent(kind)) return false;
  const data = mesh.getVerticesData(kind);
  if (!data || data.length === 0) return false;
  if (kind === VertexBuffer.ColorKind) {
    const vbSize = mesh.getVertexBuffer(kind)?.getSize() ?? stride;
    return (vbSize === 3 || vbSize === 4) && data.length === vertexCount * vbSize;
  }
  return data.length === vertexCount * stride;
}

function createDefaultMergeAttribute(
  mesh: Mesh,
  kind: string,
  stride: number,
  vertexCount: number,
  positions: ArrayLike<number>
): Float32Array {
  if (kind === VertexBuffer.NormalKind) {
    const indices = mesh.getIndices();
    if (indices && indices.length > 0) {
      const computed: number[] = [];
      VertexData.ComputeNormals(positions, indices, computed);
      if (computed.length === vertexCount * 3) {
        return Float32Array.from(computed);
      }
    }
    const normals = new Float32Array(vertexCount * 3);
    for (let i = 1; i < normals.length; i += 3) {
      normals[i] = 1;
    }
    return normals;
  }

  if (kind === VertexBuffer.TangentKind) {
    const tangents = new Float32Array(vertexCount * 4);
    for (let i = 0; i < tangents.length; i += 4) {
      tangents[i] = 1;
      tangents[i + 3] = 1;
    }
    return tangents;
  }

  if (kind === VertexBuffer.ColorKind) {
    const colors = new Float32Array(vertexCount * 4);
    colors.fill(1);
    return colors;
  }

  if (kind === VertexBuffer.MatricesWeightsKind) {
    const weights = new Float32Array(vertexCount * 4);
    for (let i = 0; i < weights.length; i += 4) {
      weights[i] = 1;
    }
    return weights;
  }

  return new Float32Array(vertexCount * stride);
}

/**
 * Ensures all meshes passed to `Mesh.MergeMeshes` share the exact same set of
 * vertex buffer attributes checked by Babylon's `VertexData.merge` so merging
 * heterogeneous meshes (e.g. with/without UVs, tangents, vertex colors, UV2+,
 * or skinning attributes) never fails with an attribute mismatch error.
 */
export function normalizeMeshesForMerge(
  meshes: ReadonlyArray<Mesh | null | undefined>,
  options: { ensureNormals?: boolean } = {}
): void {
  const valid: Array<{ mesh: Mesh; positions: ArrayLike<number>; vertexCount: number }> = [];
  for (const mesh of meshes) {
    if (!mesh || !(mesh instanceof Mesh) || mesh.isDisposed()) continue;
    if (!mesh.isVerticesDataPresent(VertexBuffer.PositionKind)) continue;
    const positions = mesh.getVerticesData(VertexBuffer.PositionKind);
    if (!positions || positions.length < 3 || positions.length % 3 !== 0) continue;
    valid.push({ mesh, positions, vertexCount: positions.length / 3 });
  }

  if (valid.length === 0) return;
  if (valid.length === 1 && !options.ensureNormals) return;

  const validKindsPerMesh = valid.map(({ mesh, vertexCount }) => {
    const kinds = new Set<string>();
    for (const spec of MERGE_ATTRIBUTE_SPECS) {
      if (hasValidMergeAttribute(mesh, spec.kind, spec.stride, vertexCount)) {
        kinds.add(spec.kind);
      }
    }
    return kinds;
  });

  const requiredKinds = new Set<string>();
  if (options.ensureNormals) {
    requiredKinds.add(VertexBuffer.NormalKind);
  }
  for (const kinds of validKindsPerMesh) {
    for (const kind of kinds) {
      requiredKinds.add(kind);
    }
  }

  for (let i = 0; i < valid.length; i++) {
    const { mesh, positions, vertexCount } = valid[i];
    const present = validKindsPerMesh[i];
    let madeUnique = false;
    const ensureUniqueGeometry = () => {
      if (!madeUnique && mesh.geometry && mesh.geometry.meshes.length > 1) {
        mesh.makeGeometryUnique();
        madeUnique = true;
      }
    };

    for (const spec of MERGE_ATTRIBUTE_SPECS) {
      if (requiredKinds.has(spec.kind)) {
        if (!present.has(spec.kind)) {
          ensureUniqueGeometry();
          const data = createDefaultMergeAttribute(
            mesh,
            spec.kind,
            spec.stride,
            vertexCount,
            positions
          );
          mesh.setVerticesData(spec.kind, data, false, spec.stride);
        }
      } else if (mesh.isVerticesDataPresent(spec.kind)) {
        // Remove invalid/empty stale vertex buffer so VertexData.ExtractFromMesh won't trip on it.
        ensureUniqueGeometry();
        mesh.removeVerticesData(spec.kind);
      }
    }
  }
}
