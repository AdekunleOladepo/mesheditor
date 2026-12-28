import { Matrix, Mesh, MeshBuilder, NullEngine, VertexData } from '@babylonjs/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MeshEditorApp } from '../../src/MeshEditorApp';
import { MeshEditorService } from '../../src/MeshEditorService';
import {
  AssetPackPlan,
  AssetPackRunner,
  createDefaultSettings,
  createDefaultStyleBible,
} from '../../src/assetPack';
import { ParametricRunner, PARAMETRIC_STARTER_BLUEPRINTS } from '../../src/parametric';
import {
  extractSharedMeshNamePrefix,
  isEditOnlyDescription,
  pickSemanticSceneName,
  toSemanticSceneName,
} from '../../src/utils/sceneNameUtils';

describe('Semantic Scene Name & Bottom-Bar Polygon Stats for AI Tools', () => {
  let container: HTMLElement;
  let engine: NullEngine;
  let app: MeshEditorApp;

  beforeEach(() => {
    localStorage.clear();
    container = document.createElement('div');
    container.id = 'test-host';
    document.body.appendChild(container);

    engine = new NullEngine();
    app = new MeshEditorApp({
      container,
      engine,
      autoShowHelpOnFirstVisit: false,
    });
  });

  afterEach(() => {
    app.dispose();
    container.remove();
  });

  describe('sceneNameUtils', () => {
    it('extracts clean snake_case semantic names from English & German prompts and titles', () => {
      expect(
        toSemanticSceneName(
          'Build a medieval stone watchtower with a wooden roof, torches, and mossy stones.',
          { stripLeadingPromptVerbs: true }
        )
      ).toBe('medieval_stone_watchtower');

      expect(
        toSemanticSceneName('Create a 3D model of a cyberpunk sports car', {
          stripLeadingPromptVerbs: true,
        })
      ).toBe('cyberpunk_sports_car');

      expect(
        toSemanticSceneName('Baue eine alte Schatztruhe aus Holz mit Goldbeschlägen und Griffen', {
          stripLeadingPromptVerbs: true,
        })
      ).toBe('alte_schatztruhe_aus_holz');

      expect(toSemanticSceneName('Medieval Dungeon Props')).toBe('medieval_dungeon_props');
      expect(toSemanticSceneName('SciFiCargoCrate_root')).toBe('sci_fi_cargo_crate');
      expect(toSemanticSceneName('Cozy Bakery & Cafe')).toBe('cozy_bakery_cafe');
    });

    it('rejects generic placeholders and edit-only descriptions', () => {
      expect(toSemanticSceneName('untitled_scene')).toBe('');
      expect(toSemanticSceneName('AI Asset Pack')).toBe('');
      expect(toSemanticSceneName('Custom Style')).toBe('');
      expect(toSemanticSceneName('   ')).toBe('');

      expect(isEditOnlyDescription('Fix z-fighting on roof tiles')).toBe(true);
      expect(isEditOnlyDescription('Adjust metallic roughness')).toBe(true);
      expect(isEditOnlyDescription('Execute generated Babylon.js code block')).toBe(true);
      expect(isEditOnlyDescription('Run Babylon.js procedural script')).toBe(true);
      expect(isEditOnlyDescription('Build ornate wooden treasure chest')).toBe(false);

      expect(
        pickSemanticSceneName([
          { text: 'AI Asset Pack', stripLeadingPromptVerbs: false },
          { text: 'Medieval Tavern Props', stripLeadingPromptVerbs: false },
        ])
      ).toBe('medieval_tavern_props');

      expect(extractSharedMeshNamePrefix(['castle_wall', 'castle_tower', 'castle_gate'])).toBe(
        'castle'
      );
    });
  });

  describe('Polygon Counting Edge Cases (unindexed, thin instances, InstancedMesh)', () => {
    it('counts triangles for unindexed meshes (getTotalIndices === 0, getTotalVertices > 0)', () => {
      const unindexed = new Mesh('UnindexedTriangle', app.service.scene);
      const vd = new VertexData();
      vd.positions = [
        0, 0, 0, 1, 0, 0, 0, 1, 0,
        0, 0, 1, 1, 0, 1, 0, 1, 1,
      ];
      vd.applyToMesh(unindexed);
      expect(unindexed.getTotalIndices()).toBe(0);
      expect(unindexed.getTotalVertices()).toBe(6);

      app.service.importedMeshes.push(unindexed);
      app.service.updateStats();

      const statsPolys = container.querySelector('#statsPolys') as HTMLElement;
      const statsMeshes = container.querySelector('#statsMeshes') as HTMLElement;
      expect(statsMeshes.textContent).toBe('1');
      expect(statsPolys.textContent).toBe('2');
    });

    it('counts triangles for thin-instanced meshes and InstancedMesh instances with disabled prototype', () => {
      const thinBox = MeshBuilder.CreateBox('ThinCubes', { size: 1 }, app.service.scene);
      const baseTris = Math.floor(thinBox.getTotalIndices() / 3);
      expect(baseTris).toBe(12);
      const matBuffer = new Float32Array(3 * 16);
      Matrix.Translation(0, 0, 0).copyToArray(matBuffer, 0);
      Matrix.Translation(2, 0, 0).copyToArray(matBuffer, 16);
      Matrix.Translation(4, 0, 0).copyToArray(matBuffer, 32);
      thinBox.thinInstanceSetBuffer('matrix', matBuffer, 16);
      app.service.importedMeshes.push(thinBox);

      const proto = MeshBuilder.CreateBox('LeafProto', { size: 0.2 }, app.service.scene);
      proto.setEnabled(false);
      const inst1 = proto.createInstance('Leaf_1');
      const inst2 = proto.createInstance('Leaf_2');
      expect(inst1.isEnabled()).toBe(true);
      expect(inst2.isEnabled()).toBe(true);

      app.service.updateStats();

      const statsPolys = container.querySelector('#statsPolys') as HTMLElement;
      const statsMeshes = container.querySelector('#statsMeshes') as HTMLElement;
      // 1 thin-instanced mesh (3 * 12 = 36) + 2 InstancedMesh instances (2 * 12 = 24) = 60 tris, 3 meshes
      expect(statsMeshes.textContent).toBe('3');
      expect(statsPolys.textContent).toBe((3 * 12 + 2 * 12).toLocaleString());
    });
  });

  describe('AI Mesh Agent: semantic scene name + bottom-bar polygon stats', () => {
    it('sets a semantic scene name and updates bottom-bar polygons when generating meshes on untitled_scene', async () => {
      const aiAgent = app.service.aiAgent;
      aiAgent.config.baseUrl = 'http://mock-llm.local/v1';
      aiAgent.config.apiKey = 'test-key';
      aiAgent.config.model = 'mock-model';
      aiAgent.config.visualCritique = false;
      aiAgent.config.checkZFighting = false;

      let callIndex = 0;
      aiAgent.customFetch = vi.fn(async () => {
        callIndex++;
        if (callIndex === 1) {
          return new Response(
            JSON.stringify({
              choices: [
                {
                  message: {
                    role: 'assistant',
                    content: '',
                    tool_calls: [
                      {
                        id: 'call_1',
                        type: 'function',
                        function: {
                          name: 'modeler_execute_babylon_code',
                          arguments: JSON.stringify({
                            description: 'Build stylized wooden treasure chest',
                            code: `
                              const chest = MeshBuilder.CreateBox('chest_body', { width: 1.2, height: 0.7, depth: 0.8 }, scene);
                              chest.position.y = 0.35;
                              chest.convertToFlatShadedMesh();
                              return 'Built chest';
                            `,
                          }),
                        },
                      },
                    ],
                  },
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response(
          JSON.stringify({
            choices: [{ message: { role: 'assistant', content: 'Created your wooden treasure chest.' } }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }) as any;

      expect(app.service.getSceneName()).toBe(MeshEditorService.DEFAULT_SCENE_NAME);

      await aiAgent.runPrompt({ prompt: 'Build a stylized wooden treasure chest' });

      expect(app.service.getSceneName()).toBe('stylized_wooden_treasure_chest');
      const nameText = container.querySelector('#sceneNameText') as HTMLElement;
      expect(nameText.textContent).toBe('stylized_wooden_treasure_chest');

      const statsPolys = container.querySelector('#statsPolys') as HTMLElement;
      const statsMeshes = container.querySelector('#statsMeshes') as HTMLElement;
      expect(Number(statsMeshes.textContent)).toBeGreaterThan(0);
      expect(Number((statsPolys.textContent || '0').replace(/[^\d]/g, ''))).toBeGreaterThan(0);
    });

    it('preserves an existing custom scene name when AI Mesh Agent generates meshes', async () => {
      app.service.setSceneName('my_custom_level');
      const aiAgent = app.service.aiAgent;
      aiAgent.config.baseUrl = 'http://mock-llm.local/v1';
      aiAgent.config.apiKey = 'test-key';
      aiAgent.config.model = 'mock-model';
      aiAgent.config.visualCritique = false;
      aiAgent.config.checkZFighting = false;

      let callIndex = 0;
      aiAgent.customFetch = vi.fn(async () => {
        callIndex++;
        if (callIndex === 1) {
          return new Response(
            JSON.stringify({
              choices: [
                {
                  message: {
                    role: 'assistant',
                    content: '',
                    tool_calls: [
                      {
                        id: 'call_1',
                        type: 'function',
                        function: {
                          name: 'modeler_execute_babylon_code',
                          arguments: JSON.stringify({
                            description: 'Build glowing crystal pillar',
                            code: `const p = MeshBuilder.CreateCylinder('pillar', { height: 2, diameter: 0.6 }, scene); return 'ok';`,
                          }),
                        },
                      },
                    ],
                  },
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response(
          JSON.stringify({
            choices: [{ message: { role: 'assistant', content: 'Done.' } }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }) as any;

      await aiAgent.runPrompt({ prompt: 'Add a glowing crystal pillar' });
      expect(app.service.getSceneName()).toBe('my_custom_level');
    });

    it('ignores synthetic fallback code-block description ("Execute generated Babylon.js code block") and names scene from prompt', async () => {
      const aiAgent = app.service.aiAgent;
      aiAgent.config.baseUrl = 'http://mock-llm.local/v1';
      aiAgent.config.apiKey = 'test-key';
      aiAgent.config.model = 'mock-model';
      aiAgent.config.visualCritique = false;
      aiAgent.config.checkZFighting = false;

      // Simulate an LLM response that emits a fenced JS code block (triggers fallback description)
      aiAgent.customFetch = vi.fn(async () => {
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  role: 'assistant',
                  content:
                    '```javascript\nconst hull = MeshBuilder.CreateBox("spaceship_hull", { width: 2, height: 0.6, depth: 3 }, scene);\nhull.position.y = 0.3;\nreturn "Built spaceship";\n```',
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }) as any;

      expect(app.service.getSceneName()).toBe(MeshEditorService.DEFAULT_SCENE_NAME);

      await aiAgent.runPrompt({ prompt: 'Build a sleek sci-fi spaceship' });

      expect(app.service.getSceneName()).toBe('sleek_sci_fi_spaceship');
      expect(app.service.getSceneName()).not.toContain('execute');
      expect(app.service.getSceneName()).not.toContain('babylon');
    });
  });

  describe('AI Asset Pack: semantic scene name + bottom-bar polygon stats', () => {
    it('sets semantic scene name from packName and updates bottom-bar polygons after committing pack assets', async () => {
      const aiAgent = app.service.aiAgent;
      vi.spyOn(aiAgent, 'isAIConfigured').mockReturnValue(true);
      vi.spyOn(aiAgent, 'sendPlainChat').mockResolvedValue(
        '```javascript\nconst crate = MeshBuilder.CreateBox("crate_body", { size: 1 }, scene);\ncrate.position.y = 0.5;\nreturn "Built crate";\n```'
      );

      const runner = new AssetPackRunner();
      const plan: AssetPackPlan = {
        packName: 'Medieval Dungeon Props',
        styleBible: createDefaultStyleBible(),
        slots: [
          {
            id: 'slot_1',
            index: 0,
            name: 'Supply Crate',
            nodeName: 'Pack_01_SupplyCrate',
            category: 'Prop',
            targetSize: [1, 1, 1],
            prompt: 'Wooden supply crate',
            enabled: true,
            images: [],
            status: 'planned',
          },
        ],
      };

      expect(app.service.getSceneName()).toBe(MeshEditorService.DEFAULT_SCENE_NAME);
      expect((container.querySelector('#statsPolys') as HTMLElement).textContent).toBe('0');

      await runner.runBatch(app, plan, createDefaultSettings(), []);

      expect(app.service.getSceneName()).toBe('medieval_dungeon_props');
      expect((container.querySelector('#sceneNameText') as HTMLElement).textContent).toBe(
        'medieval_dungeon_props'
      );

      const statsPolys = container.querySelector('#statsPolys') as HTMLElement;
      const statsMeshes = container.querySelector('#statsMeshes') as HTMLElement;
      expect(Number(statsMeshes.textContent)).toBeGreaterThan(0);
      expect(Number((statsPolys.textContent || '0').replace(/[^\d]/g, ''))).toBeGreaterThan(0);

      // Clearing the pack resets bottom-bar polygons back to 0
      runner.clearPackFromScene(app, plan.slots);
      expect(statsPolys.textContent).toBe('0');
    });

    it('keeps custom scene name when running AI Asset Pack on an already named scene', async () => {
      app.service.setSceneName('existing_dungeon_scene');
      const aiAgent = app.service.aiAgent;
      vi.spyOn(aiAgent, 'isAIConfigured').mockReturnValue(true);
      vi.spyOn(aiAgent, 'sendPlainChat').mockResolvedValue(
        '```javascript\nconst barrel = MeshBuilder.CreateCylinder("barrel", { height: 1, diameter: 0.7 }, scene);\nreturn "Built barrel";\n```'
      );

      const runner = new AssetPackRunner();
      const plan: AssetPackPlan = {
        packName: 'Cozy Bakery Props',
        styleBible: createDefaultStyleBible(),
        slots: [
          {
            id: 'slot_1',
            index: 0,
            name: 'Oak Barrel',
            nodeName: 'Pack_01_OakBarrel',
            category: 'Prop',
            targetSize: [0.7, 1, 0.7],
            prompt: 'Oak barrel',
            enabled: true,
            images: [],
            status: 'planned',
          },
        ],
      };

      await runner.runBatch(app, plan, createDefaultSettings(), []);
      expect(app.service.getSceneName()).toBe('existing_dungeon_scene');
    });
  });

  describe('AI Parametric Generator: semantic scene name + bottom-bar polygon stats', () => {
    it('sets semantic scene name from blueprint.name and updates bottom-bar polygons on live rebuild', async () => {
      const preset = PARAMETRIC_STARTER_BLUEPRINTS[0];
      expect(preset).toBeDefined();
      const runner = new ParametricRunner();

      expect(app.service.getSceneName()).toBe(MeshEditorService.DEFAULT_SCENE_NAME);
      expect((container.querySelector('#statsPolys') as HTMLElement).textContent).toBe('0');

      const result = await runner.rebuildLive(app, preset, {});

      expect(result.triangles).toBeGreaterThan(0);
      expect(app.service.getSceneName()).toBe(toSemanticSceneName(preset.name));
      expect((container.querySelector('#sceneNameText') as HTMLElement).textContent).toBe(
        toSemanticSceneName(preset.name)
      );

      const statsPolys = container.querySelector('#statsPolys') as HTMLElement;
      const statsMeshes = container.querySelector('#statsMeshes') as HTMLElement;
      expect(Number(statsMeshes.textContent)).toBeGreaterThan(0);
      expect(Number((statsPolys.textContent || '0').replace(/[^\d]/g, ''))).toBe(result.triangles);
    });

    it('preserves existing custom scene name when AI Parametric Generator builds a model', async () => {
      app.service.setSceneName('my_citadel');
      const preset = PARAMETRIC_STARTER_BLUEPRINTS[0];
      const runner = new ParametricRunner();

      await runner.rebuildLive(app, preset, {});
      expect(app.service.getSceneName()).toBe('my_citadel');
    });
  });
});
