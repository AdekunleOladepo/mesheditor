import { BaseTexture, Material, Mesh, MultiMaterial, Vector3, VertexBuffer } from '@babylonjs/core';
import { detectZFighting, ZFightingReport } from '../geometry/zFightingDetector';
import type { MeshEditorService } from '../MeshEditorService';
import {
  GAME_READINESS_PROFILES,
  GameReadinessProfile,
  GameReadinessProfileId,
  GameReadinessReport,
  GameReadinessStats,
  ReadinessCheckItem,
} from './GameReadinessTypes';

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

function isPowerOfTwo(n: number): boolean {
  return n > 0 && (n & (n - 1)) === 0;
}

function collectMaterialTextures(mat: Material): BaseTexture[] {
  const textures: BaseTexture[] = [];
  const seen = new Set<number>();
  const add = (tex: any) => {
    if (tex && typeof tex === 'object' && typeof tex.uniqueId === 'number' && !seen.has(tex.uniqueId)) {
      seen.add(tex.uniqueId);
      textures.push(tex as BaseTexture);
    }
  };

  if (mat instanceof MultiMaterial) {
    for (const sub of mat.subMaterials || []) {
      if (sub) {
        for (const t of collectMaterialTextures(sub)) add(t);
      }
    }
    return textures;
  }

  const anyMat = mat as any;
  const slots = [
    'albedoTexture',
    'diffuseTexture',
    'bumpTexture',
    'metallicTexture',
    'ambientTexture',
    'emissiveTexture',
    'opacityTexture',
    'microSurfaceTexture',
    'reflectivityTexture',
  ];
  for (const slot of slots) {
    if (anyMat[slot]) add(anyMat[slot]);
  }
  return textures;
}

/**
 * Inspects a single mesh's index/position buffers for degenerate triangles and non-manifold edges
 * (edges shared by more than 2 triangles).
 */
function inspectMeshTopology(mesh: Mesh): {
  triangles: number;
  degenerateTriangles: number;
  nonManifoldEdges: number;
  hasMissingOrInvalidNormals: boolean;
} {
  const positions = mesh.getVerticesData(VertexBuffer.PositionKind);
  if (!positions || positions.length < 9) {
    return { triangles: 0, degenerateTriangles: 0, nonManifoldEdges: 0, hasMissingOrInvalidNormals: false };
  }

  const indices = mesh.getIndices();
  const vertCount = Math.floor(positions.length / 3);
  const triCount = indices && indices.length >= 3 ? Math.floor(indices.length / 3) : Math.floor(vertCount / 3);

  let degenerateTriangles = 0;
  const edgeUseCount = new Map<string, number>();
  // Quantize vertex position key so welded/unwelded topological edges are detected reliably
  const posKey = (vi: number): string => {
    const o = vi * 3;
    return `${Math.round(positions[o] * 1000)}_${Math.round(positions[o + 1] * 1000)}_${Math.round(positions[o + 2] * 1000)}`;
  };
  const edgeKey = (ka: string, kb: string): string => (ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`);

  // Cap edge analysis on very dense meshes to keep audit instant (< 50ms)
  const checkEdges = triCount <= 35000;

  for (let t = 0; t < triCount; t++) {
    const i0 = indices ? indices[t * 3] : t * 3;
    const i1 = indices ? indices[t * 3 + 1] : t * 3 + 1;
    const i2 = indices ? indices[t * 3 + 2] : t * 3 + 2;

    if (i0 === i1 || i1 === i2 || i2 === i0 || i0 >= vertCount || i1 >= vertCount || i2 >= vertCount) {
      degenerateTriangles++;
      continue;
    }

    const ax = positions[i0 * 3];
    const ay = positions[i0 * 3 + 1];
    const az = positions[i0 * 3 + 2];
    const bx = positions[i1 * 3];
    const by = positions[i1 * 3 + 1];
    const bz = positions[i1 * 3 + 2];
    const cx = positions[i2 * 3];
    const cy = positions[i2 * 3 + 1];
    const cz = positions[i2 * 3 + 2];

    const abx = bx - ax;
    const aby = by - ay;
    const abz = bz - az;
    const acx = cx - ax;
    const acy = cy - ay;
    const acz = cz - az;
    const nx = aby * acz - abz * acy;
    const ny = abz * acx - abx * acz;
    const nz = abx * acy - aby * acx;
    const area2Sq = nx * nx + ny * ny + nz * nz;
    if (!Number.isFinite(area2Sq) || area2Sq < 1e-14) {
      degenerateTriangles++;
      continue;
    }

    if (checkEdges) {
      const k0 = posKey(i0);
      const k1 = posKey(i1);
      const k2 = posKey(i2);
      for (const ek of [edgeKey(k0, k1), edgeKey(k1, k2), edgeKey(k2, k0)]) {
        edgeUseCount.set(ek, (edgeUseCount.get(ek) || 0) + 1);
      }
    }
  }

  let nonManifoldEdges = 0;
  if (checkEdges) {
    for (const count of edgeUseCount.values()) {
      if (count > 2) nonManifoldEdges++;
    }
  }

  const normals = mesh.getVerticesData(VertexBuffer.NormalKind);
  let hasMissingOrInvalidNormals = !normals || normals.length < positions.length;
  if (!hasMissingOrInvalidNormals && normals) {
    const step = Math.max(3, Math.floor(normals.length / 300) * 3);
    for (let i = 0; i + 2 < normals.length; i += step) {
      const lenSq = normals[i] * normals[i] + normals[i + 1] * normals[i + 1] + normals[i + 2] * normals[i + 2];
      if (!Number.isFinite(lenSq) || lenSq < 1e-4) {
        hasMissingOrInvalidNormals = true;
        break;
      }
    }
  }

  return {
    triangles: triCount,
    degenerateTriangles,
    nonManifoldEdges,
    hasMissingOrInvalidNormals,
  };
}

/**
 * Runs a complete deterministic Game-Readiness audit across all active user meshes in the scene.
 */
export function analyzeGameReadiness(
  service: MeshEditorService,
  profileId: GameReadinessProfileId = 'indie_pc',
  options: { checkZFighting?: boolean } = {}
): GameReadinessReport {
  const profile: GameReadinessProfile = GAME_READINESS_PROFILES[profileId] || GAME_READINESS_PROFILES.indie_pc;
  const meshes = service.importedMeshes.filter(
    (m): m is Mesh =>
      !!m &&
      m instanceof Mesh &&
      !m.isDisposed() &&
      !service.isEditorHelper(m) &&
      !service.isGizmoMesh(m) &&
      m.getTotalVertices() > 0
  );

  if (meshes.length === 0) {
    const emptyStats: GameReadinessStats = {
      meshCount: 0,
      totalTriangles: 0,
      totalVertices: 0,
      drawCalls: 0,
      uniqueMaterialCount: 0,
      textureCount: 0,
      maxTextureDimension: 0,
      estimatedVramMB: 0,
      boundsWidth: 0,
      boundsHeight: 0,
      boundsDepth: 0,
      bottomY: 0,
      centerX: 0,
      centerZ: 0,
      degenerateTriangles: 0,
      nonManifoldEdges: 0,
      meshesWithoutUVs: 0,
      meshesWithNegativeScale: 0,
      mergeableSameMaterialGroups: 0,
      zFightingIssues: 0,
    };
    return {
      profile,
      score: 0,
      grade: 'F',
      stats: emptyStats,
      checks: [
        {
          id: 'empty_scene',
          category: 'hygiene',
          title: 'No Meshes in Scene',
          status: 'warning',
          summary: 'Create, import, or generate a 3D model to run a Game-Readiness audit.',
          affectedMeshes: [],
        },
      ],
      zFightingReport: null,
      timestamp: Date.now(),
    };
  }

  let totalTriangles = 0;
  let totalVertices = 0;
  let drawCalls = 0;
  let degenerateTriangles = 0;
  let nonManifoldEdges = 0;

  const uniqueMaterials = new Map<number, Material>();
  const materialToMeshes = new Map<number, Mesh[]>();
  const uniqueTextures = new Map<number, BaseTexture>();

  const meshesWithoutUVs: string[] = [];
  const meshesWithBadNormals: string[] = [];
  const meshesWithDegenerates: string[] = [];
  const meshesWithNonManifold: string[] = [];
  const meshesWithNegativeScale: string[] = [];
  const meshesWithoutMaterial: string[] = [];
  const duplicateNames = new Set<string>();
  const seenNames = new Set<string>();

  let min = new Vector3(Infinity, Infinity, Infinity);
  let max = new Vector3(-Infinity, -Infinity, -Infinity);

  for (const mesh of meshes) {
    const name = mesh.name || `mesh_${mesh.uniqueId}`;
    if (seenNames.has(name)) {
      duplicateNames.add(name);
    }
    seenNames.add(name);

    mesh.computeWorldMatrix(true);
    mesh.refreshBoundingInfo({});
    const bb = mesh.getBoundingInfo()?.boundingBox;
    if (bb && Number.isFinite(bb.minimumWorld.x) && Number.isFinite(bb.maximumWorld.x)) {
      min = Vector3.Minimize(min, bb.minimumWorld);
      max = Vector3.Maximize(max, bb.maximumWorld);
    }

    totalVertices += mesh.getTotalVertices();
    drawCalls += Math.max(1, mesh.subMeshes ? mesh.subMeshes.length : 1);

    // Negative scaling check (effective world determinant < 0 flips face winding in engines)
    const det = mesh.getWorldMatrix().determinant();
    if (Number.isFinite(det) && det < -1e-6) {
      meshesWithNegativeScale.push(name);
    }

    // UV check
    const uvs = mesh.getVerticesData(VertexBuffer.UVKind);
    if (!uvs || uvs.length < 2) {
      meshesWithoutUVs.push(name);
    }

    // Topology & normals
    const topo = inspectMeshTopology(mesh);
    totalTriangles += topo.triangles;
    degenerateTriangles += topo.degenerateTriangles;
    nonManifoldEdges += topo.nonManifoldEdges;
    if (topo.degenerateTriangles > 0) meshesWithDegenerates.push(name);
    if (topo.nonManifoldEdges > 0) meshesWithNonManifold.push(name);
    if (topo.hasMissingOrInvalidNormals) meshesWithBadNormals.push(name);

    // Materials & textures
    const mat = mesh.material;
    if (!mat) {
      meshesWithoutMaterial.push(name);
    } else {
      uniqueMaterials.set(mat.uniqueId, mat);
      if (!(mat instanceof MultiMaterial) && !mesh.skeleton) {
        const list = materialToMeshes.get(mat.uniqueId) || [];
        list.push(mesh);
        materialToMeshes.set(mat.uniqueId, list);
      }
      for (const tex of collectMaterialTextures(mat)) {
        uniqueTextures.set(tex.uniqueId, tex);
      }
    }
  }

  // Texture resolution & VRAM calculation (RGBA8 + 1.33x mipmap chain estimate)
  let maxTextureDimension = 0;
  let estimatedVramBytes = 0;
  const oversizedTextures: string[] = [];
  const npotTextures: string[] = [];

  for (const tex of uniqueTextures.values()) {
    const size = typeof tex.getSize === 'function' ? tex.getSize() : { width: 0, height: 0 };
    const w = Math.max(0, Math.round(size?.width || 0));
    const h = Math.max(0, Math.round(size?.height || 0));
    const maxDim = Math.max(w, h);
    if (maxDim > maxTextureDimension) maxTextureDimension = maxDim;
    if (w > 0 && h > 0) {
      estimatedVramBytes += w * h * 4 * 1.333;
      if (maxDim > profile.maxTextureSize) {
        oversizedTextures.push(`${tex.name || 'texture'} (${w}×${h})`);
      }
      if (!isPowerOfTwo(w) || !isPowerOfTwo(h)) {
        npotTextures.push(`${tex.name || 'texture'} (${w}×${h})`);
      }
    }
  }
  const estimatedVramMB = round2(estimatedVramBytes / (1024 * 1024));

  const mergeableGroups = Array.from(materialToMeshes.values()).filter((list) => list.length > 1);
  const mergeableMeshNames = mergeableGroups.flatMap((g) => g.map((m) => m.name));

  // Bounds & grounding
  const boundsWidth = Number.isFinite(min.x) ? round3(max.x - min.x) : 0;
  const boundsHeight = Number.isFinite(min.y) ? round3(max.y - min.y) : 0;
  const boundsDepth = Number.isFinite(min.z) ? round3(max.z - min.z) : 0;
  const bottomY = Number.isFinite(min.y) ? round3(min.y) : 0;
  const centerX = Number.isFinite(min.x) ? round3((min.x + max.x) * 0.5) : 0;
  const centerZ = Number.isFinite(min.z) ? round3((min.z + max.z) * 0.5) : 0;

  // Optional Z-fighting check (fast enough for typical game assets)
  let zFightingReport: ZFightingReport | null = null;
  if (options.checkZFighting !== false && totalTriangles <= 80000) {
    try {
      zFightingReport = detectZFighting(meshes);
    } catch {
      zFightingReport = null;
    }
  }
  const zFightingIssues = zFightingReport?.issueCount || 0;

  const stats: GameReadinessStats = {
    meshCount: meshes.length,
    totalTriangles,
    totalVertices,
    drawCalls,
    uniqueMaterialCount: uniqueMaterials.size,
    textureCount: uniqueTextures.size,
    maxTextureDimension,
    estimatedVramMB,
    boundsWidth,
    boundsHeight,
    boundsDepth,
    bottomY,
    centerX,
    centerZ,
    degenerateTriangles,
    nonManifoldEdges,
    meshesWithoutUVs: meshesWithoutUVs.length,
    meshesWithNegativeScale: meshesWithNegativeScale.length,
    mergeableSameMaterialGroups: mergeableGroups.length,
    zFightingIssues,
  };

  // Build check items & compute weighted score
  const checks: ReadinessCheckItem[] = [];
  let penalty = 0;

  // 1. Triangle Budget
  if (totalTriangles > profile.maxTriangles) {
    penalty += 22;
    checks.push({
      id: 'triangle_budget',
      category: 'budget',
      title: 'Triangle Budget Exceeded',
      status: 'error',
      summary: `${totalTriangles.toLocaleString()} triangles exceeds the ${profile.name} budget of ${profile.maxTriangles.toLocaleString()}.`,
      details: 'High polygon counts hurt frame rate on target hardware. Decimate geometry to fit the budget.',
      affectedMeshes: meshes.map((m) => m.name),
      metricValue: `${totalTriangles.toLocaleString()} tris`,
      metricLimit: `≤ ${profile.maxTriangles.toLocaleString()}`,
      autoFixId: 'decimate_to_budget',
      autoFixLabel: `Decimate to ~${profile.maxTriangles.toLocaleString()} Tris`,
    });
  } else if (totalTriangles > profile.warnTriangles) {
    penalty += 8;
    checks.push({
      id: 'triangle_budget',
      category: 'budget',
      title: 'Triangle Count Near Limit',
      status: 'warning',
      summary: `${totalTriangles.toLocaleString()} triangles is approaching the ${profile.maxTriangles.toLocaleString()} limit for ${profile.name}.`,
      affectedMeshes: meshes.map((m) => m.name),
      metricValue: `${totalTriangles.toLocaleString()} tris`,
      metricLimit: `≤ ${profile.maxTriangles.toLocaleString()}`,
      autoFixId: 'decimate_to_budget',
      autoFixLabel: 'Decimate Geometry',
    });
  } else {
    checks.push({
      id: 'triangle_budget',
      category: 'budget',
      title: 'Triangle Budget',
      status: 'pass',
      summary: `${totalTriangles.toLocaleString()} triangles fits well within ${profile.name} (${profile.maxTriangles.toLocaleString()} max).`,
      affectedMeshes: [],
      metricValue: `${totalTriangles.toLocaleString()} tris`,
      metricLimit: `≤ ${profile.maxTriangles.toLocaleString()}`,
    });
  }

  // 2. Draw Calls & Batching
  if (drawCalls > profile.maxDrawCalls) {
    penalty += 16;
    checks.push({
      id: 'draw_calls',
      category: 'materials',
      title: 'High Draw Call Count',
      status: 'error',
      summary: `${drawCalls} draw calls exceeds ${profile.name} budget (${profile.maxDrawCalls} max).`,
      details:
        mergeableGroups.length > 0
          ? `${mergeableGroups.length} material group(s) have multiple static meshes that can be merged immediately.`
          : 'Consider combining materials or baking into a shared texture atlas.',
      affectedMeshes: mergeableMeshNames.length > 0 ? mergeableMeshNames : meshes.map((m) => m.name),
      metricValue: `${drawCalls} calls`,
      metricLimit: `≤ ${profile.maxDrawCalls}`,
      autoFixId: mergeableGroups.length > 0 ? 'merge_same_material_meshes' : undefined,
      autoFixLabel: mergeableGroups.length > 0 ? 'Merge Same-Material Meshes' : undefined,
      aiFixPrompt:
        mergeableGroups.length === 0
          ? `Consolidate materials and merge compatible static parts in this scene so draw calls drop below ${profile.maxDrawCalls} while preserving visual appearance.`
          : undefined,
    });
  } else if (drawCalls > profile.warnDrawCalls) {
    penalty += 6;
    checks.push({
      id: 'draw_calls',
      category: 'materials',
      title: 'Moderate Draw Calls',
      status: 'warning',
      summary: `${drawCalls} draw calls across ${uniqueMaterials.size} material(s).`,
      details:
        mergeableGroups.length > 0
          ? `${mergeableGroups.length} group(s) share identical materials and can be merged to cut draw calls.`
          : undefined,
      affectedMeshes: mergeableMeshNames,
      metricValue: `${drawCalls} calls`,
      metricLimit: `≤ ${profile.maxDrawCalls}`,
      autoFixId: mergeableGroups.length > 0 ? 'merge_same_material_meshes' : undefined,
      autoFixLabel: mergeableGroups.length > 0 ? 'Merge Same-Material Meshes' : undefined,
    });
  } else {
    checks.push({
      id: 'draw_calls',
      category: 'materials',
      title: 'Draw Calls & Materials',
      status: 'pass',
      summary: `${drawCalls} draw call(s) and ${uniqueMaterials.size} unique material(s) within budget.`,
      affectedMeshes: [],
      metricValue: `${drawCalls} calls`,
      metricLimit: `≤ ${profile.maxDrawCalls}`,
    });
  }

  // 3. Textures & GPU VRAM
  if (oversizedTextures.length > 0 || estimatedVramMB > profile.maxVramMB) {
    penalty += 14;
    checks.push({
      id: 'textures_vram',
      category: 'uv_textures',
      title: 'Texture Size / VRAM Budget',
      status: 'error',
      summary:
        oversizedTextures.length > 0
          ? `${oversizedTextures.length} texture(s) exceed ${profile.maxTextureSize}px max (est. ${estimatedVramMB} MB VRAM).`
          : `Estimated texture VRAM (${estimatedVramMB} MB) exceeds ${profile.maxVramMB} MB budget.`,
      details: oversizedTextures.slice(0, 5).join(', '),
      affectedMeshes: [],
      metricValue: `${maxTextureDimension}px / ${estimatedVramMB} MB`,
      metricLimit: `≤ ${profile.maxTextureSize}px / ${profile.maxVramMB} MB`,
      autoFixId: 'optimize_textures_webp',
      autoFixLabel: `Optimize & Resize ≤ ${profile.maxTextureSize}px`,
    });
  } else if (npotTextures.length > 0) {
    penalty += 4;
    checks.push({
      id: 'textures_vram',
      category: 'uv_textures',
      title: 'Non-Power-of-Two Textures',
      status: 'warning',
      summary: `${npotTextures.length} texture(s) use non-power-of-two dimensions (hurts mipmapping & GPU compression).`,
      details: npotTextures.slice(0, 5).join(', '),
      affectedMeshes: [],
      metricValue: `${uniqueTextures.size} tex / ${estimatedVramMB} MB`,
      metricLimit: `POT ≤ ${profile.maxTextureSize}px`,
      autoFixId: 'optimize_textures_webp',
      autoFixLabel: 'Optimize Textures (WebP)',
    });
  } else {
    checks.push({
      id: 'textures_vram',
      category: 'uv_textures',
      title: 'Textures & VRAM',
      status: 'pass',
      summary:
        uniqueTextures.size === 0
          ? 'No bitmap textures used (0 MB texture VRAM).'
          : `${uniqueTextures.size} texture(s), max ${maxTextureDimension}px, est. ${estimatedVramMB} MB VRAM.`,
      affectedMeshes: [],
      metricValue: `${estimatedVramMB} MB`,
      metricLimit: `≤ ${profile.maxVramMB} MB`,
    });
  }

  // 4. UV Coordinates
  if (meshesWithoutUVs.length > 0) {
    penalty += 12;
    checks.push({
      id: 'uv_coordinates',
      category: 'uv_textures',
      title: 'Missing UV Coordinates',
      status: 'error',
      summary: `${meshesWithoutUVs.length} mesh(es) have no UV coordinates (textures, lightmaps, and normal maps will not render properly).`,
      details: meshesWithoutUVs.slice(0, 6).join(', '),
      affectedMeshes: meshesWithoutUVs,
      metricValue: `${meshesWithoutUVs.length} missing`,
      metricLimit: '0 missing',
      autoFixId: 'fix_missing_uvs',
      autoFixLabel: 'Auto-Generate UVs',
    });
  } else {
    checks.push({
      id: 'uv_coordinates',
      category: 'uv_textures',
      title: 'UV Coordinates',
      status: 'pass',
      summary: `All ${meshes.length} mesh(es) contain valid UV channels.`,
      affectedMeshes: [],
      metricValue: '100% covered',
      metricLimit: '100%',
    });
  }

  // 5. Pivot Grounding & Real-World Scale
  const maxSpan = Math.max(boundsWidth, boundsHeight, boundsDepth);
  const offGround = Math.abs(bottomY) > 0.03;
  const offCenterXZ = Math.hypot(centerX, centerZ) > Math.max(0.25, maxSpan * 0.25);
  const extremeScale = maxSpan > 0 && (maxSpan < 0.05 || maxSpan > 250);

  if (offGround || offCenterXZ || extremeScale) {
    penalty += offGround && extremeScale ? 12 : 7;
    const reasons: string[] = [];
    if (offGround) reasons.push(`bottom sits at Y=${bottomY}m instead of Y=0`);
    if (offCenterXZ) reasons.push(`horizontal center is offset at (${centerX}, ${centerZ})`);
    if (extremeScale) reasons.push(`unusual real-world span (${boundsWidth}×${boundsHeight}×${boundsDepth}m)`);

    checks.push({
      id: 'pivot_grounding',
      category: 'transform',
      title: 'Pivot Grounding & Scale',
      status: extremeScale ? 'error' : 'warning',
      summary: `Asset placement issue: ${reasons.join('; ')}.`,
      details: `Measured dimensions: ${boundsWidth}m W × ${boundsHeight}m H × ${boundsDepth}m D.`,
      affectedMeshes: meshes.map((m) => m.name),
      metricValue: `Y₀=${bottomY}m`,
      metricLimit: 'Y₀≈0m, centered',
      autoFixId: 'center_pivot_bottom',
      autoFixLabel: 'Ground & Center at Origin',
    });
  } else {
    checks.push({
      id: 'pivot_grounding',
      category: 'transform',
      title: 'Pivot Grounding & Scale',
      status: 'pass',
      summary: `Grounded cleanly at origin (${boundsWidth}×${boundsHeight}×${boundsDepth}m).`,
      affectedMeshes: [],
      metricValue: `${boundsWidth}×${boundsHeight}×${boundsDepth}m`,
      metricLimit: 'Grounded at Y=0',
    });
  }

  // 6. Negative Scale Transforms
  if (meshesWithNegativeScale.length > 0) {
    penalty += 12;
    checks.push({
      id: 'negative_scale',
      category: 'transform',
      title: 'Negative Scale Detected',
      status: 'error',
      summary: `${meshesWithNegativeScale.length} mesh(es) have negative world scaling, which inverts face culling in Unity/Unreal/Godot.`,
      details: meshesWithNegativeScale.slice(0, 6).join(', '),
      affectedMeshes: meshesWithNegativeScale,
      metricValue: `${meshesWithNegativeScale.length} mesh(es)`,
      metricLimit: '0',
      autoFixId: 'fix_negative_scale',
      autoFixLabel: 'Bake & Fix Negative Scale',
    });
  }

  // 7. Geometry Health (Degenerate faces & Non-manifold edges)
  if (degenerateTriangles > 0 || nonManifoldEdges > 0) {
    penalty += degenerateTriangles > 20 || nonManifoldEdges > 20 ? 12 : 6;
    const parts: string[] = [];
    if (degenerateTriangles > 0) parts.push(`${degenerateTriangles} degenerate triangle(s)`);
    if (nonManifoldEdges > 0) parts.push(`${nonManifoldEdges} non-manifold edge(s)`);
    checks.push({
      id: 'geometry_health',
      category: 'geometry',
      title: 'Mesh Topology Cleanup Needed',
      status: degenerateTriangles > 20 ? 'error' : 'warning',
      summary: `Detected ${parts.join(' and ')}.`,
      affectedMeshes: Array.from(new Set([...meshesWithDegenerates, ...meshesWithNonManifold])),
      metricValue: `${degenerateTriangles} degen / ${nonManifoldEdges} non-manif`,
      metricLimit: '0 issues',
      autoFixId: 'weld_and_clean_geometry',
      autoFixLabel: 'Weld & Clean Geometry',
    });
  } else {
    checks.push({
      id: 'geometry_health',
      category: 'geometry',
      title: 'Topology Health',
      status: 'pass',
      summary: 'No degenerate triangles or non-manifold edges detected.',
      affectedMeshes: [],
      metricValue: 'Clean',
      metricLimit: '0 issues',
    });
  }

  // 8. Normals Check
  if (meshesWithBadNormals.length > 0) {
    penalty += 10;
    checks.push({
      id: 'normals_health',
      category: 'geometry',
      title: 'Missing or Invalid Normals',
      status: 'error',
      summary: `${meshesWithBadNormals.length} mesh(es) have missing or zero-length vertex normals.`,
      details: meshesWithBadNormals.slice(0, 6).join(', '),
      affectedMeshes: meshesWithBadNormals,
      metricValue: `${meshesWithBadNormals.length} mesh(es)`,
      metricLimit: '0',
      autoFixId: 'recompute_normals',
      autoFixLabel: 'Recompute Normals',
    });
  }

  // 9. Z-Fighting Check
  if (zFightingIssues > 0) {
    penalty += 12;
    const zfMeshes = Array.from(
      new Set(
        (zFightingReport?.issues || []).flatMap((issue) => [issue.meshA, issue.meshB].filter(Boolean))
      )
    );
    checks.push({
      id: 'z_fighting',
      category: 'geometry',
      title: 'Coplanar Z-Fighting Overlaps',
      status: 'error',
      summary: `${zFightingIssues} coplanar face overlap(s) detected that will flicker in game engines.`,
      details: zfMeshes.slice(0, 6).join(', '),
      affectedMeshes: zfMeshes,
      metricValue: `${zFightingIssues} overlap(s)`,
      metricLimit: '0',
      aiFixPrompt: `Fix the ${zFightingIssues} Z-fighting coplanar overlap(s) on mesh(es): ${zfMeshes.join(', ')}. Offset or inset/extrude overlapping faces by a few millimeters so there is zero coplanar flicker.`,
    });
  } else if (zFightingReport) {
    checks.push({
      id: 'z_fighting',
      category: 'geometry',
      title: 'Z-Fighting Check',
      status: 'pass',
      summary: 'No coplanar Z-fighting face overlaps detected.',
      affectedMeshes: [],
      metricValue: '0 overlaps',
      metricLimit: '0',
    });
  }

  // 10. Naming & Material Assignment Hygiene
  if (duplicateNames.size > 0 || meshesWithoutMaterial.length > 0) {
    penalty += 4;
    const notes: string[] = [];
    if (duplicateNames.size > 0) notes.push(`${duplicateNames.size} duplicate mesh name(s)`);
    if (meshesWithoutMaterial.length > 0) notes.push(`${meshesWithoutMaterial.length} mesh(es) without material`);
    checks.push({
      id: 'naming_hygiene',
      category: 'hygiene',
      title: 'Asset Hygiene',
      status: 'warning',
      summary: notes.join('; ') + '.',
      affectedMeshes: Array.from(new Set([...duplicateNames, ...meshesWithoutMaterial])),
      autoFixId: duplicateNames.size > 0 ? 'normalize_names' : undefined,
      autoFixLabel: duplicateNames.size > 0 ? 'Make Mesh Names Unique' : undefined,
    });
  }

  const score = Math.max(0, Math.min(100, Math.round(100 - penalty)));
  const grade: GameReadinessReport['grade'] =
    score >= 90 ? 'A' : score >= 78 ? 'B' : score >= 62 ? 'C' : score >= 45 ? 'D' : 'F';

  return {
    profile,
    score,
    grade,
    stats,
    checks,
    zFightingReport,
    timestamp: Date.now(),
  };
}
