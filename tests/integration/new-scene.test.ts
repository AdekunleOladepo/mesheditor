import { NullEngine, Vector3 } from '@babylonjs/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MeshEditorApp } from '../../src/MeshEditorApp';
import { MeshEditorService } from '../../src/MeshEditorService';

describe('New Scene (File Menu) Integration Tests', () => {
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

  it('renders New Scene as the first item in the File menu (#menuFile)', () => {
    const menuFile = container.querySelector('#menuFile') as HTMLElement;
    const firstItem = menuFile?.querySelector('.dropdown-item') as HTMLButtonElement;
    expect(firstItem).not.toBeNull();
    expect(firstItem.id).toBe('btnNewScene');
    expect(firstItem.textContent?.trim()).toContain('New Scene');
  });

  it('starts a new scene immediately without confirmation when the scene has no work', async () => {
    const modal = container.querySelector('#newSceneConfirmModal') as HTMLElement;
    expect(modal).not.toBeNull();
    expect(app.service.hasSceneWork()).toBe(false);

    const started = await app.newScene();
    expect(started).toBe(true);
    expect(modal.classList.contains('active')).toBe(false);
    expect(app.service.getSceneName()).toBe(MeshEditorService.DEFAULT_SCENE_NAME);
    expect(app.service.isSceneDirty()).toBe(false);
  });

  it('prompts for confirmation when work exists and preserves work on cancel', async () => {
    const box = app.service.createPrimitive({ shape: 'Box', name: 'TestCube', size: 1 });
    app.service.setSceneName('my_custom_project');
    app.service.aiAgent.chatHistory.push({ id: 'msg-1', role: 'user', content: 'Build a house', timestamp: Date.now() });

    expect(box).not.toBeNull();
    expect(app.service.importedMeshes.length).toBeGreaterThan(0);
    expect(app.service.hasSceneWork()).toBe(true);

    const modal = container.querySelector('#newSceneConfirmModal') as HTMLElement;
    const btnCancel = container.querySelector('#btnCancelNewScene') as HTMLButtonElement;

    const pending = app.newScene();
    expect(modal.classList.contains('active')).toBe(true);

    btnCancel.click();
    const result = await pending;

    expect(result).toBe(false);
    expect(modal.classList.contains('active')).toBe(false);
    expect(app.service.importedMeshes.length).toBeGreaterThan(0);
    expect(app.service.getSceneName()).toBe('my_custom_project');
    expect(app.service.aiAgent.chatHistory.length).toBe(1);
  });

  it('discards all work and resets scene, history, camera, gizmo, and chat on confirm', async () => {
    app.service.createPrimitive({ shape: 'Box', name: 'HeroCube', size: 2 });
    app.service.setSceneName('hero_level');
    app.service.setGizmoMode('rotate');
    app.service.camera.position.set(15, 22, -18);
    app.service.aiAgent.chatHistory.push({ id: 'msg-2', role: 'user', content: 'Add a tower', timestamp: Date.now() });
    app.service.scene.metadata = { meshEditor: { version: 1 } };

    const modal = container.querySelector('#newSceneConfirmModal') as HTMLElement;
    const btnConfirm = container.querySelector('#btnConfirmNewScene') as HTMLButtonElement;
    const btnNewScene = container.querySelector('#btnNewScene') as HTMLButtonElement;

    btnNewScene.click();
    expect(modal.classList.contains('active')).toBe(true);

    btnConfirm.click();
    // Wait a microtask for the async newScene() completion
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(modal.classList.contains('active')).toBe(false);
    expect(app.service.importedMeshes.length).toBe(0);
    expect(app.service.groups.length).toBe(0);
    expect(app.service.selectedNodes.length).toBe(0);
    expect(app.service.selectedMesh).toBeNull();
    expect(app.service.undoStack.length).toBe(0);
    expect(app.service.redoStack.length).toBe(0);
    expect(app.service.getSceneName()).toBe(MeshEditorService.DEFAULT_SCENE_NAME);
    expect(app.service.isSceneDirty()).toBe(false);
    expect(app.service.aiAgent.chatHistory.length).toBe(0);
    expect(app.service.gizmoMode).toBe('translate');
    expect(app.service.scene.metadata).toBeNull();
    expect(app.service.camera.position.equalsWithEpsilon(new Vector3(0, 2.5, 6), 0.001)).toBe(true);

    const btnUndo = container.querySelector('#btnUndo') as HTMLButtonElement;
    const btnRedo = container.querySelector('#btnRedo') as HTMLButtonElement;
    expect(btnUndo?.disabled).toBe(true);
    expect(btnRedo?.disabled).toBe(true);
  });

  it('allows opening Create with AI and AI Assist in the Material tool on an empty scene', () => {
    expect(app.service.importedMeshes.length).toBe(0);
    expect(app.service.selectedMesh).toBeNull();

    // Activate Material tool from the Dock bar in an empty scene
    app.activateDockTool('dialog-material');

    const dialog = container.querySelector('#dialog-material') as HTMLElement;
    const btnEmptyOpenAI = container.querySelector('#btnEmptyOpenAI') as HTMLButtonElement;
    const tabActive = container.querySelector('#matTabActive') as HTMLButtonElement;
    const tabAI = container.querySelector('#matTabAI') as HTMLButtonElement;
    const paneActive = container.querySelector('#matPaneActive') as HTMLElement;
    const paneAI = container.querySelector('#matPaneAI') as HTMLElement;
    const btnCreateMode = container.querySelector('#btnAiMaterialModeCreate') as HTMLButtonElement;
    const btnGenerate = container.querySelector('#btnAiMaterialGenerate') as HTMLButtonElement;

    expect(dialog.classList.contains('minimized')).toBe(false);
    expect(paneActive.hidden).toBe(false);
    expect(paneAI.hidden).toBe(true);

    // Clicking "Create with AI" opens AI Assist in Create mode
    btnEmptyOpenAI.click();
    expect(tabAI.getAttribute('aria-selected')).toBe('true');
    expect(paneAI.hidden).toBe(false);
    expect(paneActive.hidden).toBe(true);
    expect(btnCreateMode.getAttribute('aria-pressed')).toBe('true');
    expect(btnGenerate.disabled).toBe(false);

    // Switching back to Active and clicking the "AI Assist" tab also opens AI Assist
    tabActive.click();
    expect(paneActive.hidden).toBe(false);
    expect(paneAI.hidden).toBe(true);

    tabAI.click();
    expect(tabAI.getAttribute('aria-selected')).toBe('true');
    expect(paneAI.hidden).toBe(false);
  });
});
