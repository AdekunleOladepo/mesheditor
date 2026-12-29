import { NullEngine } from '@babylonjs/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MeshEditorApp } from '../../src/MeshEditorApp';

describe('Scene Objects Outliner Empty Scene Launchpad', () => {
  let container: HTMLElement;
  let engine: NullEngine;
  let app: MeshEditorApp;

  beforeEach(() => {
    localStorage.clear();
    container = document.createElement('div');
    container.id = 'test-outliner-empty-host';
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
    localStorage.clear();
  });

  it('renders the interactive empty scene launchpad when the scene has no objects', () => {
    const outlinerTree = container.querySelector('#outlinerTreeContainer') as HTMLElement;
    const emptyState = outlinerTree.querySelector('.outliner-empty-state') as HTMLElement;
    expect(emptyState).not.toBeNull();
    expect(emptyState.textContent).toContain('Start Your 3D Scene');
    expect(emptyState.querySelector('[data-empty-action="create-mesh"]')).not.toBeNull();
    expect(emptyState.querySelector('[data-empty-action="ai-agent"]')).not.toBeNull();
    expect(emptyState.querySelector('[data-empty-action="asset-pack"]')).not.toBeNull();
    expect(emptyState.querySelector('[data-empty-action="shader-studio"]')).not.toBeNull();
    expect(emptyState.querySelector('[data-empty-action="open-file"]')).not.toBeNull();
    expect(emptyState.querySelector('[data-empty-action="import-file"]')).not.toBeNull();
    expect(emptyState.querySelector('[data-empty-action="open-coach"]')).not.toBeNull();
    expect(emptyState.querySelector('.outliner-empty-recent-empty')).not.toBeNull();
  });

  it('opens the corresponding tool dialogs when clicking creation actions and more tools', () => {
    const toggleSpy = vi.spyOn(app, 'toggleDialog');

    const clicks: Array<[string, string]> = [
      ['create-mesh', 'dialog-create-primitive'],
      ['ai-agent', 'dialog-ai-agent'],
      ['asset-pack', 'dialog-asset-pack'],
      ['shader-studio', 'dialog-shader-studio'],
      ['parametric', 'dialog-parametric-generator'],
      ['voxel-painter', 'dialog-voxel-painter'],
    ];

    for (const [actionId, expectedDialogId] of clicks) {
      const btn = container.querySelector<HTMLButtonElement>(`[data-empty-action="${actionId}"]`);
      expect(btn).not.toBeNull();
      btn!.click();
      expect(toggleSpy).toHaveBeenCalledWith(expectedDialogId, true);
    }
  });

  it('triggers Open and Import file pickers and respects AI scene lock', () => {
    const openSpy = vi.spyOn(app, 'triggerOpenModel').mockResolvedValue(undefined);
    const importSpy = vi.spyOn(app, 'triggerImportModel').mockResolvedValue(undefined);

    const openBtn = container.querySelector<HTMLButtonElement>('[data-empty-action="open-file"]')!;
    const importBtn = container.querySelector<HTMLButtonElement>('[data-empty-action="import-file"]')!;

    openBtn.click();
    importBtn.click();
    expect(openSpy).toHaveBeenCalledTimes(1);
    expect(importSpy).toHaveBeenCalledTimes(1);

    (app as any).setAIGeneratingState(true);
    openBtn.click();
    importBtn.click();
    expect(openSpy).toHaveBeenCalledTimes(1);
    expect(importSpy).toHaveBeenCalledTimes(1);
    (app as any).setAIGeneratingState(false);
  });

  it('updates Open Recent live without resetting AI Coach input, supports expand/collapse, and opens entries', async () => {
    const coachInput = container.querySelector<HTMLInputElement>('.outliner-empty-coach-input')!;
    coachInput.value = 'Draft prompt text';

    for (let i = 1; i <= 5; i++) {
      await app.recentFiles.recordLoadedSource({
        name: `model_${i}.glb`,
        url: `https://example.com/assets/model_${i}.glb`,
      });
    }

    // Input value is preserved across recent-file refreshes and empty updateOutliner() calls
    app.updateOutliner();
    const sameInput = container.querySelector<HTMLInputElement>('.outliner-empty-coach-input')!;
    expect(sameInput).toBe(coachInput);
    expect(sameInput.value).toBe('Draft prompt text');

    // Collapsed to top 4 with "Show all (5)" toggle
    expect(container.querySelectorAll('.outliner-empty-recent-item')).toHaveLength(4);
    const toggleBtn = container.querySelector<HTMLButtonElement>('.outliner-empty-recent-toggle')!;
    expect(toggleBtn.hidden).toBe(false);
    expect(toggleBtn.textContent).toContain('Show all (5)');

    toggleBtn.click();
    expect(container.querySelectorAll('.outliner-empty-recent-item')).toHaveLength(5);
    expect(toggleBtn.textContent).toBe('Show less');

    const openEntrySpy = vi.spyOn(app.recentFiles, 'openEntry').mockResolvedValue(undefined);
    const firstRecent = container.querySelector<HTMLButtonElement>('.outliner-empty-recent-item')!;
    firstRecent.click();
    expect(openEntrySpy).toHaveBeenCalledTimes(1);
    expect(openEntrySpy.mock.calls[0][0].name).toBe('model_5.glb');
  });

  it('launches the Floating AI Help Coach directly and submits inline quick questions', () => {
    const openCoachSpy = vi.spyOn(app, 'openFloatingHelpCoach').mockImplementation(() => {});

    const openBtn = container.querySelector<HTMLButtonElement>('[data-empty-action="open-coach"]')!;
    openBtn.click();
    expect(openCoachSpy).toHaveBeenCalledWith();

    const form = container.querySelector<HTMLFormElement>('.outliner-empty-coach-form')!;
    const input = container.querySelector<HTMLInputElement>('.outliner-empty-coach-input')!;
    input.value = 'How do I build a stylized sword?';
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));

    expect(openCoachSpy).toHaveBeenCalledWith({
      initialQuestion: 'How do I build a stylized sword?',
      autoSend: true,
    });
    expect(input.value).toBe('');
  });

  it('switches to the scene tree when a mesh is added and restores the launchpad when cleared', () => {
    expect(container.querySelector('.outliner-empty-state')).not.toBeNull();

    const mesh = app.service.createPrimitive({ shape: 'Box', name: 'StarterCube', size: 1 });
    expect(mesh).not.toBeNull();
    app.updateOutliner();

    expect(container.querySelector('.outliner-empty-state')).toBeNull();
    expect(container.querySelector('#outlinerTreeContainer')!.textContent).toContain('StarterCube');

    app.service.selectNodes([mesh!]);
    app.service.deleteSelected();
    app.updateOutliner();

    expect(container.querySelector('.outliner-empty-state')).not.toBeNull();
  });
});
