import {
  Color3,
  CreateTextShapePaths,
  Matrix,
  Mesh,
  MeshBuilder,
  PBRMaterial,
  PointerEventTypes,
  PointerInfo,
  Quaternion,
  Vector3,
  VertexData,
} from '@babylonjs/core';
import type { Nullable, Observer } from '@babylonjs/core';
import * as earcutModule from 'earcut';
const earcut: any = (earcutModule as any).default || earcutModule;
import type { MeshEditorService } from '../MeshEditorService';
import kenneyFutureFont from '../assets/fonts/Kenney_Future_Regular.json';
import droidSansBoldFont from '../assets/fonts/Droid_Sans_Bold.json';
import droidSansRegularFont from '../assets/fonts/Droid_Sans_Regular.json';

export interface FontOption {
  id: string;
  name: string;
  url: string;
}

export const AVAILABLE_FONTS: FontOption[] = [
  { id: 'kenney_future', name: 'Kenney Future', url: 'assets/fonts/Kenney_Future_Regular.json' },
  { id: 'droid_sans_bold', name: 'Droid Sans Bold', url: 'assets/fonts/Droid_Sans_Bold.json' },
  { id: 'droid_sans_regular', name: 'Droid Sans Regular', url: 'assets/fonts/Droid_Sans_Regular.json' },
];

const BUNDLED_FONT_DATA: Record<string, any> = {
  'assets/fonts/Kenney_Future_Regular.json': kenneyFutureFont,
  'assets/fonts/Droid_Sans_Bold.json': droidSansBoldFont,
  'assets/fonts/Droid_Sans_Regular.json': droidSansRegularFont,
  kenney_future: kenneyFutureFont,
  droid_sans_bold: droidSansBoldFont,
  droid_sans_regular: droidSansRegularFont,
};

export interface TextMeshConfig {
  text: string;
  fontUrl: string;
  size: number;
  depth: number;
  resolution: number;
  color: string;
  emissiveColor: string;
  emissiveIntensity: number;
  roughness: number;
  metallic: number;
  bevel?: boolean;
}

export interface CreateTextMeshOptions extends Partial<TextMeshConfig> {
  name?: string;
  position?: [number, number, number];
  rotation?: [number, number, number]; // Euler angles in degrees
  scale?: [number, number, number];
  selectAfterCreate?: boolean;
}

export class TextMeshController {
  private service: MeshEditorService;
  private fontCache: Map<string, any> = new Map();
  private counter = 1;
  private pointerObserver: Nullable<Observer<PointerInfo>> = null;
  public isSurfacePlacementActive = false;

  public currentConfig: TextMeshConfig = {
    text: 'Hello 3D',
    fontUrl: AVAILABLE_FONTS[0].url,
    size: 1.0,
    depth: 0.25,
    resolution: 8,
    color: '#3b82f6',
    emissiveColor: '#000000',
    emissiveIntensity: 0,
    roughness: 0.35,
    metallic: 0.2,
  };

  public onMeshCreated?: (mesh: Mesh) => void;
  public onMeshUpdated?: (mesh: Mesh) => void;
  public onSurfacePlacementChanged?: (active: boolean) => void;

  constructor(service: MeshEditorService) {
    this.service = service;
  }

  public setSurfacePlacementActive(active: boolean): void {
    if (this.isSurfacePlacementActive === active) return;
    if (active) {
      this.service.deactivateOtherInteractive3DTools('text_place');
      this.isSurfacePlacementActive = true;
      this.attachPointerObserver();
    } else {
      this.isSurfacePlacementActive = false;
      this.detachPointerObserver();
    }
    this.onSurfacePlacementChanged?.(active);
  }

  private attachPointerObserver(): void {
    this.detachPointerObserver();
    let downPos: { x: number; y: number } | null = null;
    this.pointerObserver = this.service.scene.onPointerObservable.add((pointerInfo) => {
      if (!this.isSurfacePlacementActive || this.service.isSceneInteractionLocked) return;
      const evt = pointerInfo.event as PointerEvent;
      if (evt.button !== 0) return;

      if (pointerInfo.type === PointerEventTypes.POINTERDOWN) {
        downPos = {
          x: evt.clientX ?? this.service.scene.pointerX,
          y: evt.clientY ?? this.service.scene.pointerY,
        };
        return;
      }

      if (pointerInfo.type !== PointerEventTypes.POINTERUP || !downPos) return;
      const cx = evt.clientX ?? this.service.scene.pointerX;
      const cy = evt.clientY ?? this.service.scene.pointerY;
      const dist = Math.hypot(cx - downPos.x, cy - downPos.y);
      downPos = null;
      if (dist > 10) return;

      const pickInfo = this.service.scene.pick(
        this.service.scene.pointerX,
        this.service.scene.pointerY,
        (m) => m.isPickable && m.isEnabled() && !this.service.isEditorHelper(m),
      );

      let position: [number, number, number] = [0, 0, 0];
      let rotationDeg: [number, number, number] = [0, 0, 0];

      if (pickInfo && pickInfo.hit && pickInfo.pickedPoint) {
        const pt = pickInfo.pickedPoint;
        position = [pt.x, pt.y, pt.z];
        const normal = pickInfo.getNormal(true, true);
        if (normal && Math.abs(normal.y) < 0.85) {
          const yawRad = Math.atan2(-normal.x, -normal.z);
          rotationDeg = [0, (yawRad * 180) / Math.PI, 0];
        }
      }

      void this.createTextMesh({
        ...this.currentConfig,
        position,
        rotation: rotationDeg,
        selectAfterCreate: true,
      });
    });
  }

  private detachPointerObserver(): void {
    if (this.pointerObserver) {
      this.service.scene.onPointerObservable.remove(this.pointerObserver);
      this.pointerObserver = null;
    }
  }

  public resolveFontUrl(fontNameOrUrl?: string): string {
    if (!fontNameOrUrl) return AVAILABLE_FONTS[0].url;
    const lower = fontNameOrUrl.toLowerCase().trim();
    const match = AVAILABLE_FONTS.find(
      (f) =>
        f.id === lower ||
        f.name.toLowerCase() === lower ||
        f.url.toLowerCase() === lower ||
        f.name.toLowerCase().includes(lower),
    );
    if (match) return match.url;
    if (fontNameOrUrl.endsWith('.json')) return fontNameOrUrl;
    return AVAILABLE_FONTS[0].url;
  }

  public async loadFontData(fontUrl: string): Promise<any> {
    const resolvedUrl = this.resolveFontUrl(fontUrl);
    if (this.fontCache.has(resolvedUrl)) {
      return this.fontCache.get(resolvedUrl);
    }

    // 1. Check built-in bundled typeface JSON fonts first (instant, works offline & without dev-server restart)
    const bundled = BUNDLED_FONT_DATA[resolvedUrl] || BUNDLED_FONT_DATA[fontUrl];
    if (bundled && bundled.glyphs) {
      this.fontCache.set(resolvedUrl, bundled);
      return bundled;
    }

    // 2. Try browser fetch for custom external font URLs
    if (typeof fetch === 'function') {
      try {
        const res = await fetch(resolvedUrl);
        if (res.ok) {
          const data = await res.json();
          if (data && data.glyphs) {
            this.fontCache.set(resolvedUrl, data);
            return data;
          }
        }
      } catch {
        // Ignore network errors and fall back to bundled Droid Sans Regular
      }
    }

    // 3. Fallback to bundled Droid Sans Regular so real typography is always used
    this.fontCache.set(resolvedUrl, droidSansRegularFont);
    return droidSansRegularFont;
  }

  public isTextMesh(mesh: any): mesh is Mesh {
    return Boolean(mesh && mesh instanceof Mesh && mesh.metadata && mesh.metadata.isTextMesh);
  }

  public getTextConfig(mesh: Mesh): TextMeshConfig | null {
    if (!this.isTextMesh(mesh)) return null;
    return {
      ...this.currentConfig,
      ...(mesh.metadata.textConfig || {}),
    };
  }

  /**
   * Creates a new 3D extruded text mesh in the scene.
   */
  public async createTextMesh(options: CreateTextMeshOptions = {}): Promise<Mesh> {
    const text = (options.text ?? this.currentConfig.text).trim() || 'Text';
    const fontUrl = this.resolveFontUrl(options.fontUrl ?? this.currentConfig.fontUrl);
    const size = Math.max(0.05, Math.min(20, options.size ?? this.currentConfig.size));
    const depth = Math.max(0.01, Math.min(10, options.depth ?? this.currentConfig.depth));
    const resolution = Math.max(1, Math.min(32, Math.round(options.resolution ?? this.currentConfig.resolution)));
    const color = options.color ?? this.currentConfig.color;
    const emissiveColor = options.emissiveColor ?? this.currentConfig.emissiveColor;
    const emissiveIntensity = Math.max(0, Math.min(5, options.emissiveIntensity ?? this.currentConfig.emissiveIntensity));
    const roughness = Math.max(0, Math.min(1, options.roughness ?? this.currentConfig.roughness));
    const metallic = Math.max(0, Math.min(1, options.metallic ?? this.currentConfig.metallic));

    const config: TextMeshConfig = {
      text,
      fontUrl,
      size,
      depth,
      resolution,
      color,
      emissiveColor,
      emissiveIntensity,
      roughness,
      metallic,
    };
    this.currentConfig = { ...config };

    const fontData = await this.loadFontData(fontUrl);

    const cleanName =
      options.name ||
      `text_${text
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_+|_+$/g, '')
        .slice(0, 16) || 'mesh'}_${this.counter++}`;

    const builtMesh = this.buildBabylonTextMesh(cleanName, config, fontData);

    if (options.position) {
      builtMesh.position.set(options.position[0], options.position[1], options.position[2]);
    } else {
      builtMesh.position.set(0, 0, 0);
    }

    if (options.rotation) {
      builtMesh.rotationQuaternion = null;
      builtMesh.rotation.set(
        (options.rotation[0] * Math.PI) / 180,
        (options.rotation[1] * Math.PI) / 180,
        (options.rotation[2] * Math.PI) / 180,
      );
    }

    if (options.scale) {
      builtMesh.scaling.set(options.scale[0], options.scale[1], options.scale[2]);
    }

    this.applyTextMaterial(builtMesh, config);
    this.attachMetadata(builtMesh, config);

    if (!this.service.importedMeshes.includes(builtMesh)) {
      this.service.importedMeshes.push(builtMesh);
    }

    this.service.recordAction({
      name: `Create 3D Text "${text}"`,
      undo: () => {
        if (!builtMesh.isDisposed()) {
          builtMesh.setEnabled(false);
          const idx = this.service.importedMeshes.indexOf(builtMesh);
          if (idx !== -1) this.service.importedMeshes.splice(idx, 1);
          if (this.service.selectedMesh === builtMesh) {
            this.service.selectMesh(null);
          }
          this.service.updateStats();
          this.service.events.onSceneModified?.();
        }
      },
      redo: () => {
        if (!builtMesh.isDisposed()) {
          builtMesh.setEnabled(true);
          if (!this.service.importedMeshes.includes(builtMesh)) {
            this.service.importedMeshes.push(builtMesh);
          }
          this.service.selectMesh(builtMesh);
          this.service.updateStats();
          this.service.events.onSceneModified?.();
        }
      },
    });

    if (options.selectAfterCreate !== false) {
      this.service.selectMesh(builtMesh);
    }
    this.service.updateStats();
    this.service.events.onSceneModified?.();

    this.onMeshCreated?.(builtMesh);
    return builtMesh;
  }

  /**
   * Updates an existing 3D text mesh in-place with new text, font, geometry, or material settings.
   */
  public async updateTextMesh(mesh: Mesh, updates: Partial<CreateTextMeshOptions>): Promise<Mesh> {
    const existingConfig = this.getTextConfig(mesh) || { ...this.currentConfig };
    const prevConfigSnapshot: TextMeshConfig = { ...existingConfig };
    const prevPos = mesh.position.clone();
    const prevRot = mesh.rotation.clone();
    const prevRotQuat = mesh.rotationQuaternion ? mesh.rotationQuaternion.clone() : null;
    const prevScale = mesh.scaling.clone();

    const nextConfig: TextMeshConfig = {
      text: (updates.text ?? existingConfig.text).trim() || 'Text',
      fontUrl: this.resolveFontUrl(updates.fontUrl ?? existingConfig.fontUrl),
      size: Math.max(0.05, Math.min(20, updates.size ?? existingConfig.size)),
      depth: Math.max(0.01, Math.min(10, updates.depth ?? existingConfig.depth)),
      resolution: Math.max(1, Math.min(32, Math.round(updates.resolution ?? existingConfig.resolution))),
      color: updates.color ?? existingConfig.color,
      emissiveColor: updates.emissiveColor ?? existingConfig.emissiveColor,
      emissiveIntensity: Math.max(0, Math.min(5, updates.emissiveIntensity ?? existingConfig.emissiveIntensity)),
      roughness: Math.max(0, Math.min(1, updates.roughness ?? existingConfig.roughness)),
      metallic: Math.max(0, Math.min(1, updates.metallic ?? existingConfig.metallic)),
    };
    this.currentConfig = { ...nextConfig };

    const geometryChanged =
      nextConfig.text !== existingConfig.text ||
      nextConfig.fontUrl !== existingConfig.fontUrl ||
      nextConfig.size !== existingConfig.size ||
      nextConfig.depth !== existingConfig.depth ||
      nextConfig.resolution !== existingConfig.resolution ||
      !this.isTextMesh(mesh);

    let resultMesh = mesh;

    if (geometryChanged) {
      const fontData = await this.loadFontData(nextConfig.fontUrl);
      const pos = mesh.position.clone();
      const rot = mesh.rotation.clone();
      const rotQuat = mesh.rotationQuaternion ? mesh.rotationQuaternion.clone() : null;
      const scale = mesh.scaling.clone();
      const parent = mesh.parent;
      const meshName = updates.name || mesh.name;

      const wasSelected = this.service.selectedMesh === mesh;
      if (wasSelected) {
        this.service.selectMesh(null);
      }

      const oldIdx = this.service.importedMeshes.indexOf(mesh);
      // Soft-disable old mesh instead of disposing so Undo can restore it cleanly
      mesh.setEnabled(false);

      resultMesh = this.buildBabylonTextMesh(meshName, nextConfig, fontData);
      resultMesh.parent = parent;
      resultMesh.position.copyFrom(pos);
      if (rotQuat) {
        resultMesh.rotationQuaternion = rotQuat;
      } else {
        resultMesh.rotation.copyFrom(rot);
      }
      resultMesh.scaling.copyFrom(scale);

      if (oldIdx !== -1) {
        this.service.importedMeshes.splice(oldIdx, 1, resultMesh);
      } else if (!this.service.importedMeshes.includes(resultMesh)) {
        this.service.importedMeshes.push(resultMesh);
      }
    }

    if (updates.position) {
      resultMesh.position.set(updates.position[0], updates.position[1], updates.position[2]);
    }
    if (updates.rotation) {
      resultMesh.rotationQuaternion = null;
      resultMesh.rotation.set(
        (updates.rotation[0] * Math.PI) / 180,
        (updates.rotation[1] * Math.PI) / 180,
        (updates.rotation[2] * Math.PI) / 180,
      );
    }
    if (updates.scale) {
      resultMesh.scaling.set(updates.scale[0], updates.scale[1], updates.scale[2]);
    }

    this.applyTextMaterial(resultMesh, nextConfig);
    this.attachMetadata(resultMesh, nextConfig);

    const finalMesh = resultMesh;
    const nextConfigSnapshot: TextMeshConfig = { ...nextConfig };
    const nextPos = finalMesh.position.clone();
    const nextRot = finalMesh.rotation.clone();
    const nextRotQuat = finalMesh.rotationQuaternion ? finalMesh.rotationQuaternion.clone() : null;
    const nextScale = finalMesh.scaling.clone();

    if (geometryChanged) {
      this.service.recordAction({
        name: `Update 3D Text "${nextConfigSnapshot.text}"`,
        undo: () => {
          this.service.clearSelectionProxy();
          if (!finalMesh.isDisposed()) finalMesh.setEnabled(false);
          const nIdx = this.service.importedMeshes.indexOf(finalMesh);
          if (nIdx !== -1) this.service.importedMeshes.splice(nIdx, 1);
          if (!mesh.isDisposed()) {
            mesh.setEnabled(true);
            if (!this.service.importedMeshes.includes(mesh)) {
              this.service.importedMeshes.push(mesh);
            }
            this.currentConfig = { ...prevConfigSnapshot };
            this.service.selectMesh(mesh);
            this.onMeshUpdated?.(mesh);
          }
        },
        redo: () => {
          this.service.clearSelectionProxy();
          if (!mesh.isDisposed()) mesh.setEnabled(false);
          const oIdx = this.service.importedMeshes.indexOf(mesh);
          if (oIdx !== -1) this.service.importedMeshes.splice(oIdx, 1);
          if (!finalMesh.isDisposed()) {
            finalMesh.setEnabled(true);
            if (!this.service.importedMeshes.includes(finalMesh)) {
              this.service.importedMeshes.push(finalMesh);
            }
            this.currentConfig = { ...nextConfigSnapshot };
            this.service.selectMesh(finalMesh);
            this.onMeshUpdated?.(finalMesh);
          }
        },
      });
    } else {
      this.service.recordAction({
        name: `Update 3D Text Style "${nextConfigSnapshot.text}"`,
        undo: () => {
          if (finalMesh.isDisposed()) return;
          finalMesh.position.copyFrom(prevPos);
          finalMesh.rotation.copyFrom(prevRot);
          finalMesh.rotationQuaternion = prevRotQuat ? prevRotQuat.clone() : null;
          finalMesh.scaling.copyFrom(prevScale);
          this.applyTextMaterial(finalMesh, prevConfigSnapshot);
          this.attachMetadata(finalMesh, prevConfigSnapshot);
          this.currentConfig = { ...prevConfigSnapshot };
          this.onMeshUpdated?.(finalMesh);
        },
        redo: () => {
          if (finalMesh.isDisposed()) return;
          finalMesh.position.copyFrom(nextPos);
          finalMesh.rotation.copyFrom(nextRot);
          finalMesh.rotationQuaternion = nextRotQuat ? nextRotQuat.clone() : null;
          finalMesh.scaling.copyFrom(nextScale);
          this.applyTextMaterial(finalMesh, nextConfigSnapshot);
          this.attachMetadata(finalMesh, nextConfigSnapshot);
          this.currentConfig = { ...nextConfigSnapshot };
          this.onMeshUpdated?.(finalMesh);
        },
      });
    }

    this.service.selectMesh(resultMesh);
    this.service.updateStats();
    this.service.events.onSceneModified?.();

    this.onMeshUpdated?.(resultMesh);
    return resultMesh;
  }

  /**
   * Duplicates an existing 3D text mesh with a small offset.
   */
  public async duplicateTextMesh(mesh: Mesh): Promise<Mesh> {
    const config = this.getTextConfig(mesh) || { ...this.currentConfig };
    const pos = mesh.position;
    const rotDeg: [number, number, number] = mesh.rotationQuaternion
      ? (() => {
          const euler = mesh.rotationQuaternion.toEulerAngles();
          return [(euler.x * 180) / Math.PI, (euler.y * 180) / Math.PI, (euler.z * 180) / Math.PI];
        })()
      : [(mesh.rotation.x * 180) / Math.PI, (mesh.rotation.y * 180) / Math.PI, (mesh.rotation.z * 180) / Math.PI];

    return this.createTextMesh({
      ...config,
      position: [pos.x + 0.5, pos.y, pos.z + 0.5],
      rotation: rotDeg,
      scale: [mesh.scaling.x, mesh.scaling.y, mesh.scaling.z],
      selectAfterCreate: true,
    });
  }

  private buildBabylonTextMesh(name: string, config: TextMeshConfig, fontData: any): Mesh {
    let textMesh: Nullable<Mesh> = null;
    try {
      textMesh = this.buildManifoldTextMesh(name, config, fontData);
    } catch {
      textMesh = null;
    }

    // Fallback if text path extrusion returned null (e.g. unsupported characters only)
    if (!textMesh || textMesh.getTotalVertices() === 0) {
      textMesh?.dispose();
      textMesh = MeshBuilder.CreateBox(
        name,
        {
          width: Math.max(0.4, config.text.length * config.size * 0.55),
          height: config.size,
          depth: config.depth,
        },
        this.service.scene,
      );
    }

    // Center pivot horizontally (X, Z) and align bottom to Y = 0
    textMesh.computeWorldMatrix(true);
    textMesh.refreshBoundingInfo();
    const bounds = textMesh.getBoundingInfo().boundingBox;
    const centerOffset = bounds.center;
    const minY = bounds.minimum.y;

    const positions = textMesh.getVerticesData('position');
    if (positions) {
      const updated = new Float32Array(positions.length);
      for (let i = 0; i < positions.length; i += 3) {
        updated[i] = positions[i] - centerOffset.x;
        updated[i + 1] = positions[i + 1] - minY;
        updated[i + 2] = positions[i + 2] - centerOffset.z;
      }
      textMesh.setVerticesData('position', updated, true);
      textMesh.refreshBoundingInfo();
    }

    textMesh.isPickable = true;
    return textMesh;
  }

  /**
   * Builds a watertight, single-sided, outward-facing 2-manifold 3D text mesh
   * from typeface glyph paths. Unlike Babylon's MeshBuilder.CreateText (which
   * forces Mesh.DOUBLESIDE and produces non-manifold ExtrudePolygon winding),
   * the resulting geometry works cleanly with both CSG2 (Manifold) and legacy CSG.
   */
  private buildManifoldTextMesh(name: string, config: TextMeshConfig, fontData: any): Nullable<Mesh> {
    const shapePaths = CreateTextShapePaths(config.text, config.size, config.resolution, fontData);
    if (!shapePaths || shapePaths.length === 0) return null;

    const positions: number[] = [];
    const normals: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];

    const zFront = -config.depth / 2;
    const zBack = config.depth / 2;
    const uvScale = config.size > 0 ? 1 / config.size : 1;

    for (const shapePath of shapePaths) {
      if (!shapePath.paths || !shapePath.paths.length) continue;
      const holes = shapePath.holes ? shapePath.holes.slice() : [];

      for (const path of shapePath.paths) {
        let outer = this.cleanContour2D(path.getPoints());
        if (outer.length < 3 || Math.abs(this.signedArea2D(outer)) < 1e-8) continue;

        // Outer contour must be CCW (positive signed area in XY)
        if (this.signedArea2D(outer) < 0) {
          outer = outer.reverse();
        }

        const holeRings: Array<Array<{ x: number; y: number }>> = [];
        const localHolesCopy = holes.slice();
        for (const hole of localHolesCopy) {
          const pts = hole.getPoints();
          if (pts.some((p) => path.isPointInside(p))) {
            let ring = this.cleanContour2D(pts);
            if (ring.length >= 3 && Math.abs(this.signedArea2D(ring)) >= 1e-8) {
              // Hole contour must be CW (negative signed area in XY)
              if (this.signedArea2D(ring) > 0) {
                ring = ring.reverse();
              }
              holeRings.push(ring);
            }
            const idx = holes.indexOf(hole);
            if (idx !== -1) holes.splice(idx, 1);
          }
        }
        if (!holeRings.length && holes.length) {
          for (const hole of holes) {
            let ring = this.cleanContour2D(hole.getPoints());
            if (ring.length >= 3 && Math.abs(this.signedArea2D(ring)) >= 1e-8) {
              if (this.signedArea2D(ring) > 0) {
                ring = ring.reverse();
              }
              holeRings.push(ring);
            }
          }
          holes.length = 0;
        }

        const flat: number[] = [];
        const holeIndices: number[] = [];
        for (const p of outer) flat.push(p.x, p.y);
        for (const h of holeRings) {
          holeIndices.push(flat.length / 2);
          for (const p of h) flat.push(p.x, p.y);
        }

        const { tris, halfEdges } = this.triangulateClean2D(flat, holeIndices);
        if (tris.length === 0) continue;

        const total2DVerts = flat.length / 2;

        // Front cap vertices (z = zFront, outward normal (0, 0, -1))
        const frontBase = positions.length / 3;
        for (let i = 0; i < total2DVerts; i++) {
          const x = flat[i * 2];
          const y = flat[i * 2 + 1];
          positions.push(x, y, zFront);
          normals.push(0, 0, -1);
          uvs.push(x * uvScale, y * uvScale);
        }

        // Back cap vertices (z = zBack, outward normal (0, 0, +1))
        const backBase = positions.length / 3;
        for (let i = 0; i < total2DVerts; i++) {
          const x = flat[i * 2];
          const y = flat[i * 2 + 1];
          positions.push(x, y, zBack);
          normals.push(0, 0, 1);
          uvs.push(x * uvScale, y * uvScale);
        }

        // Front and back cap triangles (matching Babylon left-handed FRONTSIDE winding)
        for (const [a, b, c] of tris) {
          indices.push(frontBase + a, frontBase + b, frontBase + c);
          indices.push(backBase + a, backBase + c, backBase + b);
        }

        // Side walls emitted strictly from unpaired boundary half-edges of the cap triangulation
        for (const [key, count] of halfEdges.entries()) {
          const sep = key.indexOf('_');
          const u = Number(key.slice(0, sep));
          const v = Number(key.slice(sep + 1));
          const x0 = flat[u * 2];
          const y0 = flat[u * 2 + 1];
          const x1 = flat[v * 2];
          const y1 = flat[v * 2 + 1];
          const dx = x1 - x0;
          const dy = y1 - y0;
          const len = Math.hypot(dx, dy);
          if (len < 1e-8) continue;
          const nx = dy / len;
          const ny = -dx / len;

          for (let k = 0; k < count; k++) {
            const base = positions.length / 3;
            // 0: f0, 1: f1, 2: b0, 3: b1
            positions.push(
              x0, y0, zFront,
              x1, y1, zFront,
              x0, y0, zBack,
              x1, y1, zBack,
            );
            normals.push(
              nx, ny, 0,
              nx, ny, 0,
              nx, ny, 0,
              nx, ny, 0,
            );
            uvs.push(
              0, 0,
              len * uvScale, 0,
              0, config.depth * uvScale,
              len * uvScale, config.depth * uvScale,
            );
            indices.push(
              base + 1, base + 0, base + 2,
              base + 1, base + 2, base + 3,
            );
          }
        }
      }
    }

    if (positions.length === 0 || indices.length === 0) return null;

    const mesh = new Mesh(name, this.service.scene);
    const vertexData = new VertexData();
    vertexData.positions = positions;
    vertexData.normals = normals;
    vertexData.uvs = uvs;
    vertexData.indices = indices;
    vertexData.applyToMesh(mesh, true);
    return mesh;
  }

  private cleanContour2D(
    pts: Array<{ x: number; y: number }>,
    eps: number = 1e-5,
  ): Array<{ x: number; y: number }> {
    const out: Array<{ x: number; y: number }> = [];
    for (const p of pts) {
      if (out.length === 0 || Math.hypot(p.x - out[out.length - 1].x, p.y - out[out.length - 1].y) > eps) {
        out.push({ x: p.x, y: p.y });
      }
    }
    while (out.length > 1 && Math.hypot(out[out.length - 1].x - out[0].x, out[out.length - 1].y - out[0].y) <= eps) {
      out.pop();
    }
    let changed = true;
    while (changed && out.length >= 3) {
      changed = false;
      for (let i = 0; i < out.length; i++) {
        const prev = out[(i - 1 + out.length) % out.length];
        const curr = out[i];
        const next = out[(i + 1) % out.length];
        const dx1 = curr.x - prev.x;
        const dy1 = curr.y - prev.y;
        const dx2 = next.x - curr.x;
        const dy2 = next.y - curr.y;
        const l1 = Math.hypot(dx1, dy1);
        const l2 = Math.hypot(dx2, dy2);
        if (l1 <= eps || l2 <= eps || Math.abs(dx1 * dy2 - dy1 * dx2) <= 1e-6 * l1 * l2) {
          out.splice(i, 1);
          changed = true;
          break;
        }
      }
    }
    return out;
  }

  private signedArea2D(ring: Array<{ x: number; y: number }>): number {
    let area = 0;
    for (let i = 0, n = ring.length; i < n; i++) {
      const p = ring[i];
      const q = ring[(i + 1) % n];
      area += p.x * q.y - q.x * p.y;
    }
    return area * 0.5;
  }

  private computeBoundaryHalfEdges2D(tris: Array<[number, number, number]>): Map<string, number> {
    const halfEdges = new Map<string, number>();
    const addHalfEdge = (u: number, v: number) => {
      const revKey = `${v}_${u}`;
      const revCount = halfEdges.get(revKey) || 0;
      if (revCount > 0) {
        if (revCount === 1) halfEdges.delete(revKey);
        else halfEdges.set(revKey, revCount - 1);
      } else {
        const key = `${u}_${v}`;
        halfEdges.set(key, (halfEdges.get(key) || 0) + 1);
      }
    };
    for (const [a, b, c] of tris) {
      addHalfEdge(a, b);
      addHalfEdge(b, c);
      addHalfEdge(c, a);
    }
    return halfEdges;
  }

  private triangulateClean2D(
    flat: number[],
    holeIndices: number[],
  ): { tris: Array<[number, number, number]>; halfEdges: Map<string, number> } {
    const raw: number[] = earcut(flat, holeIndices.length ? holeIndices : undefined, 2);
    if (!raw || raw.length < 3) {
      return { tris: [], halfEdges: new Map() };
    }

    const tris: Array<[number, number, number]> = [];
    for (let t = 0; t < raw.length; t += 3) {
      let a = raw[t];
      let b = raw[t + 1];
      let c = raw[t + 2];
      if (a === b || b === c || c === a) continue;
      const area2 =
        (flat[b * 2] - flat[a * 2]) * (flat[c * 2 + 1] - flat[a * 2 + 1]) -
        (flat[b * 2 + 1] - flat[a * 2 + 1]) * (flat[c * 2] - flat[a * 2]);
      if (Math.abs(area2) < 1e-10) continue;
      if (area2 < 0) {
        const tmp = b;
        b = c;
        c = tmp;
      }
      tris.push([a, b, c]);
    }

    // Eliminate any T-junctions on boundary half-edges where earcut omitted a collinear bridge triangle
    const totalVerts = flat.length / 2;
    let splitHappened = true;
    let guard = 0;
    while (splitHappened && guard++ < 64) {
      splitHappened = false;
      const halfEdges = this.computeBoundaryHalfEdges2D(tris);
      for (const key of halfEdges.keys()) {
        const sep = key.indexOf('_');
        const u = Number(key.slice(0, sep));
        const v = Number(key.slice(sep + 1));
        const ux = flat[u * 2];
        const uy = flat[u * 2 + 1];
        const vx = flat[v * 2];
        const vy = flat[v * 2 + 1];
        const dx = vx - ux;
        const dy = vy - uy;
        const lenSq = dx * dx + dy * dy;
        if (lenSq < 1e-12) continue;

        let splitVert = -1;
        for (let w = 0; w < totalVerts; w++) {
          if (w === u || w === v) continue;
          const wx = flat[w * 2];
          const wy = flat[w * 2 + 1];
          const t = ((wx - ux) * dx + (wy - uy) * dy) / lenSq;
          if (t <= 1e-6 || t >= 1 - 1e-6) continue;
          const cross = Math.abs((wx - ux) * dy - (wy - uy) * dx);
          if (cross <= 1e-7 * Math.sqrt(lenSq)) {
            splitVert = w;
            break;
          }
        }

        if (splitVert !== -1) {
          for (let i = 0; i < tris.length; i++) {
            const [a, b, c] = tris[i];
            if (a === u && b === v) {
              tris.splice(i, 1, [a, splitVert, c], [splitVert, b, c]);
              splitHappened = true;
              break;
            }
            if (b === u && c === v) {
              tris.splice(i, 1, [a, b, splitVert], [a, splitVert, c]);
              splitHappened = true;
              break;
            }
            if (c === u && a === v) {
              tris.splice(i, 1, [c, splitVert, b], [splitVert, a, b]);
              splitHappened = true;
              break;
            }
          }
          if (splitHappened) break;
        }
      }
    }

    return { tris, halfEdges: this.computeBoundaryHalfEdges2D(tris) };
  }

  private applyTextMaterial(mesh: Mesh, config: TextMeshConfig): void {
    const matName = `Mat_Text_${mesh.name}`;
    let pbr = this.service.scene.getMaterialByName(matName) as PBRMaterial | null;
    if (!pbr || !(pbr instanceof PBRMaterial)) {
      pbr = new PBRMaterial(matName, this.service.scene);
    }

    try {
      pbr.albedoColor = Color3.FromHexString(config.color || '#3b82f6');
    } catch {
      pbr.albedoColor = new Color3(0.23, 0.51, 0.96);
    }

    pbr.roughness = config.roughness;
    pbr.metallic = config.metallic;

    if (config.emissiveIntensity > 0 && config.emissiveColor && config.emissiveColor !== '#000000') {
      try {
        const em = Color3.FromHexString(config.emissiveColor);
        pbr.emissiveColor = em.scale(config.emissiveIntensity);
      } catch {
        pbr.emissiveColor = Color3.Black();
      }
    } else {
      pbr.emissiveColor = Color3.Black();
    }

    mesh.material = pbr;
  }

  private attachMetadata(mesh: Mesh, config: TextMeshConfig): void {
    mesh.metadata = {
      ...(mesh.metadata || {}),
      isTextMesh: true,
      textConfig: { ...config },
    };
  }
}
