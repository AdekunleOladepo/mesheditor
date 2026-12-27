import { Color3, MeshBuilder, NullEngine, PBRMaterial, Texture } from '@babylonjs/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MeshEditorService } from '../../src/MeshEditorService';
import {
  applyAIMaterialSpec,
  buildAIMaterialSystemPrompt,
  capturePbrMaterialSnapshot,
  hasProceduralMaterialRecipe,
  inspectMaterialForAI,
  parseAIMaterialResponse,
  rerollProceduralMaterialSeed,
  restorePbrMaterialSnapshot,
} from '../../src/materials/AIMaterialAssistant';
import { CreateMaterialTool } from '../../src/tools/builtin/CreateMaterialTool';
import { MaterialEditorTool } from '../../src/tools/editor/MaterialEditorTool';
import {
  FALLBACK_1X1_PNG,
  ProceduralWeatheringType,
  synthesizePbrTextureBuffers,
} from '../../src/tools/textureUtils';

describe('AI Material Assistant & Procedural Weathering (Phase 1 & 2)', () => {
  let canvas: HTMLCanvasElement;
  let engine: NullEngine;
  let service: MeshEditorService;

  beforeEach(() => {
    localStorage.clear();
    canvas = document.createElement('canvas');
    canvas.id = 'renderCanvas';
    canvas.width = 640;
    canvas.height = 480;
    document.body.appendChild(canvas);
    engine = new NullEngine();
    service = new MeshEditorService(canvas, {}, engine);
  });

  afterEach(() => {
    service.dispose();
    canvas.remove();
    document.body.innerHTML = '';
  });

  describe('1. Phase 2 Procedural Weathering Overlays', () => {
    it('applies weathering overlays (rust, moss, scratches, patina, wear) across albedo, roughness, and height/normals while staying PBR-safe', () => {
      const base = synthesizePbrTextureBuffers({
        type: 'painted_metal',
        size: 32,
        seed: 4242,
        primaryColor: '#2d6b7a',
        baseRoughness: 0.35,
      });

      const types: ProceduralWeatheringType[] = ['rust', 'moss', 'scratches', 'patina', 'wear'];
      for (const wType of types) {
        const weathered = synthesizePbrTextureBuffers({
          type: 'painted_metal',
          size: 32,
          seed: 4242,
          primaryColor: '#2d6b7a',
          baseRoughness: 0.35,
          weathering: { type: wType, amount: 0.65 },
        });

        let albedoDiffCount = 0;
        let heightDiffCount = 0;
        for (let i = 0; i < base.width * base.height; i++) {
          const idx = i * 4;
          expect(weathered.albedoRgba[idx]).toBeGreaterThanOrEqual(30);
          expect(weathered.albedoRgba[idx]).toBeLessThanOrEqual(240);
          expect(weathered.albedoRgba[idx + 1]).toBeGreaterThanOrEqual(30);
          expect(weathered.albedoRgba[idx + 1]).toBeLessThanOrEqual(240);
          expect(weathered.albedoRgba[idx + 2]).toBeGreaterThanOrEqual(30);
          expect(weathered.albedoRgba[idx + 2]).toBeLessThanOrEqual(240);

          if (
            weathered.albedoRgba[idx] !== base.albedoRgba[idx] ||
            weathered.albedoRgba[idx + 1] !== base.albedoRgba[idx + 1] ||
            weathered.albedoRgba[idx + 2] !== base.albedoRgba[idx + 2]
          ) {
            albedoDiffCount++;
          }
          if (Math.abs(weathered.heights[i] - base.heights[i]) > 1e-4) {
            heightDiffCount++;
          }
        }

        expect(albedoDiffCount).toBeGreaterThan(20);
        if (wType !== 'wear') {
          expect(heightDiffCount).toBeGreaterThan(10);
        }
      }
    });

    it('is deterministic for the same seed and changes when seed changes', () => {
      const a = synthesizePbrTextureBuffers({
        type: 'stone',
        size: 32,
        seed: 777,
        weathering: { type: 'moss', amount: 0.5 },
      });
      const b = synthesizePbrTextureBuffers({
        type: 'stone',
        size: 32,
        seed: 777,
        weathering: { type: 'moss', amount: 0.5 },
      });
      const c = synthesizePbrTextureBuffers({
        type: 'stone',
        size: 32,
        seed: 888,
        weathering: { type: 'moss', amount: 0.5 },
      });

      expect(Array.from(a.albedoRgba)).toEqual(Array.from(b.albedoRgba));
      expect(Array.from(a.albedoRgba)).not.toEqual(Array.from(c.albedoRgba));
    });
  });

  describe('2. Prompt Building & Strict JSON Parsing', () => {
    it('parses fenced JSON responses and sanitizes invalid/out-of-range fields', () => {
      const reply = [
        'Here is your PBR material:',
        '```json',
        JSON.stringify({
          explanation: 'Created weathered brushed brass with patina.',
          spec: {
            materialName: 'Mat_WeatheredBrass',
            materialPreset: 'brass',
            roughness: 1.8,
            metallic: 0.92,
            emissiveIntensity: 2.5,
            transmission: 0.1,
            proceduralTexture: {
              type: 'metal',
              palette: ['#8a6a2a', '#c9a24c', '#e6ca7a'],
              seed: 9001,
              weathering: {
                type: 'patina',
                amount: 0.45,
              },
            },
          },
        }),
        '```',
      ].join('\n');

      const parsed = parseAIMaterialResponse(reply);
      expect(parsed.explanation).toContain('weathered brushed brass');
      expect(parsed.spec).not.toBeNull();
      expect(parsed.spec?.materialName).toBe('Mat_WeatheredBrass');
      expect(parsed.spec?.materialPreset).toBe('brass');
      expect(parsed.spec?.roughness).toBe(1);
      expect(parsed.spec?.metallic).toBe(0.92);
      expect(parsed.spec?.emissiveIntensity).toBe(2.5);
      expect(parsed.spec?.proceduralTexture?.type).toBe('metal');
      expect(parsed.spec?.proceduralTexture?.seed).toBe(9001);
      expect(parsed.spec?.proceduralTexture?.weathering?.type).toBe('patina');
      expect(parsed.spec?.proceduralTexture?.weathering?.amount).toBe(0.45);
    });

    it('gracefully handles non-JSON replies', () => {
      const parsed = parseAIMaterialResponse('Sorry, I cannot help with that.');
      expect(parsed.spec).toBeNull();
      expect(parsed.explanation).toContain('Sorry');
    });

    it('injects live PBR state and patch rules into modify system prompt', () => {
      const mat = new PBRMaterial('Mat_HeroArmor', service.scene);
      mat.roughness = 0.28;
      mat.metallic = 0.9;
      mat.clearCoat.isEnabled = true;
      mat.clearCoat.intensity = 0.6;

      const ctx = inspectMaterialForAI(mat, 'HeroChest');
      expect(ctx?.materialName).toBe('Mat_HeroArmor');
      expect(ctx?.meshName).toBe('HeroChest');
      expect(ctx?.clearcoat?.enabled).toBe(true);

      const prompt = buildAIMaterialSystemPrompt('modify', ctx, true);
      expect(prompt).toContain('MODE: MODIFY EXISTING MATERIAL (PATCH SEMANTICS)');
      expect(prompt).toContain('Mat_HeroArmor');
      expect(prompt).toContain('PRESERVE EXISTING TEXTURES');
    });
  });

  describe('3. Patch Semantics, Undo Snapshots & Seed Variation', () => {
    it('creates a full PBR material with glass transmission, emissiveIntensity, procedural maps, and metadata', () => {
      const mat = new PBRMaterial('Mat_FrostedCrystal', service.scene);
      const res = applyAIMaterialSpec(
        mat,
        {
          materialPreset: 'frosted_glass',
          albedoColor: '#cde6f2',
          roughness: 0.42,
          transmission: 0.85,
          ior: 1.52,
          alpha: 0.62,
          emissiveColor: '#2266aa',
          emissiveIntensity: 1.6,
          proceduralTexture: {
            type: 'stone',
            size: 32,
            seed: 555,
            weathering: { type: 'dust', amount: 0.25 },
          },
        },
        { mode: 'create', allowProceduralMaps: true, createNormalMaps: true }
      );

      expect(res.generatedProceduralMaps).toBe(true);
      expect(mat.subSurface.isRefractionEnabled).toBe(true);
      expect(mat.subSurface.refractionIntensity).toBeCloseTo(0.85, 3);
      expect(mat.indexOfRefraction).toBeCloseTo(1.52, 3);
      expect(mat.emissiveIntensity).toBeCloseTo(1.6, 3);
      expect(mat.albedoTexture).not.toBeNull();
      expect(mat.bumpTexture).not.toBeNull();
      expect(hasProceduralMaterialRecipe(mat)).toBe(true);
      expect(mat.metadata?.aiMaterialSpec?.proceduralTexture?.seed).toBe(555);
    });

    it('preserves existing textures and untouched values in modify mode, and supports Undo/Redo snapshots', () => {
      const mat = new PBRMaterial('Mat_CustomTex', service.scene);
      mat.albedoColor = Color3.FromHexString('#886644');
      mat.roughness = 0.72;
      mat.metallic = 0.15;
      const customTex = new Texture(FALLBACK_1X1_PNG, service.scene);
      customTex.name = 'painted_albedo.png';
      mat.albedoTexture = customTex;

      const beforeSnap = capturePbrMaterialSnapshot(mat);

      // Modify only wetness (clearcoat + lower roughness), without touching texture or metallic
      applyAIMaterialSpec(
        mat,
        {
          roughness: 0.2,
          clearcoat: 0.8,
          clearcoatRoughness: 0.08,
        },
        { mode: 'modify', allowProceduralMaps: true }
      );

      expect(mat.albedoTexture).toBe(customTex);
      expect(mat.metallic).toBeCloseTo(0.15, 3);
      expect(mat.roughness).toBeCloseTo(0.2, 3);
      expect(mat.clearCoat.isEnabled).toBe(true);
      expect(mat.clearCoat.intensity).toBeCloseTo(0.8, 3);

      // Undo restores exact prior state
      restorePbrMaterialSnapshot(mat, beforeSnap);
      expect(mat.roughness).toBeCloseTo(0.72, 3);
      expect(mat.clearCoat.isEnabled).toBe(false);
      expect(mat.albedoTexture).toBe(customTex);
    });

    it('rerolls procedural seed without calling LLM', () => {
      const mat = new PBRMaterial('Mat_Wood', service.scene);
      applyAIMaterialSpec(
        mat,
        {
          materialPreset: 'varnished_wood',
          proceduralTexture: { type: 'wood', size: 32, seed: 101 },
        },
        { mode: 'create', allowProceduralMaps: true }
      );

      const newSeed = rerollProceduralMaterialSeed(mat, 202);
      expect(newSeed).toBe(202);
      expect(mat.metadata?.aiMaterialSpec?.proceduralTexture?.seed).toBe(202);
    });
  });

  describe('4. CreateMaterialTool (modeler_create_material) Patch & Weathering Support', () => {
    it('supports mode="update" without clobbering existing properties or textures, and supports weathering', () => {
      const tool = new CreateMaterialTool();
      const context = {
        scene: service.scene,
        service,
        materialRegistry: new Map<string, PBRMaterial>(),
        aiAgent: { config: { createTextures: true, createNormalMaps: true } },
      } as any;

      tool.execute(
        {
          materialName: 'Mat_PatchTest',
          albedoColor: '#3a5f78',
          roughness: 0.65,
          metallic: 0.8,
          emissiveIntensity: 1.4,
          proceduralTexture: {
            type: 'painted_metal',
            size: 32,
            seed: 333,
            weathering: { type: 'rust', amount: 0.4 },
          },
        },
        context
      );

      const mat = context.materialRegistry.get('Mat_PatchTest')!;
      expect(mat).toBeDefined();
      const firstAlbedoTex = mat.albedoTexture;
      expect(firstAlbedoTex).not.toBeNull();
      expect(mat.emissiveIntensity).toBeCloseTo(1.4, 3);
      expect(mat.metadata?.aiMaterialSpec?.proceduralTexture?.weathering?.type).toBe('rust');

      // Patch only clearcoat via mode="update"
      tool.execute(
        {
          materialName: 'Mat_PatchTest',
          mode: 'update',
          clearcoat: 0.9,
        },
        context
      );

      expect(mat.roughness).toBeCloseTo(0.65, 3);
      expect(mat.metallic).toBeCloseTo(0.8, 3);
      expect(mat.albedoTexture).toBe(firstAlbedoTex);
      expect(mat.clearCoat.isEnabled).toBe(true);
      expect(mat.clearCoat.intensity).toBeCloseTo(0.9, 3);
    });
  });

  describe('5. MaterialEditorTool UI Integration', () => {
    it('renders AI Material Assistant UI, runs mocked AI Create & Modify flows with Undo/Redo', async () => {
      const mesh = MeshBuilder.CreateBox('TestBox', { size: 1 }, service.scene);
      const initialMat = new PBRMaterial('Mat_Initial', service.scene);
      initialMat.roughness = 0.8;
      initialMat.metallic = 0.0;
      mesh.material = initialMat;
      service.selectMesh(mesh);

      const tool = new MaterialEditorTool();
      const dialog = tool.renderView(document.body);
      expect(dialog).not.toBeNull();

      const sendPlainChat = vi
        .fn()
        .mockResolvedValueOnce(
          JSON.stringify({
            explanation: 'Made the material rain-slicked with glossy clearcoat.',
            spec: { roughness: 0.18, clearcoat: 0.85, clearcoatRoughness: 0.08 },
          })
        )
        .mockResolvedValueOnce(
          JSON.stringify({
            explanation: 'Created mossy cobblestone PBR material.',
            spec: {
              materialName: 'Mat_MossyStone',
              materialPreset: 'natural_stone',
              roughness: 0.82,
              proceduralTexture: {
                type: 'stone',
                size: 32,
                seed: 404,
                weathering: { type: 'moss', amount: 0.5 },
              },
            },
          })
        );

      const appMock: any = {
        service,
        getElement: (id: string) => document.getElementById(id),
        refreshIcons: vi.fn(),
        showToast: vi.fn(),
        renderActiveMaterialTextures: vi.fn(),
        renderEmbeddedTextures: vi.fn(),
      };
      (service as any).aiAgent = {
        sendPlainChat,
        materialRegistry: new Map<string, PBRMaterial>(),
      };

      tool.onOpen(appMock);

      // 1) Modify current material
      const promptInput = document.getElementById('aiMaterialPromptInput') as HTMLTextAreaElement;
      const btnGenerate = document.getElementById('btnAiMaterialGenerate') as HTMLButtonElement;
      const btnStop = document.getElementById('btnAiMaterialStop') as HTMLButtonElement;
      const btnCreateMode = document.getElementById('btnAiMaterialModeCreate') as HTMLButtonElement;
      const btnVariation = document.getElementById('btnAiMaterialVariation') as HTMLButtonElement;

      expect(btnStop.textContent?.trim()).toBe('');
      expect(btnStop.title).toContain('Stop');
      expect(btnStop.getAttribute('aria-label')).toContain('Stop');

      promptInput.value = 'Make it wet and glossy';
      btnGenerate.click();
      await vi.waitFor(() => expect(sendPlainChat).toHaveBeenCalledTimes(1));
      await new Promise((r) => setTimeout(r, 10));

      expect(btnGenerate.disabled).toBe(false);
      expect(btnStop.style.display).toBe('none');
      expect(initialMat.roughness).toBeCloseTo(0.18, 3);
      expect(initialMat.clearCoat.isEnabled).toBe(true);
      expect(initialMat.clearCoat.intensity).toBeCloseTo(0.85, 3);

      // Undo reverts the AI edit
      service.undo();
      expect(initialMat.roughness).toBeCloseTo(0.8, 3);
      expect(initialMat.clearCoat.isEnabled).toBe(false);

      // 2) Switch to Create New mode and generate procedural weathered material
      btnCreateMode.click();
      promptInput.value = 'Mossy cobblestone';
      btnGenerate.click();
      await vi.waitFor(() => expect(sendPlainChat).toHaveBeenCalledTimes(2));
      await new Promise((r) => setTimeout(r, 10));

      expect(btnGenerate.disabled).toBe(false);
      expect(mesh.material?.name).toBe('Mat_MossyStone');
      expect(mesh.material instanceof PBRMaterial).toBe(true);
      tool.onUpdateUI(appMock);
      expect(btnGenerate.disabled).toBe(false);
      expect(btnVariation.disabled).toBe(false);

      // Ensure Generate button does not stay disabled even if selection clears
      service.selectMesh(null);
      tool.onUpdateUI(appMock);
      expect(btnGenerate.disabled).toBe(false);
      service.selectMesh(mesh);
      tool.onUpdateUI(appMock);

      // Click Variation to reroll seed without calling LLM
      const seedBefore = (mesh.material as PBRMaterial).metadata?.aiMaterialSpec?.proceduralTexture?.seed;
      btnVariation.click();
      expect(sendPlainChat).toHaveBeenCalledTimes(2);
      const seedAfter = (mesh.material as PBRMaterial).metadata?.aiMaterialSpec?.proceduralTexture?.seed;
      expect(seedAfter).not.toBe(seedBefore);
    });

    it('supports 4 tabs, empty state without mesh, Library-mode AI creation, and independent-UV cloning with Undo/Redo', async () => {
      const tool = new MaterialEditorTool();
      const dialog = tool.renderView(document.body);
      expect(dialog).not.toBeNull();

      const sendPlainChat = vi
        .fn()
        .mockResolvedValueOnce(
          JSON.stringify({
            explanation: 'Created brushed brass PBR material.',
            spec: {
              materialName: 'Mat_BrushedBrass',
              albedoColor: '#c9a24b',
              roughness: 0.32,
              metallic: 0.92,
              proceduralTexture: { type: 'metal', size: 32, seed: 101 },
            },
          })
        )
        .mockResolvedValueOnce(
          JSON.stringify({
            explanation: 'Created weathered oak PBR material.',
            spec: {
              materialName: 'Mat_WeatheredOak',
              albedoColor: '#6e4e35',
              roughness: 0.78,
              metallic: 0.0,
              proceduralTexture: { type: 'wood', size: 32, seed: 202 },
            },
          })
        );

      const appMock: any = {
        service,
        getElement: (id: string) => document.getElementById(id),
        refreshIcons: vi.fn(),
        showToast: vi.fn(),
        renderActiveMaterialTextures: vi.fn(),
        renderEmbeddedTextures: vi.fn(),
      };
      (service as any).aiAgent = {
        sendPlainChat,
        materialRegistry: new Map<string, PBRMaterial>(),
      };

      // No mesh selected initially -> Active tab shows empty state
      service.selectMesh(null);
      tool.onOpen(appMock);

      const emptyState = document.getElementById('materialActiveEmptyState') as HTMLElement;
      const activeContent = document.getElementById('materialActiveContent') as HTMLElement;
      expect(emptyState.style.display).not.toBe('none');
      expect(activeContent.style.display).toBe('none');

      // Tab navigation: Active -> Library -> Textures -> AI Assist
      const tabActive = document.getElementById('matTabActive') as HTMLButtonElement;
      const tabLibrary = document.getElementById('matTabLibrary') as HTMLButtonElement;
      const tabTextures = document.getElementById('matTabTextures') as HTMLButtonElement;
      const tabAI = document.getElementById('matTabAI') as HTMLButtonElement;
      const paneActive = document.getElementById('matPaneActive') as HTMLElement;
      const paneLibrary = document.getElementById('matPaneLibrary') as HTMLElement;
      const paneTextures = document.getElementById('matPaneTextures') as HTMLElement;
      const paneAI = document.getElementById('matPaneAI') as HTMLElement;

      expect(tabActive.getAttribute('aria-selected')).toBe('true');
      expect(paneActive.hidden).toBe(false);
      expect(paneLibrary.hidden).toBe(true);
      expect(paneTextures.hidden).toBe(true);
      expect(paneAI.hidden).toBe(true);

      // Keyboard ArrowRight switches Active -> Library
      const tabsBar = document.getElementById('materialTabsBar') as HTMLElement;
      tabsBar.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
      expect(tabLibrary.getAttribute('aria-selected')).toBe('true');
      expect(paneLibrary.hidden).toBe(false);
      expect(paneActive.hidden).toBe(true);

      // Click AI Assist tab and prompt 2 materials WITHOUT selecting any mesh
      tabAI.click();
      expect(tabAI.getAttribute('aria-selected')).toBe('true');
      expect(paneAI.hidden).toBe(false);

      const btnModify = document.getElementById('btnAiMaterialModeModify') as HTMLButtonElement;
      const promptInput = document.getElementById('aiMaterialPromptInput') as HTMLTextAreaElement;
      const btnGenerate = document.getElementById('btnAiMaterialGenerate') as HTMLButtonElement;
      expect(btnModify.disabled).toBe(true);
      expect(btnGenerate.disabled).toBe(false);

      promptInput.value = 'Brushed brass metal';
      btnGenerate.click();
      await vi.waitFor(() => expect(sendPlainChat).toHaveBeenCalledTimes(1));
      await new Promise((r) => setTimeout(r, 10));

      promptInput.value = 'Weathered dark oak wood';
      btnGenerate.click();
      await vi.waitFor(() => expect(sendPlainChat).toHaveBeenCalledTimes(2));
      await new Promise((r) => setTimeout(r, 10));

      // Both materials exist in scene library as Unused
      const libMaterials = service.getSceneMaterialsInfo();
      const brassInfo = libMaterials.find((m) => m.name === 'Mat_BrushedBrass');
      const oakInfo = libMaterials.find((m) => m.name === 'Mat_WeatheredOak');
      expect(brassInfo).toBeDefined();
      expect(oakInfo).toBeDefined();
      expect(brassInfo!.meshCount).toBe(0);
      expect(oakInfo!.meshCount).toBe(0);

      // Switch to Library tab and verify cards rendered
      tabLibrary.click();
      const libCountBadge = document.getElementById('matTabLibraryCount') as HTMLElement;
      expect(Number(libCountBadge.textContent)).toBeGreaterThanOrEqual(2);

      // Create two meshes and assign Brass to meshA, then Clone & Apply Brass to meshB with independent UVs
      const meshA = MeshBuilder.CreateBox('BoxA', { size: 1 }, service.scene);
      const meshB = MeshBuilder.CreateBox('BoxB', { size: 1 }, service.scene);
      const brassMat = service.getMaterialByUniqueId(brassInfo!.uniqueId) as PBRMaterial;
      expect(brassMat).not.toBeNull();

      service.selectMesh(meshA);
      service.assignMaterialToSelected(brassMat);
      expect(meshA.material).toBe(brassMat);

      // Assigning same material to meshB marks it as Shared (2)
      service.selectMesh(meshB);
      service.assignMaterialToSelected(brassMat);
      tool.onUpdateUI(appMock);

      const sharedBadge = document.getElementById('materialContextSharedBadge') as HTMLElement;
      expect(sharedBadge.style.display).not.toBe('none');
      expect(sharedBadge.textContent).toContain('Shared (2)');

      // Clone for independent UVs on meshB
      const clonedMat = service.cloneMaterial(brassMat, { assignToSelected: true }) as PBRMaterial;
      expect(clonedMat).not.toBeNull();
      expect(clonedMat).not.toBe(brassMat);
      expect(meshB.material).toBe(clonedMat);
      expect(meshA.material).toBe(brassMat);

      // Verify independent Texture instances for UV transforms!
      expect(brassMat.albedoTexture).toBeTruthy();
      expect(clonedMat.albedoTexture).toBeTruthy();
      expect(clonedMat.albedoTexture).not.toBe(brassMat.albedoTexture);

      (brassMat.albedoTexture as any).uScale = 1;
      (clonedMat.albedoTexture as any).uScale = 4;
      expect((brassMat.albedoTexture as any).uScale).toBe(1);
      expect((clonedMat.albedoTexture as any).uScale).toBe(4);

      // Undo reverts clone assignment & removes clone from scene; Redo restores it
      service.undo();
      expect(meshB.material).toBe(brassMat);
      expect(service.getSceneMaterials().includes(clonedMat)).toBe(false);

      service.redo();
      expect(meshB.material).toBe(clonedMat);
      expect(service.getSceneMaterials().includes(clonedMat)).toBe(true);

      // Delete Oak material from library and Undo restores it
      const oakMat = service.getMaterialByUniqueId(oakInfo!.uniqueId)!;
      expect(service.deleteSceneMaterial(oakMat)).toBe(true);
      expect(service.getSceneMaterials().includes(oakMat)).toBe(false);
      service.undo();
      expect(service.getSceneMaterials().includes(oakMat)).toBe(true);
    });

    it('binds Create with AI and AI Assist tab when maximized in an empty scene (Dock/Stackpanel expand)', () => {
      const tool = new MaterialEditorTool();
      const dialog = tool.renderView(document.body);
      expect(dialog).not.toBeNull();

      const appMock: any = {
        service,
        getElement: (id: string) => document.getElementById(id),
        refreshIcons: vi.fn(),
        showToast: vi.fn(),
        renderActiveMaterialTextures: vi.fn(),
        renderEmbeddedTextures: vi.fn(),
      };

      // Simulate expanding a minimized Material dialog in an empty scene without prior onOpen/onUpdateUI
      service.selectMesh(null);
      tool.onMaximize(appMock);

      const btnEmptyOpenAI = document.getElementById('btnEmptyOpenAI') as HTMLButtonElement;
      const tabActive = document.getElementById('matTabActive') as HTMLButtonElement;
      const tabAI = document.getElementById('matTabAI') as HTMLButtonElement;
      const paneActive = document.getElementById('matPaneActive') as HTMLElement;
      const paneAI = document.getElementById('matPaneAI') as HTMLElement;
      const btnCreateMode = document.getElementById('btnAiMaterialModeCreate') as HTMLButtonElement;
      const btnGenerate = document.getElementById('btnAiMaterialGenerate') as HTMLButtonElement;

      expect(paneActive.hidden).toBe(false);
      expect(paneAI.hidden).toBe(true);

      // Clicking "Create with AI" in the empty state opens AI Assist tab in Create mode
      btnEmptyOpenAI.click();
      expect(tabAI.getAttribute('aria-selected')).toBe('true');
      expect(paneAI.hidden).toBe(false);
      expect(paneActive.hidden).toBe(true);
      expect(btnCreateMode.getAttribute('aria-pressed')).toBe('true');
      expect(btnGenerate.disabled).toBe(false);

      // Switch back to Active tab and click the "AI Assist" tab button directly
      tabActive.click();
      expect(paneActive.hidden).toBe(false);
      expect(paneAI.hidden).toBe(true);

      tabAI.click();
      expect(tabAI.getAttribute('aria-selected')).toBe('true');
      expect(paneAI.hidden).toBe(false);
    });
  });
});
