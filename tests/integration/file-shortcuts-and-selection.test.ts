import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { NullEngine } from '@babylonjs/core';
import { MeshEditorApp } from '../../src/MeshEditorApp';
import { applyPlatformShortcutsToDOM, formatPlatformShortcut } from '../../src/utils/platformShortcuts';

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

  it('displays platform-appropriate shortcut badges for macOS and Windows/Linux (including distinct Save vs Save As)', () => {
    // macOS labels
    applyPlatformShortcutsToDOM(container, true);
    expect(container.querySelector('#btnNewScene .shortcut-tag')?.textContent?.trim()).toBe('⌥⌘N');
    expect(container.querySelector('#btnNewScene')?.getAttribute('title')).toContain('Option+Cmd+N');
    expect(container.querySelector('#btnNewScene')?.getAttribute('title')).not.toContain('Ctrl+Alt+N');
    expect(container.querySelector('#btnOpenModel .shortcut-tag')?.textContent?.trim()).toBe('⌘O');
    expect(container.querySelector('#btnImportModel .shortcut-tag')?.textContent?.trim()).toBe('⌘I');
    expect(container.querySelector('#btnSaveBabylonScene .shortcut-tag')?.textContent?.trim()).toBe('⌘S');
    expect(container.querySelector('#btnSaveBabylonSceneAs .shortcut-tag')?.textContent?.trim()).toBe('⇧⌘S');
    expect(container.querySelector('#btnExportMenu .shortcut-tag')?.textContent?.trim()).toBe('⌘E');
    expect(container.querySelector('#btnUngroup .shortcut-tag')?.textContent?.trim()).toBe('⇧⌘G');
    expect(container.querySelector('#btnShadingWireframe .shortcut-tag')?.textContent?.trim()).toBe('⇧Z');

    // Windows / Linux labels (no Apple Command glyphs; Save and Save As have distinct shortcuts)
    applyPlatformShortcutsToDOM(container, false);
    expect(container.querySelector('#btnNewScene .shortcut-tag')?.textContent?.trim()).toBe('Ctrl+Alt+N');
    expect(container.querySelector('#btnNewScene')?.getAttribute('title')).toContain('Ctrl+Alt+N');
    expect(container.querySelector('#btnNewScene')?.getAttribute('title')).not.toContain('Option+Cmd+N');
    expect(container.querySelector('#btnOpenModel .shortcut-tag')?.textContent?.trim()).toBe('Ctrl+O');
    expect(container.querySelector('#btnImportModel .shortcut-tag')?.textContent?.trim()).toBe('Ctrl+I');
    expect(container.querySelector('#btnSaveBabylonScene .shortcut-tag')?.textContent?.trim()).toBe('Ctrl+S');
    expect(container.querySelector('#btnSaveBabylonSceneAs .shortcut-tag')?.textContent?.trim()).toBe('Ctrl+Shift+S');
    expect(container.querySelector('#btnExportMenu .shortcut-tag')?.textContent?.trim()).toBe('Ctrl+E');
    expect(container.querySelector('#btnUngroup .shortcut-tag')?.textContent?.trim()).toBe('Ctrl+Shift+G');
    expect(container.querySelector('#btnShadingWireframe .shortcut-tag')?.textContent?.trim()).toBe('Shift+Z');
    expect(container.querySelector('#btnSaveBabylonScene')?.getAttribute('title')).toContain('Ctrl+S');
    expect(container.querySelector('#btnSaveBabylonScene')?.getAttribute('title')).not.toContain('Cmd+S');
    expect(formatPlatformShortcut('⌥⌘N', false)).toBe('Ctrl+Alt+N');
    expect(formatPlatformShortcut('Option+Cmd+N / Ctrl+Alt+N', true)).toBe('Option+Cmd+N');
    expect(formatPlatformShortcut('Option+Cmd+N / Ctrl+Alt+N', false)).toBe('Ctrl+Alt+N');
    expect(formatPlatformShortcut('⌘S', false)).toBe('Ctrl+S');
    expect(formatPlatformShortcut('⇧⌘S', false)).toBe('Ctrl+Shift+S');
  });

  it('triggers Open, Import, Save, Save As, and Export shortcuts and keeps Export from changing the scene name', async () => {
    const openSpy = vi.spyOn(app, 'triggerOpenModel').mockResolvedValue(undefined);
    const importSpy = vi.spyOn(app, 'triggerImportModel').mockResolvedValue(undefined);
    const saveSpy = vi.spyOn(app, 'saveBabylonScene').mockResolvedValue(undefined);
    const saveAsSpy = vi.spyOn(app, 'saveBabylonSceneAs').mockResolvedValue(undefined);
    const exportSpy = vi.spyOn(app, 'openExportDialog');

    const cmdS = new KeyboardEvent('keydown', { key: 's', metaKey: true, bubbles: true, cancelable: true });
    window.dispatchEvent(cmdS);
    expect(cmdS.defaultPrevented).toBe(true);
    expect(saveSpy).toHaveBeenCalledTimes(1);
    expect(saveAsSpy).not.toHaveBeenCalled();

    const ctrlShiftS = new KeyboardEvent('keydown', {
      key: 'S',
      ctrlKey: true,
      shiftKey: true,
      bubbles: true,
      cancelable: true,
    });
    window.dispatchEvent(ctrlShiftS);
    expect(ctrlShiftS.defaultPrevented).toBe(true);
    expect(saveAsSpy).toHaveBeenCalledTimes(1);
    expect(saveSpy).toHaveBeenCalledTimes(1);

    // Verify exporting under a different filename does NOT rename the scene
    app.service.setSceneName('OriginalScene', { markCustom: true });
    const exportModelSpy = vi.spyOn(app.service, 'exportCurrentModel').mockResolvedValue(undefined);
    app.openExportDialog();
    const filenameInput = container.querySelector<HTMLInputElement>('#exportFilenameInput');
    expect(filenameInput).toBeTruthy();
    filenameInput!.value = 'exported_asset_copy';
    container.querySelector<HTMLButtonElement>('#btnConfirmExport')?.click();
    await Promise.resolve();

    expect(exportModelSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        filename: 'exported_asset_copy',
        saveIntent: 'export',
      })
    );
    expect(app.service.getSceneName()).toBe('OriginalScene');
    exportModelSpy.mockRestore();
    exportSpy.mockClear();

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

  it('triggers New Scene via Option+Cmd+N (including macOS dead-key events) and Ctrl+Alt+N without intercepting Cmd+N', async () => {
    const newSceneSpy = vi.spyOn(app, 'newScene').mockResolvedValue(true);

    // macOS Option+Cmd+N produces a dead key ('Dead' / '˜') with code 'KeyN'
    const macOptCmdN = new KeyboardEvent('keydown', {
      key: 'Dead',
      code: 'KeyN',
      metaKey: true,
      altKey: true,
      bubbles: true,
      cancelable: true,
    });
    window.dispatchEvent(macOptCmdN);
    expect(macOptCmdN.defaultPrevented).toBe(true);
    expect(newSceneSpy).toHaveBeenCalledTimes(1);

    // Windows / Linux Ctrl+Alt+N
    const winCtrlAltN = new KeyboardEvent('keydown', {
      key: 'n',
      code: 'KeyN',
      ctrlKey: true,
      altKey: true,
      bubbles: true,
      cancelable: true,
    });
    window.dispatchEvent(winCtrlAltN);
    expect(winCtrlAltN.defaultPrevented).toBe(true);
    expect(newSceneSpy).toHaveBeenCalledTimes(2);

    // Bare Cmd+N / Ctrl+N / Cmd+Shift+N must NOT be intercepted
    const cmdN = new KeyboardEvent('keydown', {
      key: 'n',
      code: 'KeyN',
      metaKey: true,
      bubbles: true,
      cancelable: true,
    });
    window.dispatchEvent(cmdN);
    expect(cmdN.defaultPrevented).toBe(false);
    expect(newSceneSpy).toHaveBeenCalledTimes(2);

    const cmdShiftN = new KeyboardEvent('keydown', {
      key: 'N',
      code: 'KeyN',
      metaKey: true,
      shiftKey: true,
      bubbles: true,
      cancelable: true,
    });
    window.dispatchEvent(cmdShiftN);
    expect(cmdShiftN.defaultPrevented).toBe(false);
    expect(newSceneSpy).toHaveBeenCalledTimes(2);
  });

  it('prevents browser default for Option+Cmd+N, Cmd+O, and Cmd+I without opening dialogs while AI is generating', () => {
    const newSceneSpy = vi.spyOn(app, 'newScene').mockResolvedValue(false);
    const openSpy = vi.spyOn(app, 'triggerOpenModel').mockResolvedValue(undefined);
    const importSpy = vi.spyOn(app, 'triggerImportModel').mockResolvedValue(undefined);
    const exportSpy = vi.spyOn(app, 'openExportDialog');

    vi.spyOn(app, 'isAIGenerating', 'get').mockReturnValue(true);

    const optCmdN = new KeyboardEvent('keydown', {
      key: 'Dead',
      code: 'KeyN',
      metaKey: true,
      altKey: true,
      bubbles: true,
      cancelable: true,
    });
    window.dispatchEvent(optCmdN);
    expect(optCmdN.defaultPrevented).toBe(true);
    expect(newSceneSpy).not.toHaveBeenCalled();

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
