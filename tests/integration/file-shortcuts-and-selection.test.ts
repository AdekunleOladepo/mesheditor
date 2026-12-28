import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { NullEngine } from '@babylonjs/core';
import { MeshEditorApp } from '../../src/MeshEditorApp';

describe('File Menu Keyboard Shortcuts & No Initial Mesh Selection', () => {
  let container: HTMLDivElement;
  let engine: NullEngine;
  let app: MeshEditorApp;

  beforeEach(() => {
    localStorage.clear();
    container = document.createElement('div');
    container.style.width = '1024px';
    container.style.height = '768px';
    document.body.appendChild(container);
    engine = new NullEngine();
    app = new MeshEditorApp({
      container,
      engine,
    });
  });

  afterEach(() => {
    app?.dispose();
    engine?.dispose();
    container?.remove();
    vi.restoreAllMocks();
  });

  it('displays Cmd+O, Cmd+I, and Cmd+E shortcut badges in the File menu', () => {
    const openShortcut = container.querySelector('#btnOpenModel .shortcut-tag');
    const importShortcut = container.querySelector('#btnImportModel .shortcut-tag');
    const exportShortcut = container.querySelector('#btnExportMenu .shortcut-tag');

    expect(openShortcut?.textContent?.trim()).toBe('⌘O');
    expect(importShortcut?.textContent?.trim()).toBe('⌘I');
    expect(exportShortcut?.textContent?.trim()).toBe('⌘E');
  });

  it('triggers Open (Cmd/Ctrl+O), Import (Cmd/Ctrl+I), and Export (Cmd/Ctrl+E) shortcuts and overrides browser defaults', () => {
    const openSpy = vi.spyOn(app, 'triggerOpenModel').mockResolvedValue(undefined);
    const importSpy = vi.spyOn(app, 'triggerImportModel').mockResolvedValue(undefined);
    const exportSpy = vi.spyOn(app, 'openExportDialog');

    const cmdO = new KeyboardEvent('keydown', { key: 'o', metaKey: true, bubbles: true, cancelable: true });
    window.dispatchEvent(cmdO);
    expect(cmdO.defaultPrevented).toBe(true);
    expect(openSpy).toHaveBeenCalledTimes(1);

    const ctrlO = new KeyboardEvent('keydown', { key: 'O', ctrlKey: true, bubbles: true, cancelable: true });
    window.dispatchEvent(ctrlO);
    expect(ctrlO.defaultPrevented).toBe(true);
    expect(openSpy).toHaveBeenCalledTimes(2);

    const cmdI = new KeyboardEvent('keydown', { key: 'i', metaKey: true, bubbles: true, cancelable: true });
    window.dispatchEvent(cmdI);
    expect(cmdI.defaultPrevented).toBe(true);
    expect(importSpy).toHaveBeenCalledTimes(1);

    const ctrlI = new KeyboardEvent('keydown', { key: 'I', ctrlKey: true, bubbles: true, cancelable: true });
    window.dispatchEvent(ctrlI);
    expect(ctrlI.defaultPrevented).toBe(true);
    expect(importSpy).toHaveBeenCalledTimes(2);

    // DevTools shortcuts (Cmd+Alt+I / Ctrl+Shift+I) must not be intercepted
    const cmdAltI = new KeyboardEvent('keydown', {
      key: 'i',
      metaKey: true,
      altKey: true,
      bubbles: true,
      cancelable: true,
    });
    window.dispatchEvent(cmdAltI);
    expect(cmdAltI.defaultPrevented).toBe(false);
    expect(importSpy).toHaveBeenCalledTimes(2);

    const ctrlShiftI = new KeyboardEvent('keydown', {
      key: 'I',
      ctrlKey: true,
      shiftKey: true,
      bubbles: true,
      cancelable: true,
    });
    window.dispatchEvent(ctrlShiftI);
    expect(ctrlShiftI.defaultPrevented).toBe(false);
    expect(importSpy).toHaveBeenCalledTimes(2);

    const cmdE = new KeyboardEvent('keydown', { key: 'e', metaKey: true, bubbles: true, cancelable: true });
    window.dispatchEvent(cmdE);
    expect(cmdE.defaultPrevented).toBe(true);
    expect(exportSpy).toHaveBeenCalledTimes(1);
    expect(container.querySelector('#exportModal')?.classList.contains('active')).toBe(true);

    app.closeExportDialog();
    const ctrlE = new KeyboardEvent('keydown', { key: 'E', ctrlKey: true, bubbles: true, cancelable: true });
    window.dispatchEvent(ctrlE);
    expect(ctrlE.defaultPrevented).toBe(true);
    expect(exportSpy).toHaveBeenCalledTimes(2);
  });

  it('prevents browser default for Cmd+O and Cmd+I without opening dialogs while AI is generating', () => {
    const openSpy = vi.spyOn(app, 'triggerOpenModel').mockResolvedValue(undefined);
    const importSpy = vi.spyOn(app, 'triggerImportModel').mockResolvedValue(undefined);
    const exportSpy = vi.spyOn(app, 'openExportDialog');

    vi.spyOn(app, 'isAIGenerating', 'get').mockReturnValue(true);

    const cmdO = new KeyboardEvent('keydown', { key: 'o', metaKey: true, bubbles: true, cancelable: true });
    window.dispatchEvent(cmdO);
    expect(cmdO.defaultPrevented).toBe(true);
    expect(openSpy).not.toHaveBeenCalled();

    const cmdI = new KeyboardEvent('keydown', { key: 'i', metaKey: true, bubbles: true, cancelable: true });
    window.dispatchEvent(cmdI);
    expect(cmdI.defaultPrevented).toBe(true);
    expect(importSpy).not.toHaveBeenCalled();

    const cmdE = new KeyboardEvent('keydown', { key: 'e', metaKey: true, bubbles: true, cancelable: true });
    window.dispatchEvent(cmdE);
    expect(cmdE.defaultPrevented).toBe(true);
    expect(exportSpy).toHaveBeenCalledTimes(1);
  });

  it('does not initially select any mesh after opening a file via loadFiles', async () => {
    const existingBox = app.service.createPrimitive({ shape: 'Box', name: 'PreExistingBox', size: 1 });
    expect(app.service.selectedMesh).toBe(existingBox);

    const objContent = [
      'o LoadedTriangle',
      'v 0 0 0',
      'v 1 0 0',
      'v 0 1 0',
      'f 1 2 3',
    ].join('\n');
    const objFile = new File([objContent], 'triangle.obj', { type: 'text/plain' });

    await app.service.loadFiles([objFile]);

    expect(app.service.importedMeshes.length).toBeGreaterThan(0);
    expect(app.service.selectedMesh).toBeNull();
    expect(app.service.selectedNodes).toEqual([]);
  });

  it('does not initially select meshes created by AI agent tool calls or runPrompt (including redo)', async () => {
    app.service.clearModel({ silent: true });

    // Direct tool execution (used by both AI agent and MCP relay)
    await app.service.aiAgent.executeToolCall('modeler_create_primitive', {
      name: 'AgentBox',
      type: 'box',
      options: { size: 1 },
    });
    expect(app.service.importedMeshes.some((m) => m.name === 'AgentBox')).toBe(true);
    expect(app.service.selectedMesh).toBeNull();
    expect(app.service.selectedNodes).toEqual([]);

    // Base mesh tool (which calls SculptController internally) must also leave nothing selected
    await app.service.aiAgent.executeToolCall('modeler_spawn_base_mesh', {
      name: 'AgentSphereBase',
      type: 'sculpt_sphere',
      scale: 1,
    });
    expect(app.service.importedMeshes.some((m) => m.name === 'AgentSphereBase')).toBe(true);
    expect(app.service.selectedMesh).toBeNull();
    expect(app.service.selectedNodes).toEqual([]);

    // Full AI Agent prompt run with mock tool-calling response
    let callCount = 0;
    app.service.aiAgent.customFetch = vi.fn(async () => {
      callCount += 1;
      if (callCount === 1) {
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
                        name: 'modeler_create_primitive',
                        arguments: JSON.stringify({
                          name: 'PromptCreatedCylinder',
                          type: 'cylinder',
                          options: { height: 2, diameter: 1 },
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
          choices: [
            {
              message: {
                role: 'assistant',
                content: 'Created PromptCreatedCylinder.',
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as any;

    app.service.aiAgent.saveConfig({
      protocol: 'openai',
      baseUrl: 'https://mock.local/v1',
      apiKey: 'test-key',
      model: 'gpt-4o-mini',
    });

    await app.service.aiAgent.runPrompt({
      prompt: 'Create a cylinder',
      mode: 'create_or_update',
      visualCritique: false,
      checkZFighting: false,
    });

    expect(app.service.importedMeshes.some((m) => m.name === 'PromptCreatedCylinder')).toBe(true);
    expect(app.service.selectedMesh).toBeNull();
    expect(app.service.selectedNodes).toEqual([]);

    // Undo and Redo of the AI agent action also keep meshes unselected
    app.service.undo();
    expect(app.service.selectedMesh).toBeNull();
    expect(app.service.selectedNodes).toEqual([]);

    app.service.redo();
    expect(app.service.importedMeshes.some((m) => m.name === 'PromptCreatedCylinder')).toBe(true);
    expect(app.service.selectedMesh).toBeNull();
    expect(app.service.selectedNodes).toEqual([]);
  });
});
