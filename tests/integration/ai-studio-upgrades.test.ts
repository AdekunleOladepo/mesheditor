import { describe, expect, it, vi } from 'vitest';
import {
  Mesh,
  MeshBuilder,
  NullEngine,
  PBRMaterial,
  Vector3,
  VertexBuffer,
} from '@babylonjs/core';
import { MeshEditorApp } from '../../src/MeshEditorApp';
import { MeshEditorService } from '../../src/MeshEditorService';
import {
  analyzeStrokeAgainstScene,
  buildCircleToEditPrompt,
  CircleToEditController,
  CircleToEditStroke,
  describeSurfaceNormalDirection,
  samplePointsForStroke,
} from '../../src/ai/CircleToEditController';
import {
  coerceParameterValue,
  getDefaultParamValues,
  PARAMETRIC_STARTER_BLUEPRINTS,
  ParametricRunner,
  parseParametricBlueprintResponse,
} from '../../src/parametric';
import {
  analyzeGameReadiness,
  applyAllSafeGameReadinessFixes,
  applyGameReadinessAutoFix,
  parseAIGameReadinessResponse,
  runAIGameReadinessReview,
} from '../../src/gameReadiness';
import {
  AIAgentEditorTool,
  createBuiltinEditorTools,
  GameReadinessEditorTool,
  ParametricGeneratorEditorTool,
} from '../../src/tools/editor';
import { createDefaultToolRegistry } from '../../src/tools/ToolRegistry';

function createHeadlessService(): { engine: NullEngine; service: MeshEditorService } {
  const engine = new NullEngine();
  const canvas = document.createElement('canvas');
  canvas.width = 800;
  canvas.height = 600;
  const service = new MeshEditorService(canvas, {}, engine);
  return { engine, service };
}

describe('Circle-to-Edit Viewport Redline', () => {
  it('samples points cleanly for freehand, rect, and arrow strokes', () => {
    const freehand: CircleToEditStroke = {
      id: 1,
      tool: 'freehand',
      color: '#ff3b30',
      lineWidth: 4,
      points: [
        { x: 100, y: 100 },
        { x: 200, y: 100 },
        { x: 200, y: 200 },
        { x: 100, y: 200 },
      ],
      badgePoint: { x: 100, y: 100 },
    };
    const freehandPts = samplePointsForStroke(freehand);
    expect(freehandPts.length).toBeGreaterThan(4);

    const rect: CircleToEditStroke = {
      id: 2,
      tool: 'rect',
      color: '#06b6d4',
      lineWidth: 4,
      points: [
        { x: 50, y: 50 },
        { x: 150, y: 150 },
      ],
      badgePoint: { x: 50, y: 50 },
    };
    const rectPts = samplePointsForStroke(rect);
    expect(rectPts.length).toBeGreaterThanOrEqual(9);

    const arrow: CircleToEditStroke = {
      id: 3,
      tool: 'arrow',
      color: '#f59e0b',
      lineWidth: 4,
      points: [
        { x: 10, y: 10 },
        { x: 120, y: 80 },
      ],
      badgePoint: { x: 10, y: 10 },
    };
    const arrowPts = samplePointsForStroke(arrow);
    expect(arrowPts[0]).toEqual({ x: 120, y: 80 });
    expect(arrowPts.length).toBeGreaterThanOrEqual(9);
  });

  it('classifies surface normals and formats spatial grounding prompts', () => {
    expect(describeSurfaceNormalDirection(new Vector3(0, 1, 0))).toBe('top (+Y)');
    expect(describeSurfaceNormalDirection(new Vector3(-1, 0, 0))).toBe('left (-X)');
    expect(describeSurfaceNormalDirection(new Vector3(0, 0, 1))).toBe('front (+Z)');

    const prompt = buildCircleToEditPrompt(
      'Make this handle thicker and add metal rivets',
      [
        {
          index: 1,
          tool: 'freehand',
          color: '#ff3b30',
          screenBounds: { minX: 100, minY: 100, maxX: 200, maxY: 200 },
          hitCount: 12,
          hitMeshes: [
            {
              meshName: 'sword_grip',
              hitCount: 12,
              materialName: 'LeatherMat',
              faceIds: [4, 5, 6],
              meshBoundsMin: [-0.1, 0, -0.1],
              meshBoundsMax: [0.1, 0.4, 0.1],
            },
          ],
          worldCentroid: [0, 0.2, 0.05],
          worldBoundsMin: [-0.05, 0.1, 0],
          worldBoundsMax: [0.05, 0.3, 0.05],
          dominantNormal: [0, 0, 1],
          dominantDirectionLabel: 'front (+Z)',
        },
      ],
      { position: new Vector3(0, 1, 4) }
    );

    expect(prompt).toContain('Make this handle thicker and add metal rivets');
    expect(prompt).toContain('Marker #1 (Red Circle)');
    expect(prompt).toContain('"sword_grip"');
    expect(prompt).toContain('front (+Z)');
    expect(prompt).toContain('(0, 0.2, 0.05)');
  });

  it('raycasts strokes against a live Babylon scene and includes Circle-to-Edit button in AI Agent template', () => {
    const tools = createBuiltinEditorTools();
    const aiTool = tools.find((t) => t.name === 'ai_agent') as AIAgentEditorTool;
    expect(aiTool.getViewTemplate()).toContain('id="btnAICircleToEdit"');

    const { engine, service } = createHeadlessService();
    try {
      const box = MeshBuilder.CreateBox('target_crate', { size: 2 }, service.scene);
      box.position.set(0, 1, 0);
      service.importedMeshes.push(box);

      const pickSpy = vi.spyOn(service.scene, 'pick').mockReturnValue({
        hit: true,
        pickedMesh: box,
        pickedPoint: new Vector3(0.2, 1.1, 1.0),
        faceId: 7,
        getNormal: () => new Vector3(0, 0, 1),
      } as any);

      const stroke: CircleToEditStroke = {
        id: 1,
        tool: 'freehand',
        color: '#ff3b30',
        lineWidth: 4,
        points: [
          { x: 350, y: 250 },
          { x: 450, y: 250 },
          { x: 450, y: 350 },
          { x: 350, y: 350 },
        ],
        badgePoint: { x: 350, y: 250 },
      };

      const region = analyzeStrokeAgainstScene(stroke, 1, service);
      expect(pickSpy).toHaveBeenCalled();
      expect(region.hitCount).toBeGreaterThan(0);
      expect(region.hitMeshes[0].meshName).toBe('target_crate');
      expect(region.dominantDirectionLabel).toBe('front (+Z)');

      // Verify controller construction and deactivation safety
      const controller = new CircleToEditController({
        service,
        canvas: service.canvas,
        getElement: () => null,
        showToast: vi.fn(),
        setStatus: vi.fn(),
        toggleDialog: vi.fn(),
      } as any);
      expect(controller.isActive()).toBe(false);
      controller.dispose();
    } finally {
      service.dispose();
      engine.dispose();
    }
  });

  it('clears aiPromptInput on Send to AI (autoRun=true) while preserving it on Attach (autoRun=false)', async () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const engine = new NullEngine();
    const app = new MeshEditorApp({ container, engine });

    try {
      const runSpy = vi.spyOn(app.aiAgentUI, 'runAIAgentPrompt').mockResolvedValue(undefined);
      const promptInput = container.querySelector('#aiPromptInput') as HTMLTextAreaElement | null;
      expect(promptInput).not.toBeNull();

      const payload = {
        annotatedImageDataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
        regions: [],
        prompt: '[Circle-to-Edit Spatial Grounding]\nMake the handle thicker',
        primaryHitMeshNames: [],
      };

      // 1. Attach (autoRun = false) populates the AI prompt area without running
      await app.aiAgentUI.applyCircleToEditSubmission(payload, false);
      expect(promptInput!.value).toBe(payload.prompt);
      expect(runSpy).not.toHaveBeenCalled();

      // 2. Send to AI (autoRun = true) clears the AI prompt area and runs the prompt
      await app.aiAgentUI.applyCircleToEditSubmission(payload, true);
      expect(promptInput!.value).toBe('');
      expect(runSpy).toHaveBeenCalledWith(payload.prompt);
    } finally {
      app.dispose();
      engine.dispose();
      container.remove();
    }
  });

  it('closes Circle-to-Edit HUD and overlay when switching to another tool or closing/minimizing AI Agent', () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const engine = new NullEngine();
    const app = new MeshEditorApp({ container, engine });

    try {
      const circleToEdit = app.aiAgentUI.circleToEdit;
      const hud = container.querySelector('#circleToEditHud') as HTMLElement | null;
      const overlay = container.querySelector('#circleToEditOverlayCanvas') as HTMLCanvasElement | null;
      expect(hud).not.toBeNull();
      expect(overlay).not.toBeNull();

      // 1. Switching to another tool via toggleDialog closes Circle-to-Edit
      circleToEdit.activate();
      expect(circleToEdit.isActive()).toBe(true);
      expect(hud!.style.display).toBe('flex');
      expect(overlay!.style.display).toBe('block');

      app.toggleDialog('dialog-material', true);
      expect(circleToEdit.isActive()).toBe(false);
      expect(hud!.style.display).toBe('none');
      expect(overlay!.style.display).toBe('none');

      // 2. Focusing AI Agent itself keeps Circle-to-Edit active
      app.toggleDialog('dialog-ai-agent', true);
      circleToEdit.activate();
      expect(circleToEdit.isActive()).toBe(true);
      const aiDialog = container.querySelector('#dialog-ai-agent') as HTMLElement;
      app.bringDialogToFront(aiDialog);
      expect(circleToEdit.isActive()).toBe(true);

      // 3. Switching to another tool in Floating mode via bringDialogToFront closes Circle-to-Edit
      app.setLayoutMode('floating', false);
      circleToEdit.activate();
      expect(circleToEdit.isActive()).toBe(true);
      const materialDialog = container.querySelector('#dialog-material') as HTMLElement;
      materialDialog.style.display = 'flex';
      materialDialog.classList.remove('minimized');
      app.bringDialogToFront(materialDialog);
      expect(circleToEdit.isActive()).toBe(false);

      // 4. Switching to another tool via Dock activateDockTool closes Circle-to-Edit
      app.setLayoutMode('dock', false);
      app.toggleDialog('dialog-ai-agent', true);
      circleToEdit.activate();
      expect(circleToEdit.isActive()).toBe(true);
      app.windowLayout.activateDockTool('dialog-material');
      expect(circleToEdit.isActive()).toBe(false);

      // 5. Minimizing or closing AI Agent dialog closes Circle-to-Edit
      app.toggleDialog('dialog-ai-agent', true);
      circleToEdit.activate();
      expect(circleToEdit.isActive()).toBe(true);
      app.toggleDialogMinimize(aiDialog, true);
      expect(circleToEdit.isActive()).toBe(false);

      app.toggleDialog('dialog-ai-agent', true);
      circleToEdit.activate();
      expect(circleToEdit.isActive()).toBe(true);
      app.toggleDialog('dialog-ai-agent', false);
      expect(circleToEdit.isActive()).toBe(false);
    } finally {
      app.dispose();
      engine.dispose();
      container.remove();
    }
  });
});

describe('AI Parametric Generator (Prompt-to-Sliders)', () => {
  it('registers ParametricGeneratorEditorTool with compiled English EJS template', () => {
    const tools = createBuiltinEditorTools();
    const paramTool = tools.find((t) => t.name === 'parametric_generator');
    expect(paramTool).toBeInstanceOf(ParametricGeneratorEditorTool);
    expect(paramTool?.category).toBe('Creation');
    expect(paramTool?.dialogId).toBe('dialog-parametric-generator');

    const html = (paramTool as ParametricGeneratorEditorTool).getViewTemplate();
    expect(html).toContain('id="dialog-parametric-generator"');
    expect(html).toContain('id="btnParametricGenerateAI"');
    expect(html).toContain('id="btnParametricStampVariant"');
    expect(html).toContain('id="btnParametricBake"');
    expect(html).not.toMatch(/Benutzer|Speichern|Fehler|Fertig|Werkzeug/i);
  });

  it('parses and normalizes AI blueprint JSON responses and coerces parameter bounds', () => {
    const rawReply = `\`\`\`json
{
  "name": "Wooden Barrel",
  "description": "Game-ready oak barrel with iron bands.",
  "category": "Props",
  "parameters": [
    { "key": "height", "label": "Height", "type": "number", "default": 1.1, "min": 0.5, "max": 2.5, "step": 0.05, "unit": "m" },
    { "key": "bands", "label": "Iron Bands", "type": "integer", "default": 3, "min": 1, "max": 6, "step": 1 },
    { "key": "woodColor", "label": "Wood Color", "type": "color", "default": "#6e472b" }
  ],
  "code": "const b = MeshBuilder.CreateCylinder('barrel', { diameter: 0.8, height: params.height }, scene); b.position.y = params.height * 0.5; return 'ok';"
}
\`\`\``;

    const bp = parseParametricBlueprintResponse(rawReply);
    expect(bp.name).toBe('Wooden Barrel');
    expect(bp.parameters).toHaveLength(3);
    expect(coerceParameterValue(bp.parameters[0], 99)).toBe(2.5);
    expect(coerceParameterValue(bp.parameters[1], 3.7)).toBe(4);
    expect(coerceParameterValue(bp.parameters[2], '#abc')).toBe('#aabbcc');
  });

  it('atomically builds, live-rebuilds with preserved root transform, stamps variants, and bakes', async () => {
    const { engine, service } = createHeadlessService();
    try {
      const appMock = {
        service,
        updateOutliner: vi.fn(),
        updateSceneGUI: vi.fn(),
        updateMeshGUI: vi.fn(),
      };
      const runner = new ParametricRunner();
      const crateBp = PARAMETRIC_STARTER_BLUEPRINTS.find((b) => b.id === 'starter_scifi_crate')!;
      expect(crateBp).toBeDefined();

      // 1. Initial live build
      const defaults = getDefaultParamValues(crateBp);
      const first = await runner.rebuildLive(appMock, crateBp, defaults);
      expect(first.meshCount).toBeGreaterThanOrEqual(4);
      expect(first.triangles).toBeGreaterThan(0);

      const rootNode = runner.findActiveRootNode(appMock, crateBp.id)!;
      expect(rootNode).toBeTruthy();
      expect(rootNode.metadata?.isParametricRoot).toBe(true);

      // Move root in scene and verify rebuild preserves user's world placement
      rootNode.position.set(3.5, 0, -2.0);
      const second = await runner.rebuildLive(appMock, crateBp, {
        ...defaults,
        width: 2.8,
        ribCount: 5,
      });
      expect(second.rootNodeUniqueId).toBe(first.rootNodeUniqueId);
      expect(second.boundsSize[0]).toBeGreaterThan(first.boundsSize[0]);
      expect(rootNode.position.x).toBeCloseTo(3.5, 3);
      expect(rootNode.position.z).toBeCloseTo(-2.0, 3);

      // 2. Stamp independent variant beside the live asset
      const stamped = await runner.stampVariant(appMock, crateBp, { ...defaults, width: 1.0 });
      expect(stamped.rootNodeUniqueId).not.toBe(first.rootNodeUniqueId);
      expect(runner.getActiveRootUniqueId()).toBe(first.rootNodeUniqueId);

      // 3. Bake active root to static
      expect(runner.bakeAndDetach(appMock, crateBp.id)).toBe(true);
      expect(rootNode.metadata?.isParametricRoot).toBe(false);
    } finally {
      service.dispose();
      engine.dispose();
    }
  });

  it('generates a new blueprint from mocked AI provider', async () => {
    const { engine, service } = createHeadlessService();
    try {
      vi.spyOn(service.aiAgent, 'isAIConfigured').mockReturnValue(true);
      vi.spyOn(service.aiAgent, 'sendPlainChat').mockResolvedValue(
        JSON.stringify({
          name: 'Lantern Post',
          description: 'Street lantern with height slider',
          category: 'Props',
          parameters: [
            { key: 'postHeight', label: 'Post Height', type: 'number', default: 3.0, min: 1.5, max: 6.0, step: 0.25 },
          ],
          code: "const pole = MeshBuilder.CreateCylinder('pole', { diameter: 0.14, height: params.postHeight }, scene); pole.position.y = params.postHeight * 0.5; return 'done';",
        })
      );

      const runner = new ParametricRunner();
      const bp = await runner.generateBlueprint({ service }, { prompt: 'A medieval street lantern post' });
      expect(bp.name).toBe('Lantern Post');
      expect(bp.parameters[0].key).toBe('postHeight');
    } finally {
      service.dispose();
      engine.dispose();
    }
  });

  it('handles scripts returning circular Babylon TransformNode/Mesh without crashing or duplicating meshes on slider changes', async () => {
    const { engine, service } = createHeadlessService();
    try {
      const appMock = {
        service,
        updateOutliner: vi.fn(),
        updateSceneGUI: vi.fn(),
        updateMeshGUI: vi.fn(),
      };
      const runner = new ParametricRunner();
      const circularReturnBp = {
        id: 'bp_circular_return',
        name: 'Circular Return Test',
        description: 'Returns a TransformNode with child meshes (circular parent/_children graph)',
        category: 'Props',
        parameters: [
          { key: 'height', label: 'Height', type: 'number' as const, default: 2, min: 1, max: 6, step: 0.5 },
        ],
        code: `
          const root = new TransformNode('inner_root', scene);
          const pillar = MeshBuilder.CreateBox('pillar', { width: 1, height: params.height, depth: 1 }, scene);
          pillar.position.y = params.height * 0.5;
          pillar.parent = root;
          return root;
        `,
      };

      // Initial build + 2 slider rebuilds
      const r1 = await runner.rebuildLive(appMock, circularReturnBp, { height: 2 });
      expect(r1.meshCount).toBe(1);
      const r2 = await runner.rebuildLive(appMock, circularReturnBp, { height: 4 });
      expect(r2.rootNodeUniqueId).toBe(r1.rootNodeUniqueId);
      expect(r2.boundsSize[1]).toBeCloseTo(4, 2);
      const r3 = await runner.rebuildLive(appMock, circularReturnBp, { height: 5.5 });
      expect(r3.rootNodeUniqueId).toBe(r1.rootNodeUniqueId);
      expect(r3.boundsSize[1]).toBeCloseTo(5.5, 2);

      // Strictly 1 user mesh should exist — no duplicated orphaned meshes
      const userMeshes = service.importedMeshes.filter((m) => !m.isDisposed() && !service.isEditorHelper(m));
      expect(userMeshes).toHaveLength(1);
    } finally {
      service.dispose();
      engine.dispose();
    }
  });

  it('supports working spinner banner and ArrowUp/ArrowDown prompt history paging with reference images', async () => {
    const { MeshEditorApp } = await import('../../src/MeshEditorApp');
    const { getMeshEditorTemplate } = await import('../../src/template');

    const engine = new NullEngine();
    const container = document.createElement('div');
    container.id = 'app-container-parametric-ux';
    container.innerHTML = getMeshEditorTemplate();
    document.body.appendChild(container);

    const app = new MeshEditorApp({ container, engine });
    try {
      const tool = app.getToolByName('parametric_generator') as ParametricGeneratorEditorTool;
      expect(tool).toBeInstanceOf(ParametricGeneratorEditorTool);
      app.toggleDialog('dialog-parametric-generator', true);

      const promptInput = container.querySelector('#parametricPromptInput') as HTMLTextAreaElement;
      const banner = container.querySelector('#parametricWorkingBanner') as HTMLElement;
      const progress = container.querySelector('#parametricProgressTrack') as HTMLElement;
      const genBtn = container.querySelector('#btnParametricGenerateAI') as HTMLButtonElement;

      // Seed history with two entries (including reference images)
      await tool.promptHistoryStore.addEntry('Wooden bridge with arches', ['data:image/png;base64,AAA']);
      await tool.promptHistoryStore.addEntry('Sci-fi plasma turret', ['data:image/png;base64,BBB']);

      // Page up twice with ArrowUp and verify both prompt text and attached reference images restore
      promptInput.value = '';
      promptInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true }));
      expect(promptInput.value).toBe('Sci-fi plasma turret');
      expect(tool.getReferenceImages()).toEqual(['data:image/png;base64,BBB']);

      promptInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true }));
      expect(promptInput.value).toBe('Wooden bridge with arches');
      expect(tool.getReferenceImages()).toEqual(['data:image/png;base64,AAA']);

      // Page back down to draft
      promptInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
      expect(promptInput.value).toBe('Sci-fi plasma turret');
      promptInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
      expect(promptInput.value).toBe('');
      expect(tool.getReferenceImages()).toEqual([]);

      // Verify working spinner banner shows while AI call is in flight and hides afterwards
      let resolveChat!: (v: string) => void;
      vi.spyOn(app.service.aiAgent, 'isAIConfigured').mockReturnValue(true);
      vi.spyOn(app.service.aiAgent, 'sendPlainChat').mockImplementation(
        () => new Promise<string>((resolve) => { resolveChat = resolve; })
      );

      promptInput.value = 'Minimal stone column';
      genBtn.click();
      await new Promise((r) => setTimeout(r, 20));
      expect(banner.style.display).toBe('flex');
      expect(progress.style.display).toBe('block');
      expect(genBtn.disabled).toBe(true);

      resolveChat(
        JSON.stringify({
          name: 'Stone Column',
          description: 'Simple column',
          category: 'Architecture',
          parameters: [
            { key: 'height', label: 'Height', type: 'number', default: 3, min: 1, max: 6, step: 0.25 },
          ],
          code: "const c = MeshBuilder.CreateCylinder('col', { diameter: 0.6, height: params.height }, scene); c.position.y = params.height * 0.5; return 'ok';",
        })
      );
      await new Promise((r) => setTimeout(r, 60));
      expect(banner.style.display).toBe('none');
      expect(progress.style.display).toBe('none');
      expect(genBtn.disabled).toBe(false);
    } finally {
      app.dispose();
      container.remove();
      engine.dispose();
    }
  });

  it('persists parametric blueprint & slider values in .babylon scene save and restores live editing on reload', async () => {
    const { MeshEditorApp } = await import('../../src/MeshEditorApp');
    const { getMeshEditorTemplate } = await import('../../src/template');

    const engine = new NullEngine();
    const container = document.createElement('div');
    container.id = 'app-container-parametric-save-load';
    container.innerHTML = getMeshEditorTemplate();
    document.body.appendChild(container);

    let savedBabylonBlob: Blob | null = null;
    const app = new MeshEditorApp({
      container,
      engine,
      adapter: {
        id: 'test-babylon-adapter',
        name: 'Test Babylon Adapter',
        saveExportedModel: async (blob: Blob) => {
          savedBabylonBlob = blob;
          return true;
        },
      },
    });

    try {
      const tool = app.getToolByName('parametric_generator') as ParametricGeneratorEditorTool;
      expect(tool).toBeInstanceOf(ParametricGeneratorEditorTool);

      // 1. Load a parametric blueprint, tweak a slider, move root node in world space
      const crateBp = PARAMETRIC_STARTER_BLUEPRINTS.find((b) => b.id === 'starter_scifi_crate')!;
      await tool.loadBlueprint(app, crateBp, { buildNow: true, switchToSliders: true });
      await tool.setParameterValue(app, 'width', 2.4, true);

      const originalRoot = tool.getRunner().findActiveRootNode(app, crateBp.id)!;
      expect(originalRoot).toBeTruthy();
      originalRoot.position.set(1.5, 0, -1.2);

      // 2. Save full scene as .babylon
      await app.service.exportCurrentModel({
        filename: 'parametric_scene_test',
        format: 'babylon',
        selectedOnly: false,
      });
      expect(savedBabylonBlob).not.toBeNull();
      const babylonText = await savedBabylonBlob!.text();
      const parsedJson = JSON.parse(babylonText);
      expect(parsedJson.metadata?.meshEditor?.tools?.parametricGenerator?.activeBlueprint?.id).toBe(
        'starter_scifi_crate'
      );
      expect(parsedJson.metadata?.meshEditor?.tools?.parametricGenerator?.currentValues?.width).toBe(2.4);

      // 3. Reset scene completely (simulates fresh session), then load the .babylon file back
      await app.newScene({ skipConfirm: true });
      expect(tool.getActiveBlueprint()).toBeNull();

      const savedFile = new File([babylonText], 'parametric_scene_test.babylon', {
        type: 'application/json',
      });
      await app.service.loadFile(savedFile);

      // 4. Verify parametric blueprint, slider values, and live root node link were restored
      expect(tool.getActiveBlueprint()?.id).toBe('starter_scifi_crate');
      expect(tool.getCurrentValues().width).toBe(2.4);

      const restoredRoot = tool.getRunner().findActiveRootNode(app, crateBp.id)!;
      expect(restoredRoot).toBeTruthy();

      // 5. Modify a slider AFTER reload and verify it rebuilds the restored root in-place without duplicates
      const meshesBeforeSlider = app.service.importedMeshes.filter(
        (m) => !m.isDisposed() && !app.service.isEditorHelper(m)
      ).length;
      const beforeWidth = tool.getCurrentValues().width as number;
      expect(beforeWidth).toBe(2.4);

      await tool.setParameterValue(app, 'width', 3.1, true);
      const meshesAfterSlider = app.service.importedMeshes.filter(
        (m) => !m.isDisposed() && !app.service.isEditorHelper(m)
      ).length;

      expect(meshesAfterSlider).toBe(meshesBeforeSlider);
      expect(tool.getCurrentValues().width).toBe(3.1);
      expect(tool.getRunner().findActiveRootNode(app, crateBp.id)?.uniqueId).toBe(restoredRoot.uniqueId);
    } finally {
      app.dispose();
      container.remove();
      engine.dispose();
    }
  });

  it('supports textured PBR materials and Scene Material Library selection in Parametric Generator + reusable PBR Material Editor modal', async () => {
    const { MeshEditorApp } = await import('../../src/MeshEditorApp');
    const { getMeshEditorTemplate } = await import('../../src/template');

    const engine = new NullEngine();
    const container = document.createElement('div');
    container.id = 'app-container-pbr-modal-test';
    container.innerHTML = getMeshEditorTemplate();
    document.body.appendChild(container);

    const app = new MeshEditorApp({ container, engine });
    try {
      // 1. Add a custom material into the Scene Material Library
      const libMat = new PBRMaterial('HeroLibraryGold', app.service.scene);
      libMat.roughness = 0.25;
      libMat.metallic = 0.95;

      // 2. Load Watchtower starter (uses textured PBR material slots) and assign library material to stoneMaterial
      const tool = app.getToolByName('parametric_generator') as ParametricGeneratorEditorTool;
      const towerBp = PARAMETRIC_STARTER_BLUEPRINTS.find((b) => b.id === 'starter_fantasy_tower')!;
      await tool.loadBlueprint(app, towerBp, { buildNow: true, switchToSliders: true });

      // Verify Scene Material Library option appears in the material dropdown
      const stoneSelect = container.querySelector(
        '#param_ctrl_starter_fantasy_tower_stoneMaterial'
      ) as HTMLSelectElement | null;
      expect(stoneSelect).not.toBeNull();
      const optionValues = Array.from(stoneSelect!.options).map((o) => o.value);
      expect(optionValues).toContain('lib:HeroLibraryGold');
      expect(optionValues).toContain('preset:stone');

      // Assign Scene Library material and rebuild
      await tool.setParameterValue(app, 'stoneMaterial', 'lib:HeroLibraryGold', true);
      const rootNode = tool.getRunner().findActiveRootNode(app, towerBp.id)!;
      const towerBody = rootNode.getChildMeshes(false).find((m) => m.name === 'tower_body');
      expect(towerBody?.material).toBe(libMat);

      // 3. Open reusable PBR Material Editor Modal on HeroLibraryGold, edit roughness & cancel -> rollback works
      app.openMaterialEditorModal(libMat);
      expect(app.pbrMaterialModal.isOpen()).toBe(true);
      const roughSlider = container.querySelector('#pbrMatRoughnessSlider') as HTMLInputElement;
      roughSlider.value = '0.88';
      roughSlider.dispatchEvent(new Event('input', { bubbles: true }));
      expect(libMat.roughness).toBeCloseTo(0.88, 2);

      app.closeMaterialEditorModal(false); // Cancel -> rolls back to 0.25
      expect(libMat.roughness).toBeCloseTo(0.25, 2);

      // 4. Open again, change roughness + generate procedural maps + Done -> persists & calls onApplied
      const onApplied = vi.fn();
      app.openMaterialEditorModal(libMat, { onApplied });
      roughSlider.value = '0.42';
      roughSlider.dispatchEvent(new Event('input', { bubbles: true }));
      const genMapsBtn = container.querySelector('#btnPbrMatGenerateMaps') as HTMLButtonElement;
      genMapsBtn.click();
      app.closeMaterialEditorModal(true);

      expect(onApplied).toHaveBeenCalledWith(libMat);
      expect(libMat.roughness).toBeCloseTo(0.42, 2);
      expect(libMat.metadata?.isProceduralAI).toBe(true);
    } finally {
      app.dispose();
      container.remove();
      engine.dispose();
    }
  });

  it('parses dual-block (json + javascript) and malformed LLM blueprint replies resiliently', () => {
    // 1. Preferred 2-block format with <think> reasoning preamble containing braces
    const dualBlockReply = `<think>I should expose {length, archHeight} controls for the bridge.</think>
Here is your blueprint:
\`\`\`json
{
  "name": "Wooden Bridge",
  "description": "Modular plank bridge with arch control.",
  "category": "Architecture",
  "parameters": [
    { "key": "length", "label": "Length", "type": "number", "default": 4.0, "min": 2.0, "max": 12.0, "step": 0.5, },
  ],
  "presets": [
    { "name": "Short", "values": { "length": 3.0 } },
  ],
}
\`\`\`

\`\`\`javascript
const deck = MeshBuilder.CreateBox("bridge_deck", { width: params.length, height: 0.2, depth: 1.5 }, scene);
deck.position.y = 0.1;
return "Built bridge";
\`\`\``;
    const bpDual = parseParametricBlueprintResponse(dualBlockReply);
    expect(bpDual.name).toBe('Wooden Bridge');
    expect(bpDual.parameters).toHaveLength(1);
    expect(bpDual.code).toContain('MeshBuilder.CreateBox("bridge_deck"');

    // 2. JSON with raw unescaped newlines, comments, trailing commas, and invalid \' / \d escapes inside "code"
    const rawNewlinesReply = `\`\`\`json
{
  // blueprint header
  "name": "Stone Pillar",
  "description": "Column with multi-line unescaped code",
  "category": "Architecture",
  "parameters": [
    { "key": "height", "label": "Height", "type": "number", "default": 3.0, "min": 1.0, "max": 8.0, },
  ],
  "code": "const name = \\'pillar_1\\'.replace(/\\d+/, '2');
const c = MeshBuilder.CreateCylinder(name, { diameter: 0.8, height: params.height }, scene);
c.position.y = params.height * 0.5;
return 'Built pillar';"
}
\`\`\``;
    const bpNewlines = parseParametricBlueprintResponse(rawNewlinesReply);
    expect(bpNewlines.name).toBe('Stone Pillar');
    expect(bpNewlines.code).toContain('CreateCylinder');

    // 3. Backtick template literal used for "code"
    const backtickReply = `{
  "name": "Campfire Ring",
  "description": "Ring of stones",
  "category": "Props",
  "parameters": [
    { "key": "stones", "label": "Stone Count", "type": "integer", "default": 8, "min": 4, "max": 16 }
  ],
  "code": \`
    for (let i = 0; i < params.stones; i++) {
      const s = MeshBuilder.CreateBox("stone_" + i, { size: 0.3 }, scene);
      s.position.y = 0.15;
    }
    return "Built ring";
  \`
}`;
    const bpBacktick = parseParametricBlueprintResponse(backtickReply);
    expect(bpBacktick.name).toBe('Campfire Ring');
    expect(bpBacktick.code).toContain('CreateBox("stone_" + i');

    // 4. Unescaped double quotes inside "code" string
    const unescapedQuotesReply = `{
  "name": "Crate Box",
  "description": "Simple crate",
  "category": "Props",
  "parameters": [
    { "key": "size", "label": "Size", "type": "number", "default": 1.2, "min": 0.5, "max": 3.0 }
  ],
  "code": "const b = MeshBuilder.CreateBox("crate_box", { size: params.size }, scene); b.position.y = params.size * 0.5; return "done";"
}`;
    const bpQuotes = parseParametricBlueprintResponse(unescapedQuotesReply);
    expect(bpQuotes.name).toBe('Crate Box');
    expect(bpQuotes.code).toContain('CreateBox("crate_box"');

    // 5. Wrapped blueprint object + keyed parameter map + unclosed trailing fence
    const wrappedUnclosedReply = `\`\`\`json
{
  "blueprint": {
    "name": "Lantern",
    "parameters": {
      "radius": { "label": "Radius", "type": "number", "default": 0.4, "min": 0.1, "max": 1.5 }
    },
    "script": "const s = MeshBuilder.CreateSphere('lantern', { diameter: params.radius * 2 }, scene); s.position.y = params.radius; return 'ok';"
  }
}`;
    const bpWrapped = parseParametricBlueprintResponse(wrappedUnclosedReply);
    expect(bpWrapped.name).toBe('Lantern');
    expect(bpWrapped.parameters[0].key).toBe('radius');
    expect(bpWrapped.code).toContain('CreateSphere');
  });

  it('automatically retries once with formatting repair when initial AI blueprint reply is unparseable', async () => {
    const { engine, service } = createHeadlessService();
    try {
      vi.spyOn(service.aiAgent, 'isAIConfigured').mockReturnValue(true);
      const chatSpy = vi
        .spyOn(service.aiAgent, 'sendPlainChat')
        .mockResolvedValueOnce('Sure! Here is a conceptual overview of a wooden bench without JSON.')
        .mockResolvedValueOnce(`\`\`\`json
{
  "name": "Park Bench",
  "description": "Wooden slatted park bench",
  "category": "Furniture",
  "parameters": [
    { "key": "width", "label": "Width", "type": "number", "default": 1.8, "min": 1.0, "max": 3.0, "step": 0.1 }
  ]
}
\`\`\`
\`\`\`javascript
const seat = MeshBuilder.CreateBox('seat', { width: params.width, height: 0.1, depth: 0.5 }, scene);
seat.position.y = 0.45;
return 'Built park bench';
\`\`\``);

      const runner = new ParametricRunner();
      const statusUpdates: string[] = [];
      const bp = await runner.generateBlueprint(
        { service },
        {
          prompt: 'A wooden park bench',
          onStatus: (msg) => statusUpdates.push(msg),
        }
      );

      expect(chatSpy).toHaveBeenCalledTimes(2);
      expect(statusUpdates.some((s) => /Reformatting/i.test(s))).toBe(true);
      expect(bp.name).toBe('Park Bench');
      expect(bp.parameters[0].key).toBe('width');
      expect(bp.code).toContain("CreateBox('seat'");
    } finally {
      service.dispose();
      engine.dispose();
    }
  });

  it('replaces the previous unbaked live parametric model on load without overlapping, preserves baked models, and syncs sliders on selection change', async () => {
    const { MeshEditorApp } = await import('../../src/MeshEditorApp');
    const { getMeshEditorTemplate } = await import('../../src/template');

    const engine = new NullEngine();
    const container = document.createElement('div');
    container.id = 'app-container-parametric-replace-select';
    container.innerHTML = getMeshEditorTemplate();
    document.body.appendChild(container);

    const app = new MeshEditorApp({ container, engine });
    try {
      const tool = app.getToolByName('parametric_generator') as ParametricGeneratorEditorTool;
      app.toggleDialog('dialog-parametric-generator', true);

      const towerBp = PARAMETRIC_STARTER_BLUEPRINTS.find((b) => b.id === 'starter_fantasy_tower')!;
      const crateBp = PARAMETRIC_STARTER_BLUEPRINTS.find((b) => b.id === 'starter_scifi_crate')!;
      const treeBp = PARAMETRIC_STARTER_BLUEPRINTS.find((b) => b.id === 'starter_pine_tree')!;

      const getLiveRoots = () =>
        app.service.scene.transformNodes.filter(
          (tn) => !tn.isDisposed() && tn.metadata?.isParametricRoot === true
        );

      // 1. Load Watchtower starter
      await tool.loadBlueprint(app, towerBp, { buildNow: true, switchToSliders: true });
      const towerRoot = tool.getRunner().findActiveRootNode(app, towerBp.id)!;
      expect(towerRoot).toBeTruthy();
      expect(getLiveRoots()).toHaveLength(1);

      // 2. Load Sci-Fi Crate starter -> must cleanly replace Watchtower instead of overlapping at origin
      await tool.loadBlueprint(app, crateBp, { buildNow: true, switchToSliders: true });
      expect(towerRoot.isDisposed()).toBe(true);
      const liveAfterSwitch = getLiveRoots();
      expect(liveAfterSwitch).toHaveLength(1);
      expect(liveAfterSwitch[0].metadata?.parametricBlueprintId).toBe('starter_scifi_crate');

      // 3. Bake Sci-Fi Crate static, then load Pine Tree -> baked Crate must remain intact!
      const crateRoot = liveAfterSwitch[0];
      expect(tool.getRunner().bakeAndDetach(app, crateBp.id)).toBe(true);
      await tool.loadBlueprint(app, treeBp, { buildNow: true, switchToSliders: true });
      expect(crateRoot.isDisposed()).toBe(false);
      expect(getLiveRoots()).toHaveLength(1);
      expect(getLiveRoots()[0].metadata?.parametricBlueprintId).toBe('starter_pine_tree');

      // 4. Add a second live parametric root (replaceActive: false) and verify selection switches sliders!
      const treeRoot = getLiveRoots()[0];
      treeRoot.position.set(-4, 0, 0);
      await tool.loadBlueprint(app, crateBp, { buildNow: true, switchToSliders: true, replaceActive: false });
      expect(getLiveRoots()).toHaveLength(2);
      expect(tool.getActiveBlueprint()?.id).toBe('starter_scifi_crate');

      // Click a child mesh of the Pine Tree -> Parametric Generator must switch to Pine Tree!
      const treeChildMesh = treeRoot.getChildMeshes(false)[0];
      expect(treeChildMesh).toBeTruthy();
      app.service.selectNodes([treeChildMesh]);
      expect(tool.getActiveBlueprint()?.id).toBe('starter_pine_tree');
      expect(tool.getRunner().getActiveRootUniqueId()).toBe(treeRoot.uniqueId);

      // Adjusting a slider now rebuilds the SELECTED Pine Tree (not the last-created Crate)
      await tool.setParameterValue(app, 'height', 6.4, true);
      expect(treeRoot.metadata?.parametricValues?.height).toBe(6.4);
      expect(treeRoot.position.x).toBeCloseTo(-4, 2);
    } finally {
      app.dispose();
      container.remove();
      engine.dispose();
    }
  });
});

describe('AI Game-Readiness Review & Auto-Fix', () => {
  it('registers GameReadinessEditorTool and modeler_game_readiness_audit built-in tool', () => {
    const editorTools = createBuiltinEditorTools();
    const grTool = editorTools.find((t) => t.name === 'game_readiness');
    expect(grTool).toBeInstanceOf(GameReadinessEditorTool);
    expect(grTool?.dialogId).toBe('dialog-game-readiness');

    const html = (grTool as GameReadinessEditorTool).getViewTemplate();
    expect(html).toContain('id="dialog-game-readiness"');
    expect(html).toContain('id="btnGameReadinessFixAll"');
    expect(html).toContain('id="btnGameReadinessAIReview"');
    expect(html).not.toMatch(/Benutzer|Speichern|Fehler|Fertig|Werkzeug/i);

    const registry = createDefaultToolRegistry();
    expect(registry.has('modeler_game_readiness_audit')).toBe(true);
  });

  it('detects missing UVs, negative scaling, ungrounded pivots, duplicate names, and shared-material draw calls and auto-fixes them', async () => {
    const { engine, service } = createHeadlessService();
    try {
      const mat = new PBRMaterial('SharedMat', service.scene);

      // Create 3 floating meshes sharing the same material, with issues
      const box1 = MeshBuilder.CreateBox('PropPart', { size: 1 }, service.scene);
      box1.position.set(4, 3, 2);
      box1.scaling.set(-1, 1, 1); // negative scale
      box1.removeVerticesData(VertexBuffer.UVKind); // missing UVs
      box1.material = mat;

      const box2 = MeshBuilder.CreateBox('PropPart', { size: 1 }, service.scene); // duplicate name
      box2.position.set(6, 3, 2);
      box2.material = mat;

      const box3 = MeshBuilder.CreateBox('PropPart_3', { size: 1 }, service.scene);
      box3.position.set(8, 3, 2);
      box3.material = mat;

      service.importedMeshes.push(box1, box2, box3);

      // Audit against strict mobile/UGC profile (max 2 draw calls)
      const before = analyzeGameReadiness(service, 'roblox_ugc', { checkZFighting: false });
      expect(before.stats.meshCount).toBe(3);
      expect(before.stats.meshesWithoutUVs).toBe(1);
      expect(before.stats.meshesWithNegativeScale).toBe(1);
      expect(before.stats.bottomY).toBeCloseTo(2.5, 2);
      expect(before.stats.mergeableSameMaterialGroups).toBe(1);
      expect(before.score).toBeLessThan(70);

      // Run all safe automated fixes
      const safeResults = await applyAllSafeGameReadinessFixes(service, before);
      expect(safeResults.length).toBeGreaterThanOrEqual(3);

      // Also merge shared-material meshes to cut draw calls from 3 -> 1
      const mergeRes = await applyGameReadinessAutoFix(service, 'merge_same_material_meshes', 'roblox_ugc');
      expect(mergeRes.applied).toBe(true);

      const after = analyzeGameReadiness(service, 'roblox_ugc', { checkZFighting: false });
      expect(after.stats.meshesWithoutUVs).toBe(0);
      expect(after.stats.meshesWithNegativeScale).toBe(0);
      expect(after.stats.drawCalls).toBe(1);
      expect(Math.abs(after.stats.bottomY)).toBeLessThan(0.05);
      expect(after.score).toBeGreaterThan(before.score);
      expect(after.grade).toBe('A');
    } finally {
      service.dispose();
      engine.dispose();
    }
  });

  it('executes modeler_game_readiness_audit AI/MCP tool and parses AI visual critique responses', async () => {
    const { engine, service } = createHeadlessService();
    try {
      const sphere = MeshBuilder.CreateSphere('HeroSphere', { diameter: 2, segments: 8 }, service.scene);
      sphere.position.set(0, 5, 0);
      service.importedMeshes.push(sphere);

      const rawToolJson = await service.aiAgent.executeToolCall('modeler_game_readiness_audit', {
        profile: 'indie_pc',
        checkZFighting: false,
        applyFix: 'center_pivot_bottom',
      });
      const parsed = JSON.parse(rawToolJson);
      expect(parsed.status).toBe('ok');
      expect(parsed.fixApplied?.applied).toBe(true);
      expect(Math.abs(parsed.stats.bottomY)).toBeLessThan(0.05);

      // Mock AI visual review
      vi.spyOn(service.aiAgent, 'isAIConfigured').mockReturnValue(true);
      vi.spyOn(service.aiAgent, 'sendPlainChat').mockResolvedValue(
        JSON.stringify({
          overallVerdict: 'Clean low-poly sphere ready for Indie PC.',
          strengths: ['Low triangle count', 'Grounded at origin'],
          prioritizedIssues: [
            {
              title: 'Assign PBR Material',
              severity: 'warning',
              explanation: 'Mesh uses default fallback shading.',
              suggestedFix: 'Apply a PBR material with roughness and albedo.',
              affectedMeshes: ['HeroSphere'],
              autoFixPrompt: 'Apply a brushed steel PBR material to HeroSphere.',
            },
          ],
          engineTips: ['Export as GLB with Draco compression for web builds.'],
        })
      );

      const report = analyzeGameReadiness(service, 'indie_pc', { checkZFighting: false });
      const critique = await runAIGameReadinessReview({ service }, report, { includeVision: false });
      expect(critique.overallVerdict).toContain('Clean low-poly sphere');
      expect(critique.prioritizedIssues).toHaveLength(1);
      expect(critique.prioritizedIssues[0].autoFixPrompt).toContain('HeroSphere');

      // Fallback parser handles plain text gracefully
      const fallback = parseAIGameReadinessResponse('Looks great overall!', false);
      expect(fallback.overallVerdict).toBe('Looks great overall!');
    } finally {
      service.dispose();
      engine.dispose();
    }
  });
});

describe('Error Toast Copy-to-Clipboard', () => {
  it('shows Copy and Dismiss buttons on error toasts, copies exact text, and hides actions on non-error toasts', async () => {
    const { MeshEditorApp } = await import('../../src/MeshEditorApp');
    const { getMeshEditorTemplate } = await import('../../src/template');

    const engine = new NullEngine();
    const container = document.createElement('div');
    container.id = 'app-container-toast-test';
    container.innerHTML = getMeshEditorTemplate();
    document.body.appendChild(container);

    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });

    const app = new MeshEditorApp({ container, engine });
    try {
      const toast = container.querySelector('#toast') as HTMLElement;
      const actions = container.querySelector('#toastActions') as HTMLElement;
      const copyBtn = container.querySelector('#btnToastCopy') as HTMLButtonElement;
      const closeBtn = container.querySelector('#btnToastClose') as HTMLButtonElement;

      expect(toast).not.toBeNull();
      expect(actions).not.toBeNull();
      expect(copyBtn).not.toBeNull();
      expect(closeBtn).not.toBeNull();

      // Non-error toast hides copy actions
      app.showToast('Saved scene successfully', 'success');
      expect(actions.style.display).toBe('none');

      // Error toast shows copy & dismiss actions
      const errMsg = 'Parametric rebuild failed: ReferenceError: foo is not defined';
      app.showToast(errMsg, 'error');
      expect(toast.classList.contains('error')).toBe(true);
      expect(actions.style.display).toBe('inline-flex');

      // Clicking Copy writes the full message to clipboard
      copyBtn.click();
      await Promise.resolve();
      expect(writeText).toHaveBeenCalledWith(errMsg);

      // Clicking Dismiss closes the toast
      closeBtn.click();
      expect(toast.classList.contains('show')).toBe(false);
    } finally {
      app.dispose();
      container.remove();
      engine.dispose();
    }
  });
});
