import { NullEngine } from '@babylonjs/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AssetPackPlan,
  AssetPackRunner,
  createDefaultSettings,
  createDefaultStyleBible,
} from '../../src/assetPack';
import { MeshEditorApp } from '../../src/MeshEditorApp';
import { MeshEditorService } from '../../src/MeshEditorService';

describe('AI Polygon Budget Enforcement (Prompts, SafeMeshBuilder Clamps, Guard & Strict Auto-Decimate)', () => {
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
  });

  it('persists polygonBudgetMode and exposes MAX_POLYGONS, POLYGON_BUDGET_MODE, and getRemainingPolyBudget in script sandbox', async () => {
    expect(service.aiAgent.getConfig().polygonBudgetMode).toBe('balanced');

    const saved = service.aiAgent.saveConfig({ maxPolygons: 12000, polygonBudgetMode: 'strict' });
    expect(saved.polygonBudgetMode).toBe('strict');
    const stored = JSON.parse(localStorage.getItem('mesheditor_ai_agent_config') || '{}');
    expect(stored.polygonBudgetMode).toBe('strict');

    const prompt = service.aiAgent.buildSystemPrompt({ prompt: 'Build a fantasy bottle' });
    expect(prompt).toContain('Strict (+ Auto-Decimate)');
    expect(prompt).toContain('Avoid Quadratic Polygon Traps');
    expect(prompt).toContain('MAX_POLYGONS');
    expect(prompt).toContain('getRemainingPolyBudget()');

    const res = JSON.parse(
      await service.aiAgent.executeToolCall('modeler_execute_babylon_code', {
        description: 'Inspect budget helpers in scope',
        code: `
          const box = MeshBuilder.CreateBox('TestBox', { size: 1 }, scene);
          registerMesh(box);
          return {
            maxPolys: MAX_POLYGONS,
            mode: POLYGON_BUDGET_MODE,
            used: getPolyCount(),
            remaining: getRemainingPolyBudget(),
          };
        `,
      })
    );

    expect(res.status).toBe('ok');
    expect(res.polygonBudgetMode).toBe('strict');
    expect(res.result.maxPolys).toBe(12000);
    expect(res.result.mode).toBe('strict');
    expect(res.result.used).toBe(12);
    expect(res.result.remaining).toBe(11988);
  });

  it('applies budget-adaptive tessellation clamps in balanced/strict modes and skips clamping in soft mode', async () => {
    // 1. Balanced mode @ 50k: CreateTorus(tessellation: 64) clamped to 32 (2048 tris instead of 8192)
    // and small CreateSphere(diameter: 0.04) with omitted segments clamped from default 32 to 10.
    service.aiAgent.saveConfig({ maxPolygons: 50000, polygonBudgetMode: 'balanced' });
    const balancedRes = JSON.parse(
      await service.aiAgent.executeToolCall('modeler_execute_babylon_code', {
        description: 'Build torus and small beads in balanced mode',
        code: `
          const ring = MeshBuilder.CreateTorus('CollarRing', { diameter: 0.6, thickness: 0.06, tessellation: 64 }, scene);
          const bead = MeshBuilder.CreateSphere('TinyBead', { diameter: 0.04 }, scene);
          const lathe = createLathe('Vessel', [[0, 0], [0.5, 0.2], [0.4, 1.0], [0, 1.0]], { tessellation: 96 });
          registerMesh(ring);
          registerMesh(bead);
          return {
            ringTris: getPolyCount(ring),
            beadTris: getPolyCount(bead),
            latheTris: getPolyCount(lathe),
          };
        `,
      })
    );

    expect(balancedRes.status).toBe('ok');
    expect(balancedRes.result.ringTris).toBeLessThanOrEqual(2200);
    expect(balancedRes.result.beadTris).toBeLessThanOrEqual(400);
    expect(balancedRes.warnings?.some((w: string) => w.includes('Polygon budget tessellation clamp'))).toBe(true);

    // 2. Soft mode @ 50k: NO clamping — CreateTorus(64) keeps full 8,192 triangles
    service.clearModel();
    service.aiAgent.saveConfig({ maxPolygons: 50000, polygonBudgetMode: 'soft' });
    const softRes = JSON.parse(
      await service.aiAgent.executeToolCall('modeler_execute_babylon_code', {
        description: 'Build unclamped torus in soft mode',
        code: `
          const ring = MeshBuilder.CreateTorus('UnclampedRing', { diameter: 0.6, thickness: 0.06, tessellation: 64 }, scene);
          registerMesh(ring);
          return { ringTris: getPolyCount(ring) };
        `,
      })
    );

    expect(softRes.status).toBe('ok');
    expect(softRes.result.ringTris).toBe(8450);
    expect(softRes.warnings?.some((w: string) => w.includes('Polygon budget tessellation clamp'))).toBeFalsy();
  });

  it('triggers automatic polygon budget guard in balanced mode when exceeding +20% and skips guard in soft mode', async () => {
    service.aiAgent.saveConfig({
      baseUrl: 'http://localhost:11434/v1',
      model: 'test-model',
      maxPolygons: 2000,
      polygonBudgetMode: 'balanced',
      maxIterations: 5,
      visualCritique: false,
      checkZFighting: false,
    });

    const receivedBodies: any[] = [];
    let callIdx = 0;
    service.aiAgent.customFetch = vi.fn().mockImplementation(async (_url: string, init: any) => {
      receivedBodies.push(JSON.parse(init.body));
      callIdx++;

      if (callIdx === 1) {
        // Turn 1: create 4 spheres -> ~4000+ tris (> 2400 = 1.2x of 2000)
        return {
          ok: true,
          status: 200,
          json: async () => ({
            choices: [
              {
                message: {
                  role: 'assistant',
                  content: null,
                  tool_calls: [
                    {
                      id: 'call_over_budget',
                      type: 'function',
                      function: {
                        name: 'modeler_execute_babylon_code',
                        arguments: JSON.stringify({
                          description: 'Create heavy spheres',
                          code: `
                            for (let i = 0; i < 6; i++) {
                              const s = MeshBuilder.CreateSphere('Heavy_' + i, { diameter: 0.8, segments: 20 }, scene);
                              s.position.x = i;
                              registerMesh(s);
                            }
                            return 'Created 6 heavy spheres';
                          `,
                        }),
                      },
                    },
                  ],
                },
              },
            ],
          }),
        };
      }

      if (callIdx === 2) {
        // Model tries to finish without noticing the budget overrun -> guard must nudge!
        return {
          ok: true,
          status: 200,
          json: async () => ({
            choices: [{ message: { role: 'assistant', content: 'Done creating spheres.' } }],
          }),
        };
      }

      if (callIdx === 3) {
        // Turn 3 (after guard nudge): replace with low-poly spheres within budget
        return {
          ok: true,
          status: 200,
          json: async () => ({
            choices: [
              {
                message: {
                  role: 'assistant',
                  content: null,
                  tool_calls: [
                    {
                      id: 'call_optimize',
                      type: 'function',
                      function: {
                        name: 'modeler_execute_babylon_code',
                        arguments: JSON.stringify({
                          description: 'Replace with low-poly spheres',
                          code: `
                            for (let i = 0; i < 6; i++) {
                              const old = getMesh('Heavy_' + i);
                              if (old) old.dispose(false, false);
                              const s = MeshBuilder.CreateSphere('Light_' + i, { diameter: 0.8, segments: 6 }, scene);
                              s.position.x = i;
                              registerMesh(s);
                            }
                            return 'Optimized to ' + getPolyCount() + ' tris';
                          `,
                        }),
                      },
                    },
                  ],
                },
              },
            ],
          }),
        };
      }

      return {
        ok: true,
        status: 200,
        json: async () => ({
          choices: [{ message: { role: 'assistant', content: 'Optimized model within polygon budget.' } }],
        }),
      };
    }) as any;

    const msg = await service.aiAgent.runPrompt({ prompt: 'Build 6 spheres', mode: 'replace_scene' });
    expect(callIdx).toBe(4);
    expect(msg.content).toContain('Optimized');

    // Verify call #3 contained the POLYGON BUDGET EXCEEDED guard message
    const call3Messages = receivedBodies[2].messages as Array<{ role: string; content: string }>;
    const guardMsg = call3Messages.find(
      (m) => m.role === 'user' && typeof m.content === 'string' && m.content.includes('[POLYGON BUDGET EXCEEDED')
    );
    expect(guardMsg).toBeDefined();
    expect(guardMsg!.content).toContain('Top Polygon Consumers');

    const finalTris = service.importedMeshes.reduce((s, m) => s + Math.floor(m.getTotalIndices() / 3), 0);
    expect(finalTris).toBeLessThanOrEqual(2000);

    // Now verify soft mode does NOT trigger the extra guard turn
    service.clearModel();
    service.aiAgent.saveConfig({ polygonBudgetMode: 'soft' });
    let softCalls = 0;
    service.aiAgent.customFetch = vi.fn().mockImplementation(async () => {
      softCalls++;
      if (softCalls === 1) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            choices: [
              {
                message: {
                  role: 'assistant',
                  content: null,
                  tool_calls: [
                    {
                      id: 'call_soft_over',
                      type: 'function',
                      function: {
                        name: 'modeler_execute_babylon_code',
                        arguments: JSON.stringify({
                          description: 'Create heavy sphere in soft mode',
                          code: `
                            const s = MeshBuilder.CreateSphere('SoftHeavy', { diameter: 1, segments: 40 }, scene);
                            registerMesh(s);
                            return 'Done';
                          `,
                        }),
                      },
                    },
                  ],
                },
              },
            ],
          }),
        };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          choices: [{ message: { role: 'assistant', content: 'Soft mode done.' } }],
        }),
      };
    }) as any;

    await service.aiAgent.runPrompt({ prompt: 'Build sphere', mode: 'replace_scene' });
    expect(softCalls).toBe(2);
  });

  it('auto-decimates heaviest meshes in strict mode when scene still exceeds budget after agent loop', async () => {
    service.aiAgent.saveConfig({
      baseUrl: 'http://localhost:11434/v1',
      model: 'test-model',
      maxPolygons: 1200,
      polygonBudgetMode: 'strict',
      maxIterations: 2, // Only 2 steps: build + finish text, leaving no extra LLM optimization step
      visualCritique: false,
      checkZFighting: false,
    });

    let calls = 0;
    service.aiAgent.customFetch = vi.fn().mockImplementation(async () => {
      calls++;
      if (calls === 1) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            choices: [
              {
                message: {
                  role: 'assistant',
                  content: null,
                  tool_calls: [
                    {
                      id: 'call_strict_heavy',
                      type: 'function',
                      function: {
                        name: 'modeler_execute_babylon_code',
                        arguments: JSON.stringify({
                          description: 'Create over-budget custom mesh',
                          code: `
                            // Build 4 spheres via custom VertexData / standard builders totaling ~3,200 tris (> 1,200 budget)
                            const list = [];
                            for (let i = 0; i < 4; i++) {
                              const s = MeshBuilder.CreateSphere('DensePart_' + i, { diameter: 1.0, segments: 12 }, scene);
                              s.position.x = i * 1.4;
                              list.push(s);
                            }
                            const merged = mergeMeshes(list, 'DenseHero');
                            return { tris: getPolyCount(merged) };
                          `,
                        }),
                      },
                    },
                  ],
                },
              },
            ],
          }),
        };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          choices: [{ message: { role: 'assistant', content: 'Built dense hero.' } }],
        }),
      };
    }) as any;

    const msg = await service.aiAgent.runPrompt({ prompt: 'Build dense hero', mode: 'replace_scene' });
    const autoStep = msg.toolSteps?.find((s) => s.toolName === 'auto_decimate_budget');
    expect(autoStep).toBeDefined();
    const parsedAuto = JSON.parse(autoStep!.result);
    expect(parsedAuto.status).toBe('ok');
    expect(parsedAuto.afterTriangles).toBeLessThan(parsedAuto.beforeTriangles);

    const finalTris = service.importedMeshes.reduce((s, m) => s + Math.floor(m.getTotalIndices() / 3), 0);
    expect(finalTris).toBeLessThan(parsedAuto.beforeTriangles);
  });

  it('wires Polygon Budget Enforcement dropdown and 1M slider/pill in Settings UI and persists selection', () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const app = new MeshEditorApp({ container, engine: new NullEngine() });
    try {
      const select = container.querySelector<HTMLSelectElement>('#aiPolyBudgetModeSelect');
      const badge = container.querySelector<HTMLElement>('#aiPolyBudgetModeBadge');
      const hint = container.querySelector<HTMLElement>('#aiPolyBudgetModeHint');
      const maxPolyInput = container.querySelector<HTMLInputElement>('#aiMaxPolyInput');
      const maxPolyVal = container.querySelector<HTMLElement>('#aiMaxPolyVal');
      const pill1M = container.querySelector<HTMLButtonElement>('#aiMaxPolyChips [data-poly="1000000"]');

      expect(select).not.toBeNull();
      expect(select!.value).toBe('balanced');
      expect(badge?.textContent).toContain('Balanced');
      expect(maxPolyInput?.max).toBe('1000000');
      expect(pill1M).not.toBeNull();
      expect(pill1M!.textContent?.trim()).toBe('1M');

      pill1M!.click();
      expect(app.service.aiAgent.getConfig().maxPolygons).toBe(1000000);
      expect(maxPolyInput?.value).toBe('1000000');
      expect(maxPolyVal?.textContent).toBe((1000000).toLocaleString());

      select!.value = 'strict';
      select!.dispatchEvent(new Event('change'));

      expect(app.service.aiAgent.getConfig().polygonBudgetMode).toBe('strict');
      expect(badge?.textContent).toContain('Strict');
      expect(hint?.textContent).toContain('QEM-decimates');

      const stored = JSON.parse(localStorage.getItem('mesheditor_ai_agent_config') || '{}');
      expect(stored.polygonBudgetMode).toBe('strict');
      expect(stored.maxPolygons).toBe(1000000);
    } finally {
      app.dispose();
      container.remove();
    }
  });

  it('isolates per-asset budget telemetry via budgetScope="new_meshes" and enforces budgets per Asset Pack slot', async () => {
    // 1. Pre-populate scene with an existing asset and verify budgetScope="new_meshes" ignores prior assets
    service.aiAgent.saveConfig({ maxPolygons: 2000, polygonBudgetMode: 'balanced' });
    await service.aiAgent.executeToolCall('modeler_execute_babylon_code', {
      description: 'Existing asset in scene',
      code: `
        const prev = MeshBuilder.CreateSphere('ExistingAsset', { diameter: 1, segments: 12 }, scene);
        registerMesh(prev);
      `,
    });
    const scopedRes = JSON.parse(
      await service.aiAgent.executeToolCall('modeler_execute_babylon_code', {
        description: 'New single asset with new_meshes budget scope',
        budgetScope: 'new_meshes',
        code: `
          const cube = MeshBuilder.CreateBox('PackSlotBox', { size: 1 }, scene);
          registerMesh(cube);
          return { remaining: getRemainingPolyBudget() };
        `,
      })
    );
    expect(scopedRes.status).toBe('ok');
    expect(scopedRes.totalTriangles).toBe(12);
    expect(scopedRes.result.remaining).toBe(1988);
    expect(scopedRes.budgetStatus).toBe('within_budget');

    // 2. Balanced mode in AssetPackRunner: slot exceeding +20% triggers per-asset AI optimization retry
    service.clearModel();
    service.aiAgent.saveConfig({
      baseUrl: 'http://localhost:11434/v1',
      model: 'test-model',
      maxPolygons: 1500,
      polygonBudgetMode: 'balanced',
    });

    const plainChatCalls: any[][] = [];
    service.aiAgent.sendPlainChat = vi.fn(async (messages: any[]) => {
      plainChatCalls.push(messages);
      const userContent = String(messages[1]?.content || '');
      if (userContent.includes('[PER-ASSET POLYGON BUDGET EXCEEDED')) {
        return `\`\`\`javascript
const s = MeshBuilder.CreateSphere('Pack_01_Orb_Opt', { diameter: 0.9, segments: 6 }, scene);
registerMesh(s);
return 'Optimized orb';
\`\`\``;
      }
      // Initial over-budget build (~3000+ tris > 1800 = 1.2x of 1500)
      return `\`\`\`javascript
for (let i = 0; i < 4; i++) {
  const s = MeshBuilder.CreateSphere('Pack_01_Orb_' + i, { diameter: 0.8, segments: 12 }, scene);
  s.position.x = i * 0.9;
  registerMesh(s);
}
return 'Initial heavy orb';
\`\`\``;
    }) as any;

    const mockApp: any = {
      service,
      updateOutliner: vi.fn(),
      updateSceneGUI: vi.fn(),
    };

    const plan: AssetPackPlan = {
      packName: 'Budget Test Pack',
      styleBible: createDefaultStyleBible(),
      slots: [
        {
          id: 'slot_orb',
          index: 0,
          name: 'Crystal Orb',
          nodeName: 'Pack_01_Orb',
          category: 'Prop',
          targetSize: [1.0, 1.0, 1.0],
          prompt: 'Ornate crystal orb',
          enabled: true,
          images: [],
          status: 'planned',
        },
      ],
    };

    const runner = new AssetPackRunner();
    await runner.runBatch(mockApp, plan, { ...createDefaultSettings(), clearSceneFirst: true }, []);

    expect(plainChatCalls.length).toBe(2);
    expect(String(plainChatCalls[0][1].content)).toContain('1,500 triangles');
    expect(String(plainChatCalls[1][1].content)).toContain('[PER-ASSET POLYGON BUDGET EXCEEDED');
    expect(plan.slots[0].status).toBe('done');
    expect(plan.slots[0].triangles).toBeDefined();
    expect(plan.slots[0].triangles!).toBeLessThanOrEqual(1500);

    // 3. Strict mode in AssetPackRunner: auto-decimates individual asset if optimization still exceeds limit
    service.clearModel();
    service.aiAgent.saveConfig({
      maxPolygons: 1200,
      polygonBudgetMode: 'strict',
    });

    service.aiAgent.sendPlainChat = vi.fn(async () => {
      // Both initial pass and retry emit ~3,200 tris (> 1,260 strict limit)
      return `\`\`\`javascript
const list = [];
for (let i = 0; i < 4; i++) {
  const s = MeshBuilder.CreateSphere('Pack_01_Strict_' + i, { diameter: 1.0, segments: 12 }, scene);
  s.position.x = i * 1.2;
  list.push(s);
}
mergeMeshes(list, 'Pack_01_Strict_Merged');
return 'Dense strict asset';
\`\`\``;
    }) as any;

    const strictPlan: AssetPackPlan = {
      packName: 'Strict Budget Pack',
      styleBible: createDefaultStyleBible(),
      slots: [
        {
          id: 'slot_strict',
          index: 0,
          name: 'Heavy Statue',
          nodeName: 'Pack_01_Strict',
          category: 'Prop',
          targetSize: [1.0, 1.5, 1.0],
          prompt: 'Detailed stone statue',
          enabled: true,
          images: [],
          status: 'planned',
        },
      ],
    };

    const strictRunner = new AssetPackRunner();
    await strictRunner.runBatch(mockApp, strictPlan, { ...createDefaultSettings(), clearSceneFirst: true }, []);

    expect(strictPlan.slots[0].status).toBe('done');
    expect(strictPlan.slots[0].triangles).toBeDefined();
    expect(strictPlan.slots[0].triangles!).toBeLessThan(2000);
  });
});
