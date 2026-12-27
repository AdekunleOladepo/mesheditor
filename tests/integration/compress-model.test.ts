import {
  Material,
  Mesh,
  MeshBuilder,
  MultiMaterial,
  NullEngine,
  PBRMaterial,
  Scene,
  SubMesh,
  Texture,
  TransformNode,
  Vector3,
  VertexBuffer,
  VertexData,
} from '@babylonjs/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MeshEditorApp } from '../../src/MeshEditorApp';
import { MeshEditorService } from '../../src/MeshEditorService';
import {
  ModelCompressor,
  ModelCompressorOptions,
} from '../../src';

describe('Compress Model & In-Browser 3D Optimizer', () => {
  let canvas: HTMLCanvasElement;
  let engine: NullEngine;
  let service: MeshEditorService;
  let scene: Scene;

  beforeEach(() => {
    localStorage.clear();
    canvas = document.createElement('canvas');
    canvas.id = 'renderCanvas';
    canvas.width = 800;
    canvas.height = 600;
    document.body.appendChild(canvas);
    engine = new NullEngine();
    service = new MeshEditorService(canvas, {}, engine);
    scene = service.scene;
  });

  afterEach(() => {
    service.dispose();
    canvas.remove();
  });

  describe('1. ModelCompressor Geometry Optimization & Lossless Deduplication', () => {
    it('welds duplicate vertices from unindexed triangle meshes while preserving all polygons', () => {
      // Create a mesh with 12 duplicate triangles (simulating unindexed STL/OBJ imports)
      // 12 triangles * 3 vertices = 36 vertices, but all sharing the same 3 positions: (0,0,0), (1,0,0), (1,1,0)
      const mesh = new Mesh('rawTriangles', scene);
      const positions: number[] = [];
      const indices: number[] = [];

      for (let i = 0; i < 12; i++) {
        positions.push(0, 0, 0, 1, 0, 0, 1, 1, 0);
        indices.push(i * 3, i * 3 + 1, i * 3 + 2);
      }

      const vd = new VertexData();
      vd.positions = positions;
      vd.indices = indices;
      vd.applyToMesh(mesh);

      expect(mesh.getTotalVertices()).toBe(36);
      expect(mesh.getTotalIndices()).toBe(36);

      const result = ModelCompressor.cleanAndDeduplicateMesh(mesh, {
        preset: 'lossless',
        weldVertices: true,
      });

      // 36 duplicate vertices welded down to 3 unique vertices
      expect(result.originalVertices).toBe(36);
      expect(result.optimizedVertices).toBe(3);
      expect(result.duplicateVerticesRemoved).toBe(33);

      // All 12 valid polygons are 100% preserved
      expect(result.originalFaces).toBe(12);
      expect(result.optimizedFaces).toBe(12);
      expect(result.degenerateFacesRemoved).toBe(0);

      expect(mesh.getTotalVertices()).toBe(3);
      expect(mesh.getTotalIndices()).toBe(36);
    });

    it('identifies and removes degenerate zero-area and collapsed line/point triangles', () => {
      const mesh = new Mesh('degenerateMesh', scene);
      const positions = [
        0, 0, 0,  1, 0, 0,  1, 1, 0, // Valid face 1
        2, 0, 0,  2, 0, 0,  3, 1, 0, // Collapsed edge face (a === b)
        4, 0, 0,  5, 0, 0,  6, 0, 0, // Collinear / zero-area face
        0, 1, 0,  1, 1, 0,  0, 2, 0, // Valid face 2
      ];
      const indices = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];

      const vd = new VertexData();
      vd.positions = positions;
      vd.indices = indices;
      vd.applyToMesh(mesh);

      expect(mesh.getTotalVertices()).toBe(12);
      expect(mesh.getTotalIndices()).toBe(12);

      const result = ModelCompressor.cleanAndDeduplicateMesh(mesh, {
        removeDegenerateFaces: true,
        removeUnusedVertices: true,
      });

      expect(result.degenerateFacesRemoved).toBe(2);
      expect(result.optimizedFaces).toBe(2);
    });

    it('purges unreferenced/orphan vertices that are not indexed in any face', () => {
      const mesh = new Mesh('orphanMesh', scene);
      // 5 vertices, but indices only reference vertices 0, 1, 2. Vertices 3 & 4 are orphans.
      const positions = [
        0, 0, 0,
        1, 0, 0,
        0, 1, 0,
        10, 10, 10, // Orphan
        20, 20, 20, // Orphan
      ];
      const indices = [0, 1, 2];

      const vd = new VertexData();
      vd.positions = positions;
      vd.indices = indices;
      vd.applyToMesh(mesh);

      expect(mesh.getTotalVertices()).toBe(5);

      const result = ModelCompressor.cleanAndDeduplicateMesh(mesh, {
        removeUnusedVertices: true,
      });

      expect(result.unusedVerticesRemoved).toBe(2);
      expect(result.optimizedVertices).toBe(3);
      expect(mesh.getTotalVertices()).toBe(3);
    });

    it('simplifies mesh polygon count when decimation is requested', async () => {
      const sphere = MeshBuilder.CreateSphere('sphere', { segments: 16 }, scene);
      const initialVerts = sphere.getTotalVertices();
      const initialFaces = sphere.getTotalIndices() / 3;

      expect(initialVerts).toBeGreaterThan(300);

      await ModelCompressor.simplifyMesh(sphere, 0.5);

      const simplifiedVerts = sphere.getTotalVertices();
      expect(simplifiedVerts).toBeLessThan(initialVerts);
    });

    it('preserves outward normal orientation on right-handed (glTF-style) meshes after decimation', async () => {
      // Simulate a glTF-loaded sphere in a left-handed scene:
      // __root__ with scaling.z = -1, overrideMaterialSideOrientation = ClockWise,
      // and right-handed (CCW) triangle winding with outward-pointing normals.
      const root = new TransformNode('__root__', scene);
      root.scaling = new Vector3(1, 1, -1);

      const sphere = MeshBuilder.CreateSphere('gltfGlossySphere', { segments: 16, diameter: 2 }, scene);
      sphere.parent = root;
      sphere.overrideMaterialSideOrientation = Material.ClockWiseSideOrientation;

      // Flip triangle winding to right-handed (CCW) while keeping outward radial normals
      const origIndices = Array.from(sphere.getIndices() || []);
      for (let i = 0; i < origIndices.length; i += 3) {
        const tmp = origIndices[i + 1];
        origIndices[i + 1] = origIndices[i + 2];
        origIndices[i + 2] = tmp;
      }
      sphere.setIndices(origIndices);

      const pbr = new PBRMaterial('glossyMat', scene);
      pbr.metallic = 0.9;
      pbr.roughness = 0.1;
      sphere.material = pbr;

      // Verify detector recognizes right-handed winding
      expect(ModelCompressor.detectRightHandedWinding(sphere)).toBe(true);

      await ModelCompressor.optimizeMeshes([sphere], {
        preset: 'decimate_50',
        simplifyMesh: true,
        simplifyRatio: 0.5,
      });

      const pos = sphere.getVerticesData(VertexBuffer.PositionKind)!;
      const norm = sphere.getVerticesData(VertexBuffer.NormalKind)!;
      expect(pos.length).toBeGreaterThan(0);
      expect(norm.length).toBe(pos.length);

      // Every vertex normal on a unit sphere centered at origin must point outward (dot(pos, norm) > 0)
      let outwardCount = 0;
      const vertCount = pos.length / 3;
      for (let i = 0; i < vertCount; i++) {
        const dot =
          pos[i * 3] * norm[i * 3] +
          pos[i * 3 + 1] * norm[i * 3 + 1] +
          pos[i * 3 + 2] * norm[i * 3 + 2];
        if (dot > 0.5) outwardCount++;
      }
      expect(outwardCount / vertCount).toBeGreaterThan(0.95);
      expect(sphere.material).toBe(pbr);
    });

    it('preserves tangents during lossless cleanup and recomputes valid tangents during decimation', async () => {
      const sphere = MeshBuilder.CreateSphere('tangentSphere', { segments: 16, diameter: 2 }, scene);
      const pos = sphere.getVerticesData(VertexBuffer.PositionKind)!;
      const norm = sphere.getVerticesData(VertexBuffer.NormalKind)!;
      const uvs = sphere.getVerticesData(VertexBuffer.UVKind)!;
      const idx = sphere.getIndices()!;

      const initialTangents = ModelCompressor.computeTangents(pos, norm, uvs, idx);
      expect(initialTangents).not.toBeNull();
      sphere.setVerticesData(VertexBuffer.TangentKind, initialTangents!, true);

      // Lossless cleanup must preserve tangents
      ModelCompressor.cleanAndDeduplicateMesh(sphere, { preset: 'lossless' });
      const cleanedTangents = sphere.getVerticesData(VertexBuffer.TangentKind);
      expect(cleanedTangents).not.toBeNull();
      expect(cleanedTangents!.length).toBe(sphere.getTotalVertices() * 4);

      // Decimation must recompute valid unit-length tangents with +-1 handedness
      await ModelCompressor.simplifyMesh(sphere, 0.5);
      const decimatedTangents = sphere.getVerticesData(VertexBuffer.TangentKind);
      expect(decimatedTangents).not.toBeNull();
      expect(decimatedTangents!.length).toBe(sphere.getTotalVertices() * 4);
      for (let i = 0; i < sphere.getTotalVertices(); i++) {
        const len = Math.hypot(
          decimatedTangents![i * 4],
          decimatedTangents![i * 4 + 1],
          decimatedTangents![i * 4 + 2]
        );
        expect(len).toBeGreaterThan(0.95);
        expect(len).toBeLessThan(1.05);
        expect(Math.abs(decimatedTangents![i * 4 + 3])).toBe(1);
      }
    });

    it('preserves MultiMaterial and subMeshes through lossless cleanup, decimation, and undo/redo', async () => {
      const s1 = MeshBuilder.CreateSphere('partA', { segments: 12, diameter: 1 }, scene);
      const s2 = MeshBuilder.CreateSphere('partB', { segments: 12, diameter: 1 }, scene);
      s2.position.x = 3;

      const matA = new PBRMaterial('matteMat', scene);
      matA.roughness = 0.9;
      const matB = new PBRMaterial('chromeMat', scene);
      matB.metallic = 1.0;
      matB.roughness = 0.05;
      s1.material = matA;
      s2.material = matB;

      const merged = Mesh.MergeMeshes([s1, s2], true, true, undefined, false, true)!;
      expect(merged.material).toBeInstanceOf(MultiMaterial);
      expect(merged.subMeshes.length).toBe(2);
      const initialFaces = Math.floor(merged.getTotalIndices() / 3);

      service.importedMeshes = [merged];
      service.selectMesh(merged);

      // Lossless cleanup via compressActiveModel must preserve both subMeshes & MultiMaterial
      await service.compressActiveModel({ preset: 'lossless' });
      expect(merged.material).toBeInstanceOf(MultiMaterial);
      expect(merged.subMeshes.length).toBe(2);
      expect(merged.subMeshes[0].materialIndex).toBe(0);
      expect(merged.subMeshes[1].materialIndex).toBe(1);
      const facesAfterLossless = Math.floor(merged.getTotalIndices() / 3);

      // Decimation via compressActiveModel must preserve both subMeshes & MultiMaterial
      await service.compressActiveModel({
        preset: 'decimate_50',
        simplifyMesh: true,
        simplifyRatio: 0.5,
      });
      expect(merged.material).toBeInstanceOf(MultiMaterial);
      expect(merged.subMeshes.length).toBe(2);
      expect(merged.subMeshes[0].materialIndex).toBe(0);
      expect(merged.subMeshes[1].materialIndex).toBe(1);
      expect(Math.floor(merged.getTotalIndices() / 3)).toBeLessThan(facesAfterLossless);

      // First undo restores pre-decimation state; second undo restores original pre-lossless state
      service.undo();
      expect(merged.material).toBeInstanceOf(MultiMaterial);
      expect(merged.subMeshes.length).toBe(2);
      expect(Math.floor(merged.getTotalIndices() / 3)).toBe(facesAfterLossless);

      service.undo();
      expect(merged.material).toBeInstanceOf(MultiMaterial);
      expect(merged.subMeshes.length).toBe(2);
      expect(Math.floor(merged.getTotalIndices() / 3)).toBe(initialFaces);
    });
  });

  describe('1b. Texture Optimization & PBR Data Map Preservation', () => {
    it('identifies PBR data textures and preserves texture metadata across conversion', async () => {
      const pbr = new PBRMaterial('pbrTexMat', scene);

      const albedoTex = new Texture('data:image/png;base64,iVBORw0KGgo=', scene, false, false);
      albedoTex.name = 'albedo_color';
      albedoTex.gammaSpace = true;
      albedoTex.uScale = 2.5;
      albedoTex.vScale = 3.0;
      albedoTex.uOffset = 0.25;
      albedoTex.wrapU = Texture.MIRROR_ADDRESSMODE;
      albedoTex.coordinatesIndex = 1;
      albedoTex.level = 0.8;

      const ormTex = new Texture('data:image/png;base64,iVBORw0KGgo=', scene, false, false);
      ormTex.name = 'material_metallicRoughness';
      ormTex.gammaSpace = false;

      pbr.albedoTexture = albedoTex;
      pbr.metallicTexture = ormTex;

      expect(service.isPBRDataTexture(albedoTex)).toBe(false);
      expect(service.isPBRDataTexture(ormTex)).toBe(true);

      // Stub size & source so jsdom canvas conversion works without real image decoding
      const mockCanvas = document.createElement('canvas');
      mockCanvas.width = 64;
      mockCanvas.height = 64;
      const mockCtx = {
        drawImage: () => {},
        save: () => {},
        restore: () => {},
        translate: () => {},
        scale: () => {},
        createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }),
        putImageData: () => {},
      };
      const origGetContext = HTMLCanvasElement.prototype.getContext;
      const origToDataURL = HTMLCanvasElement.prototype.toDataURL;
      HTMLCanvasElement.prototype.getContext = (() => mockCtx) as any;
      HTMLCanvasElement.prototype.toDataURL = ((mime?: string) => `data:${mime || 'image/png'};base64,AAAA`) as any;

      const origAlbedoInternal = (albedoTex as any)._texture;
      const origOrmInternal = (ormTex as any)._texture;

      try {
        (albedoTex as any).getSize = () => ({ width: 512, height: 512 });
        (albedoTex as any)._texture = { _source: mockCanvas, generateMipMaps: true, _gammaSpace: true };
        (ormTex as any).getSize = () => ({ width: 512, height: 512 });
        (ormTex as any)._texture = { _source: mockCanvas, generateMipMaps: true, _gammaSpace: false };

        // PBR data texture within maxResolution should be skipped when preserveDataPrecision is true
        const skippedOrm = await service.convertTextureToWebP(ormTex, 0.8, 1024, {
          preserveDataPrecision: true,
        });
        expect(skippedOrm).toBeNull();

        // PBR data texture exceeding maxResolution should be resized losslessly as PNG with gammaSpace=false
        const resizedOrm = await service.convertTextureToWebP(ormTex, 0.8, 256, {
          preserveDataPrecision: true,
        });
        expect(resizedOrm).not.toBeNull();
        expect(resizedOrm!.url).toContain('data:image/png');
        expect(resizedOrm!.gammaSpace).toBe(false);
        expect(resizedOrm!.invertY).toBe(false);
        expect(resizedOrm!.name).toBe('material_metallicRoughness');

        // Color albedo texture should convert to WebP while preserving all UV/color/sampler metadata
        const webpAlbedo = await service.convertTextureToWebP(albedoTex, 0.8, 1024, {
          preserveDataPrecision: true,
        });
        expect(webpAlbedo).not.toBeNull();
        expect(webpAlbedo!.url).toContain('data:image/webp');
        expect(webpAlbedo!.name).toBe('albedo_color');
        expect(webpAlbedo!.gammaSpace).toBe(true);
        expect(webpAlbedo!.invertY).toBe(false);
        expect(webpAlbedo!.uScale).toBe(2.5);
        expect(webpAlbedo!.vScale).toBe(3.0);
        expect(webpAlbedo!.uOffset).toBe(0.25);
        expect(webpAlbedo!.wrapU).toBe(Texture.MIRROR_ADDRESSMODE);
        expect(webpAlbedo!.coordinatesIndex).toBe(1);
        expect(webpAlbedo!.level).toBe(0.8);

        // replaceTextureInAllMaterials should update PBR slots including clearCoat & metallicTexture
        pbr.clearCoat.texture = ormTex;
        service.replaceTextureInAllMaterials(ormTex, resizedOrm!);
        expect(pbr.metallicTexture).toBe(resizedOrm);
        expect(pbr.clearCoat.texture).toBe(resizedOrm);
      } finally {
        (albedoTex as any)._texture = origAlbedoInternal;
        (ormTex as any)._texture = origOrmInternal;
        HTMLCanvasElement.prototype.getContext = origGetContext;
        HTMLCanvasElement.prototype.toDataURL = origToDataURL;
      }
    });
  });

  describe('2. MeshEditorService Model Compression & Undo History', () => {
    it('compresses active scene meshes in-place with undo and redo support', async () => {
      const box1 = MeshBuilder.CreateBox('box1', { size: 1 }, scene);
      service.importedMeshes = [box1];
      service.selectMesh(box1);

      const initialVerts = box1.getTotalVertices();
      expect(initialVerts).toBe(24);

      const stats = await service.compressActiveModel({ preset: 'lossless' });
      expect(stats.meshCount).toBe(1);
      expect(service.canUndo()).toBe(true);

      // Trigger undo
      service.undo();
      expect(box1.getTotalVertices()).toBe(initialVerts);

      // Trigger redo
      service.redo();
      expect(box1.getTotalVertices()).toBe(stats.compressedVertices);
    });

    it('exports compressed active model to format blob', async () => {
      const sphere = MeshBuilder.CreateSphere('exportSphere', { diameter: 1 }, scene);
      service.importedMeshes = [sphere];
      service.selectMesh(sphere);

      const exported = await service.exportCompressedActiveModel({
        exportFormat: 'obj',
      });

      expect(exported.filename).toBe('model.obj');
      expect(exported.blob).toBeInstanceOf(Blob);
      expect(exported.size).toBeGreaterThan(0);
    });
  });

  describe('3. Export Compression & Optimize Action UI Integration', () => {
    let app: MeshEditorApp;
    let container: HTMLDivElement;

    beforeEach(() => {
      container = document.createElement('div');
      document.body.appendChild(container);
      app = new MeshEditorApp({ container, engine });
    });

    afterEach(() => {
      app.dispose();
      container.remove();
    });

    it('no longer registers standalone compress_model or texture_optimizer editor tools', () => {
      expect(app.getToolByName('compress_model')).toBeUndefined();
      expect(app.getToolByName('texture_optimizer')).toBeUndefined();
    });

    it('exposes geometry compression and WebP texture optimization controls inside the Export modal', () => {
      app.openExportDialog();

      const modal = container.querySelector('#exportModal') as HTMLElement | null;
      expect(modal?.classList.contains('active')).toBe(true);

      const presetSelect = container.querySelector('#exportCompressionPreset') as HTMLSelectElement;
      expect(presetSelect).not.toBeNull();
      expect(presetSelect.value).toBe('none');

      presetSelect.value = 'draco_balanced';
      presetSelect.dispatchEvent(new Event('change'));
      const desc = container.querySelector('#exportCompressionDesc');
      expect(desc?.textContent).toContain('Khronos Draco');

      presetSelect.value = 'custom';
      presetSelect.dispatchEvent(new Event('change'));
      const advanced = container.querySelector('#exportCompressionAdvanced') as HTMLElement | null;
      expect(advanced?.style.display).not.toBe('none');

      const chkTex = container.querySelector('#chkExportOptimizeTextures') as HTMLInputElement;
      const texControls = container.querySelector('#exportTextureOptControls') as HTMLElement | null;
      expect(chkTex).not.toBeNull();
      chkTex.checked = true;
      chkTex.dispatchEvent(new Event('change'));
      expect(texControls?.style.display).toBe('block');

      app.closeExportDialog();
    });

    it('opens the Optimize Mesh & Textures action modal from the Actions menu', () => {
      const btnAction = container.querySelector('#btnOptimizeModelAction') as HTMLButtonElement;
      expect(btnAction).not.toBeNull();

      btnAction.click();

      const modal = container.querySelector('#optimizeActionModal') as HTMLElement | null;
      expect(modal?.classList.contains('active')).toBe(true);
      expect(modal?.querySelector('#optimizeActionPreset')).not.toBeNull();
      expect(modal?.querySelector('#chkOptimizeActionTextures')).not.toBeNull();
      expect(modal?.querySelector('#btnConfirmOptimizeAction')).not.toBeNull();

      app.closeOptimizeActionDialog();
      expect(modal?.classList.contains('active')).toBe(false);
    });
  });
});

