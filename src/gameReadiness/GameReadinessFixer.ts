import { Material, Matrix, Mesh, MultiMaterial, Vector3, VertexBuffer, VertexData } from '@babylonjs/core';
import { ModelCompressor } from '../compression/ModelCompressor';
import { normalizeMeshesForMerge } from '../geometry/vertexAttributeUtils';
import type { MeshEditorService } from '../MeshEditorService';
import {
  AutoFixExecutionResult,
  GAME_READINESS_PROFILES,
  GameReadinessProfileId,
  GameReadinessReport,
  ReadinessAutoFixId,
} from './GameReadinessTypes';

function getEditableMeshes(service: MeshEditorService): Mesh[] {
  return service.importedMeshes.filter(
    (m): m is Mesh =>
      !!m &&
      m instanceof Mesh &&
      !m.isDisposed() &&
      !service.isEditorHelper(m) &&
      !service.isGizmoMesh(m) &&
      m.getTotalVertices() > 0
  );
}

/**
 * Generates planar box-projected UVs for meshes that lack UV coordinates.
 */
function applyBoxProjectionUVs(mesh: Mesh): boolean {
  const positions = mesh.getVerticesData(VertexBuffer.PositionKind);
  if (!positions || positions.length < 9) return false;

  const vertCount = Math.floor(positions.length / 3);
  let normals = mesh.getVerticesData(VertexBuffer.NormalKind);
  if (!normals || normals.length < positions.length) {
    const computed: number[] = [];
    const indices = mesh.getIndices() || Array.from({ length: vertCount }, (_, i) => i);
    VertexData.ComputeNormals(positions, indices, computed);
    normals = computed;
  }

  const uvs = new Float32Array(vertCount * 2);
  for (let i = 0; i < vertCount; i++) {
    const px = positions[i * 3];
    const py = positions[i * 3 + 1];
    const pz = positions[i * 3 + 2];
    const nx = Math.abs(normals[i * 3] || 0);
    const ny = Math.abs(normals[i * 3 + 1] || 0);
    const nz = Math.abs(normals[i * 3 + 2] || 0);

    if (ny >= nx && ny >= nz) {
      uvs[i * 2] = px;
      uvs[i * 2 + 1] = pz;
    } else if (nx >= ny && nx >= nz) {
      uvs[i * 2] = pz;
      uvs[i * 2 + 1] = py;
    } else {
      uvs[i * 2] = px;
      uvs[i * 2 + 1] = py;
    }
  }

  mesh.setVerticesData(VertexBuffer.UVKind, uvs, true);
  return true;
}

/**
 * Executes a single deterministic Game-Readiness Auto-Fix against the live scene.
 */
export async function applyGameReadinessAutoFix(
  service: MeshEditorService,
  fixId: ReadinessAutoFixId,
  profileId: GameReadinessProfileId = 'indie_pc'
): Promise<AutoFixExecutionResult> {
  const profile = GAME_READINESS_PROFILES[profileId] || GAME_READINESS_PROFILES.indie_pc;
  const meshes = getEditableMeshes(service);
  if (meshes.length === 0) {
    return { fixId, applied: false, summary: 'No editable meshes found in scene.' };
  }

  switch (fixId) {
    case 'center_pivot_bottom': {
      let min = new Vector3(Infinity, Infinity, Infinity);
      let max = new Vector3(-Infinity, -Infinity, -Infinity);
      for (const m of meshes) {
        m.computeWorldMatrix(true);
        m.refreshBoundingInfo({});
        const bb = m.getBoundingInfo().boundingBox;
        if (Number.isFinite(bb.minimumWorld.x)) {
          min = Vector3.Minimize(min, bb.minimumWorld);
          max = Vector3.Maximize(max, bb.maximumWorld);
        }
      }
      if (!Number.isFinite(min.x)) {
        return { fixId, applied: false, summary: 'Could not compute scene bounds.' };
      }

      const offset = new Vector3(-(min.x + max.x) * 0.5, -min.y, -(min.z + max.z) * 0.5);
      // Move only top-level ancestor nodes so child hierarchies do not get double-shifted
      const meshSet = new Set<any>(meshes);
      const rootsToMove = new Set<any>();
      for (const m of meshes) {
        let cur: any = m;
        while (cur.parent && !service.isEditorHelper(cur.parent)) {
          cur = cur.parent;
        }
        if (cur && !cur.isDisposed?.()) {
          rootsToMove.add(cur);
        } else if (meshSet.has(m)) {
          rootsToMove.add(m);
        }
      }
      for (const root of rootsToMove) {
        if (root.position) {
          root.position.addInPlace(offset);
          root.computeWorldMatrix?.(true);
        }
      }
      for (const m of meshes) {
        m.computeWorldMatrix(true);
        m.refreshBoundingInfo({});
      }
      return {
        fixId,
        applied: true,
        summary: `Centered and grounded ${rootsToMove.size} root object(s) to origin (Y=0).`,
      };
    }

    case 'weld_and_clean_geometry': {
      const stats = await ModelCompressor.optimizeMeshes(meshes, {
        preset: 'lossless',
        weldVertices: true,
        removeDegenerateFaces: true,
        removeUnusedVertices: true,
        simplifyMesh: false,
      });
      return {
        fixId,
        applied: true,
        summary: `Cleaned ${stats.meshCount} mesh(es): removed ${stats.degenerateFacesRemoved} degenerate face(s), ${stats.duplicateVerticesRemoved} duplicate vertices, ${stats.unusedVerticesRemoved} unused vertices.`,
      };
    }

    case 'decimate_to_budget': {
      let totalTris = 0;
      for (const m of meshes) {
        const idx = m.getTotalIndices();
        totalTris += idx > 0 ? Math.floor(idx / 3) : Math.floor(m.getTotalVertices() / 3);
      }
      if (totalTris <= profile.maxTriangles) {
        return {
          fixId,
          applied: false,
          summary: `Scene (${totalTris.toLocaleString()} tris) is already within the ${profile.maxTriangles.toLocaleString()} budget.`,
        };
      }
      const targetRatio = Math.max(0.12, Math.min(0.92, (profile.maxTriangles * 0.9) / totalTris));
      const stats = await ModelCompressor.optimizeMeshes(meshes, {
        preset: 'custom',
        weldVertices: true,
        removeDegenerateFaces: true,
        removeUnusedVertices: true,
        simplifyMesh: true,
        simplifyRatio: targetRatio,
      });
      return {
        fixId,
        applied: true,
        summary: `Decimated scene from ${stats.originalFaces.toLocaleString()} to ${stats.compressedFaces.toLocaleString()} triangles (${Math.round(targetRatio * 100)}% target).`,
      };
    }

    case 'fix_missing_uvs': {
      let fixed = 0;
      for (const m of meshes) {
        const uvs = m.getVerticesData(VertexBuffer.UVKind);
        if (!uvs || uvs.length < 2) {
          if (applyBoxProjectionUVs(m)) fixed++;
        }
      }
      return {
        fixId,
        applied: fixed > 0,
        summary:
          fixed > 0
            ? `Generated box-projected UVs on ${fixed} mesh(es).`
            : 'All meshes already have UV coordinates.',
      };
    }

    case 'recompute_normals': {
      let fixed = 0;
      for (const m of meshes) {
        const positions = m.getVerticesData(VertexBuffer.PositionKind);
        if (!positions || positions.length < 9) continue;
        const indices = m.getIndices();
        const normals: number[] = [];
        const indexArr = indices && indices.length > 0 ? indices : Array.from({ length: positions.length / 3 }, (_, i) => i);
        VertexData.ComputeNormals(positions, indexArr, normals);
        m.setVerticesData(VertexBuffer.NormalKind, normals, true);
        fixed++;
      }
      return {
        fixId,
        applied: fixed > 0,
        summary: `Recomputed vertex normals on ${fixed} mesh(es).`,
      };
    }

    case 'optimize_textures_webp': {
      const count = await service.optimizeAllTexturesToWebP(0.85, profile.maxTextureSize);
      return {
        fixId,
        applied: count > 0,
        summary:
          count > 0
            ? `Optimized ${count} texture(s) to WebP (max ${profile.maxTextureSize}px).`
            : 'No textures required optimization.',
      };
    }

    case 'merge_same_material_meshes': {
      const byMat = new Map<number, { mat: Material; list: Mesh[] }>();
      for (const m of meshes) {
        if (!m.material || m.material instanceof MultiMaterial || m.skeleton) continue;
        const entry = byMat.get(m.material.uniqueId) || { mat: m.material, list: [] };
        entry.list.push(m);
        byMat.set(m.material.uniqueId, entry);
      }

      let groupsMerged = 0;
      let meshesCollapsed = 0;
      for (const { mat, list } of byMat.values()) {
        if (list.length < 2) continue;
        // Prepare world-baked clones only if all share no animations
        for (const m of list) {
          m.computeWorldMatrix(true);
        }
        normalizeMeshesForMerge(list, { ensureNormals: true });
        const merged = Mesh.MergeMeshes(list, true, true, undefined, false, false);
        if (merged) {
          merged.name = `${(mat.name || 'Merged').replace(/[^a-zA-Z0-9_-]+/g, '_')}_Batched`;
          merged.material = mat;
          const oldSet = new Set<any>(list);
          service.importedMeshes = service.importedMeshes.filter((im) => !oldSet.has(im));
          if (!service.importedMeshes.includes(merged)) {
            service.importedMeshes.push(merged);
          }
          groupsMerged++;
          meshesCollapsed += list.length - 1;
        }
      }

      return {
        fixId,
        applied: groupsMerged > 0,
        summary:
          groupsMerged > 0
            ? `Merged ${groupsMerged} shared-material group(s), eliminating ${meshesCollapsed} draw call(s).`
            : 'No static meshes with shared materials were eligible to merge.',
      };
    }

    case 'fix_negative_scale': {
      let fixed = 0;
      for (const m of meshes) {
        m.computeWorldMatrix(true);
        const det = m.getWorldMatrix().determinant();
        if (Number.isFinite(det) && det < -1e-6) {
          const sx = m.scaling.x;
          const sy = m.scaling.y;
          const sz = m.scaling.z;
          const scaleMat = Matrix.Scaling(sx, sy, sz);
          m.bakeTransformIntoVertices(scaleMat);
          m.scaling.set(1, 1, 1);
          // Flip triangle winding so outward normals remain consistent after odd negative scale
          const indices = m.getIndices();
          if (indices && indices.length >= 3) {
            const flipped = new Uint32Array(indices.length);
            for (let i = 0; i + 2 < indices.length; i += 3) {
              flipped[i] = indices[i];
              flipped[i + 1] = indices[i + 2];
              flipped[i + 2] = indices[i + 1];
            }
            m.setIndices(flipped);
          }
          const pos = m.getVerticesData(VertexBuffer.PositionKind);
          const idx = m.getIndices();
          if (pos && idx) {
            const normals: number[] = [];
            VertexData.ComputeNormals(pos, idx, normals);
            m.setVerticesData(VertexBuffer.NormalKind, normals, true);
          }
          m.computeWorldMatrix(true);
          m.refreshBoundingInfo({});
          fixed++;
        }
      }
      return {
        fixId,
        applied: fixed > 0,
        summary:
          fixed > 0
            ? `Baked negative scaling and corrected winding on ${fixed} mesh(es).`
            : 'No meshes with negative scaling found.',
      };
    }

    case 'normalize_names': {
      const used = new Set<string>();
      let renamed = 0;
      for (const m of meshes) {
        const base = (m.name || 'Mesh').trim() || 'Mesh';
        if (!used.has(base)) {
          used.add(base);
          continue;
        }
        let idx = 2;
        while (used.has(`${base}_${idx}`)) idx++;
        m.name = `${base}_${idx}`;
        used.add(m.name);
        renamed++;
      }
      return {
        fixId,
        applied: renamed > 0,
        summary: renamed > 0 ? `Renamed ${renamed} duplicate mesh(es) to unique names.` : 'All mesh names are already unique.',
      };
    }
  }
}

/**
 * Runs all non-destructive / safe deterministic fixes recommended by the report in sequence.
 */
export async function applyAllSafeGameReadinessFixes(
  service: MeshEditorService,
  report: GameReadinessReport
): Promise<AutoFixExecutionResult[]> {
  const safeOrder: ReadinessAutoFixId[] = [
    'fix_negative_scale',
    'weld_and_clean_geometry',
    'recompute_normals',
    'fix_missing_uvs',
    'center_pivot_bottom',
    'normalize_names',
    'optimize_textures_webp',
  ];

  const neededIds = new Set(
    report.checks
      .filter((c) => c.status !== 'pass' && c.autoFixId)
      .map((c) => c.autoFixId!)
  );

  const results: AutoFixExecutionResult[] = [];
  for (const id of safeOrder) {
    if (!neededIds.has(id)) continue;
    const res = await applyGameReadinessAutoFix(service, id, report.profile.id);
    if (res.applied) {
      results.push(res);
    }
  }
  return results;
}
