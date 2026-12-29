import { describe, it, expect, vi, beforeEach } from 'vitest';
import { ElectronPlatformAdapter } from '../../src/adapters/ElectronPlatformAdapter';
import type { ElectronBridgeAPI, NativeFilePayload } from '../../src/adapters/PlatformAdapter';
import type { MeshEditorApp } from '../../src/MeshEditorApp';

describe('ElectronPlatformAdapter Integration Tests', () => {
  let mockBridge: ElectronBridgeAPI & {
    menuListener?: (cmd: string, payload?: any) => void;
    openFileListener?: (payloads: NativeFilePayload[]) => void;
  };
  let mockApp: Partial<MeshEditorApp>;
  let registeredMenuItems: any[];

  beforeEach(() => {
    registeredMenuItems = [];
    mockBridge = {
      isElectron: true,
      platform: 'darwin',
      openFilesDialog: vi.fn(),
      saveFileDialog: vi.fn(),
      writeFile: vi.fn(),
      setWindowTitle: vi.fn(),
      setRepresentedFilename: vi.fn(),
      setDocumentEdited: vi.fn(),
      performEditAction: vi.fn(),
      previewFile: vi.fn().mockResolvedValue({ success: true }),
      previewSnapshot: vi.fn().mockResolvedValue({ success: true, filePath: '/tmp/test.png' }),
      notifyReady: vi.fn(),
      onMenuCommand: vi.fn((cb) => {
        mockBridge.menuListener = cb;
        return () => {};
      }),
      onFileOpenFromOS: vi.fn((cb) => {
        mockBridge.openFileListener = cb;
        return () => {};
      }),
    };

    mockApp = {
      registerFileMenuItem: vi.fn((item) => {
        registeredMenuItems.push(item);
      }),
      openExportDialog: vi.fn(),
      saveBabylonScene: vi.fn().mockResolvedValue(undefined),
      saveBabylonSceneAs: vi.fn().mockResolvedValue(undefined),
      triggerOpenModel: vi.fn(),
      triggerImportModel: vi.fn(),
      showToast: vi.fn(),
      setStatus: vi.fn(),
      setLayoutMode: vi.fn(),
      updatePanelButtonStates: vi.fn(),
      service: {
        events: {},
        loadFiles: vi.fn().mockResolvedValue(undefined),
        importFiles: vi.fn().mockResolvedValue(undefined),
        replaceSelectedTexture: vi.fn().mockResolvedValue(undefined),
        setSceneName: vi.fn((name: string) => name),
        getSceneName: vi.fn(() => 'scene'),
        markDocumentClean: vi.fn(),
        undo: vi.fn(),
        redo: vi.fn(),
        copySelected: vi.fn(),
        pasteAtCursor: vi.fn(),
        selectAllNodes: vi.fn(),
        duplicateSelectedMesh: vi.fn(),
        deleteSelected: vi.fn(),
        groupSelected: vi.fn(),
        ungroupSelected: vi.fn(),
        focusOnSelected: vi.fn(),
        setGridVisible: vi.fn(),
        sceneParams: { grid: true },
        aiAgent: {
          captureViewportDataUrl: vi.fn().mockReturnValue('data:image/png;base64,mockImage'),
        },
        canvas: document.createElement('canvas'),
      } as any,
    };
  });

  it('detects Electron environment and registers native menus & Quick Look on macOS', () => {
    const adapter = new ElectronPlatformAdapter(mockBridge);
    expect(adapter.id).toBe('electron');

    adapter.initialize(mockApp as MeshEditorApp);

    expect(mockBridge.notifyReady).toHaveBeenCalled();
    expect(document.body.classList.contains('is-electron')).toBe(true);
    expect(document.body.classList.contains('is-electron-mac')).toBe(true);

    // Verifies Quick Look is registered on macOS and no colliding duplicate Save As item is injected
    const saveAsItem = registeredMenuItems.find((i) => i.id === 'menuFileNativeSaveAs');
    const quickLookItem = registeredMenuItems.find((i) => i.id === 'menuFileNativeQuickLook');

    expect(saveAsItem).toBeUndefined();
    expect(quickLookItem).toBeDefined();
    expect(quickLookItem.shortcut).toBe('Space');
  });

  it('routes native file:save, file:save-as, and file:export menu commands to distinct handlers', async () => {
    const adapter = new ElectronPlatformAdapter(mockBridge);
    adapter.initialize(mockApp as MeshEditorApp);

    await mockBridge.menuListener!('file:save');
    expect(mockApp.saveBabylonScene).toHaveBeenCalledTimes(1);
    expect(mockApp.saveBabylonSceneAs).not.toHaveBeenCalled();
    expect(mockApp.openExportDialog).not.toHaveBeenCalled();

    await mockBridge.menuListener!('file:save-as');
    expect(mockApp.saveBabylonSceneAs).toHaveBeenCalledTimes(1);
    expect(mockApp.openExportDialog).not.toHaveBeenCalled();

    await mockBridge.menuListener!('file:export');
    expect(mockApp.openExportDialog).toHaveBeenCalledTimes(1);
  });

  it('triggers native macOS Quick Look for disk files and generated viewport snapshots', async () => {
    const adapter = new ElectronPlatformAdapter(mockBridge);
    adapter.initialize(mockApp as MeshEditorApp);

    // 1. Without loaded file on disk: triggers Quick Look snapshot preview
    const snapshotSuccess = await adapter.triggerQuickLook(mockApp as MeshEditorApp);
    expect(snapshotSuccess).toBe(true);
    expect(mockBridge.previewSnapshot).toHaveBeenCalledWith(
      'data:image/png;base64,mockImage',
      '3D_Model_Preview.png',
      expect.any(String)
    );

    // 2. With loaded .glb file on disk: triggers beauty preview snapshot because macOS cannot natively parse GLB
    mockBridge.openFilesDialog = vi.fn().mockResolvedValue([
      {
        name: 'model.glb',
        path: '/Users/test/Documents/model.glb',
        data: new Uint8Array([1, 2, 3]),
        mimeType: 'model/gltf-binary',
      },
    ]);

    await adapter.openModelDialog(mockApp as MeshEditorApp);
    expect(mockBridge.setRepresentedFilename).toHaveBeenCalledWith('/Users/test/Documents/model.glb');
    expect(mockBridge.setDocumentEdited).toHaveBeenCalledWith(false);

    const glbSuccess = await adapter.triggerQuickLook(mockApp as MeshEditorApp);
    expect(glbSuccess).toBe(true);
    expect(mockBridge.previewSnapshot).toHaveBeenCalled();

    // 3. With loaded .usdz file on disk: triggers native Quick Look file preview directly
    mockBridge.openFilesDialog = vi.fn().mockResolvedValue([
      {
        name: 'model.usdz',
        path: '/Users/test/Documents/model.usdz',
        data: new Uint8Array([1, 2, 3]),
        mimeType: 'model/vnd.usdz+zip',
      },
    ]);

    await adapter.openModelDialog(mockApp as MeshEditorApp);
    const usdzSuccess = await adapter.triggerQuickLook(mockApp as MeshEditorApp);
    expect(usdzSuccess).toBe(true);
    expect(mockBridge.previewFile).toHaveBeenCalledWith('/Users/test/Documents/model.usdz');
  });

  it('handles files opened from OS (Finder double-click / Dock drag & drop)', async () => {
    const adapter = new ElectronPlatformAdapter(mockBridge);
    adapter.initialize(mockApp as MeshEditorApp);

    expect(mockBridge.openFileListener).toBeDefined();

    mockBridge.openFileListener!([
      {
        name: 'external.glb',
        path: '/Downloads/external.glb',
        data: new Uint8Array([4, 5, 6]),
        mimeType: 'model/gltf-binary',
      },
    ]);

    expect(mockBridge.setRepresentedFilename).toHaveBeenCalledWith('/Downloads/external.glb');
    expect(mockBridge.setDocumentEdited).toHaveBeenCalledWith(false);
    expect(mockApp.service!.loadFiles).toHaveBeenCalled();
  });

  it('supports direct overwrite on Save, prompts on Save As with scene rename, and keeps Export isolated from scene state', async () => {
    const adapter = new ElectronPlatformAdapter(mockBridge);
    adapter.initialize(mockApp as MeshEditorApp);

    // 1. Simulate scene edit
    mockApp.service!.events.onSceneModified!();
    expect(mockBridge.setDocumentEdited).toHaveBeenCalledWith(true);

    // 2. Export (.glb) MUST NOT change scene name, represented filename, dirty state, or current .babylon path
    mockBridge.saveFileDialog = vi.fn().mockResolvedValue({
      saved: true,
      filePath: 'C:\\Exports\\hero_export.glb',
    });
    const exportBlob = new Blob([new Uint8Array([0, 1])]);
    await adapter.saveExportedModel(exportBlob, 'hero_export', 'glb', mockApp as MeshEditorApp, 'export');

    expect(mockApp.service!.setSceneName).not.toHaveBeenCalled();
    expect(mockApp.service!.markDocumentClean).not.toHaveBeenCalled();
    expect(mockBridge.setRepresentedFilename).not.toHaveBeenCalled();
    expect(mockBridge.setDocumentEdited).not.toHaveBeenCalledWith(false);

    // 3. First Save on an unsaved scene falls back to Save Scene As dialog and renames scene
    mockBridge.saveFileDialog = vi.fn().mockResolvedValue({
      saved: true,
      filePath: 'C:\\Projects\\castle_v1.babylon',
    });
    const sceneBlob = new Blob([JSON.stringify({ meshes: [] })], { type: 'application/json' });
    await adapter.saveExportedModel(sceneBlob, 'scene', 'babylon', mockApp as MeshEditorApp, 'save');

    expect(mockBridge.saveFileDialog).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'Save Scene As',
        defaultPath: 'scene.babylon',
        format: 'babylon',
      })
    );
    expect(mockApp.service!.setSceneName).toHaveBeenCalledWith('castle_v1', { markCustom: true });
    expect(mockApp.service!.markDocumentClean).toHaveBeenCalledTimes(1);
    expect(mockBridge.setRepresentedFilename).toHaveBeenCalledWith('C:\\Projects\\castle_v1.babylon');
    expect(mockBridge.setDocumentEdited).toHaveBeenCalledWith(false);

    // 4. Subsequent Save overwrites existing .babylon file directly without opening Save dialog
    mockBridge.saveFileDialog = vi.fn();
    mockBridge.writeFile = vi.fn().mockResolvedValue({
      saved: true,
      filePath: 'C:\\Projects\\castle_v1.babylon',
    });
    await adapter.saveExportedModel(sceneBlob, 'castle_v1', 'babylon', mockApp as MeshEditorApp, 'save');

    expect(mockBridge.writeFile).toHaveBeenCalledWith(
      expect.objectContaining({
        filePath: 'C:\\Projects\\castle_v1.babylon',
      })
    );
    expect(mockBridge.saveFileDialog).not.toHaveBeenCalled();
    expect(mockApp.service!.markDocumentClean).toHaveBeenCalledTimes(2);

    // 5. Save As always opens Save dialog (defaulting to current folder) and updates scene name
    mockBridge.saveFileDialog = vi.fn().mockResolvedValue({
      saved: true,
      filePath: 'C:\\Projects\\castle_v2.babylon',
    });
    await adapter.saveExportedModel(sceneBlob, 'castle_v1', 'babylon', mockApp as MeshEditorApp, 'save-as');

    expect(mockBridge.saveFileDialog).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'Save Scene As',
        defaultPath: 'C:\\Projects\\castle_v1.babylon',
        format: 'babylon',
      })
    );
    expect(mockApp.service!.setSceneName).toHaveBeenCalledWith('castle_v2', { markCustom: true });
    expect(mockBridge.setRepresentedFilename).toHaveBeenCalledWith('C:\\Projects\\castle_v2.babylon');

    // 6. Opening a non-.babylon file (e.g. .glb) must NOT allow Save to overwrite the .glb file
    mockBridge.openFilesDialog = vi.fn().mockResolvedValue([
      {
        name: 'character.glb',
        path: 'C:\\Assets\\character.glb',
        data: new Uint8Array([1, 2, 3]),
        mimeType: 'model/gltf-binary',
      },
    ]);
    await adapter.openModelDialog(mockApp as MeshEditorApp);

    mockBridge.writeFile = vi.fn();
    mockBridge.saveFileDialog = vi.fn().mockResolvedValue({ saved: false });
    await adapter.saveExportedModel(sceneBlob, 'character', 'babylon', mockApp as MeshEditorApp, 'save');

    expect(mockBridge.writeFile).not.toHaveBeenCalled();
    expect(mockBridge.saveFileDialog).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'Save Scene As',
        defaultPath: 'C:\\Assets\\character.babylon',
        format: 'babylon',
      })
    );
    // Cancelled Save As must NOT mark document clean
    expect(mockApp.service!.markDocumentClean).toHaveBeenCalledTimes(3);
  });

  it('passes dialog kind (model vs texture) and supports Electron recent files lifecycle', async () => {
    let recentListener: ((entries: Array<{ path: string; name: string; timestamp: number }>) => void) | undefined;
    mockBridge.openFilesDialog = vi.fn().mockResolvedValue(null);
    mockBridge.getRecentFiles = vi.fn().mockResolvedValue([
      { path: '/Projects/Models/hero.babylon', name: 'hero.babylon', timestamp: 1700000000000 },
    ]);
    mockBridge.openRecentFile = vi.fn().mockResolvedValue({
      ok: true,
      payloads: [
        {
          name: 'hero.babylon',
          path: '/Projects/Models/hero.babylon',
          data: new Uint8Array([123, 125]),
          mimeType: 'application/json',
        },
      ],
    });
    mockBridge.clearRecentFiles = vi.fn().mockResolvedValue({ ok: true });
    mockBridge.onRecentFilesChanged = vi.fn((cb) => {
      recentListener = cb;
      return () => {};
    });

    const adapter = new ElectronPlatformAdapter(mockBridge);
    adapter.initialize(mockApp as MeshEditorApp);

    await adapter.openModelDialog(mockApp as MeshEditorApp);
    expect(mockBridge.openFilesDialog).toHaveBeenLastCalledWith(
      expect.objectContaining({ kind: 'model' })
    );

    await adapter.openTextureDialog(mockApp as MeshEditorApp);
    expect(mockBridge.openFilesDialog).toHaveBeenLastCalledWith(
      expect.objectContaining({ kind: 'texture' })
    );

    const recent = await adapter.getRecentFiles();
    expect(recent).toHaveLength(1);
    expect(recent[0].path).toBe('/Projects/Models/hero.babylon');

    const opened = await adapter.openRecentFile(recent[0], mockApp as MeshEditorApp);
    expect(opened).toBe(true);
    expect(mockBridge.openRecentFile).toHaveBeenCalledWith('/Projects/Models/hero.babylon');
    expect(mockBridge.setRepresentedFilename).toHaveBeenCalledWith('/Projects/Models/hero.babylon');
    expect(mockApp.service!.loadFiles).toHaveBeenCalled();

    const updates: any[] = [];
    const unsub = adapter.onRecentFilesChanged((entries) => updates.push(entries));
    recentListener?.([{ path: '/Projects/ship.glb', name: 'ship.glb', timestamp: 1700000001000 }]);
    expect(updates).toHaveLength(1);
    expect(updates[0][0].name).toBe('ship.glb');
    unsub();

    await adapter.clearRecentFiles();
    expect(mockBridge.clearRecentFiles).toHaveBeenCalled();
  });

  it('delegates copy/paste/undo/redo to native webContents when editing form fields or modals are open', async () => {
    const adapter = new ElectronPlatformAdapter(mockBridge);
    adapter.initialize(mockApp as MeshEditorApp);

    const dialogEl = document.createElement('dialog');
    dialogEl.setAttribute('open', '');
    const inputEl = document.createElement('input');
    inputEl.type = 'text';
    inputEl.value = 'https://api.example.com';
    dialogEl.appendChild(inputEl);
    document.body.appendChild(dialogEl);

    try {
      // Focus text input inside open Settings-like dialog
      inputEl.focus();

      await mockBridge.menuListener!('edit:copy');
      await mockBridge.menuListener!('edit:paste');
      await mockBridge.menuListener!('edit:select-all');
      await mockBridge.menuListener!('edit:undo');
      await mockBridge.menuListener!('edit:redo');
      await mockBridge.menuListener!('edit:delete');
      await mockBridge.menuListener!('view:focus');

      expect(mockBridge.performEditAction).toHaveBeenNthCalledWith(1, 'copy');
      expect(mockBridge.performEditAction).toHaveBeenNthCalledWith(2, 'paste');
      expect(mockBridge.performEditAction).toHaveBeenNthCalledWith(3, 'selectAll');
      expect(mockBridge.performEditAction).toHaveBeenNthCalledWith(4, 'undo');
      expect(mockBridge.performEditAction).toHaveBeenNthCalledWith(5, 'redo');
      expect(mockApp.service!.copySelected).not.toHaveBeenCalled();
      expect(mockApp.service!.pasteAtCursor).not.toHaveBeenCalled();
      expect(mockApp.service!.selectAllNodes).not.toHaveBeenCalled();
      expect(mockApp.service!.undo).not.toHaveBeenCalled();
      expect(mockApp.service!.redo).not.toHaveBeenCalled();
      expect(mockApp.service!.deleteSelected).not.toHaveBeenCalled();
      expect(mockApp.service!.focusOnSelected).not.toHaveBeenCalled();

      // Even when input is blurred, an open modal blocks 3D mesh paste/delete shortcuts
      inputEl.blur();
      await mockBridge.menuListener!('edit:paste');
      await mockBridge.menuListener!('edit:duplicate');
      expect(mockApp.service!.pasteAtCursor).not.toHaveBeenCalled();
      expect(mockApp.service!.duplicateSelectedMesh).not.toHaveBeenCalled();
    } finally {
      dialogEl.remove();
    }

    // With no modal open and no focused form field, 3D scene commands run normally
    await mockBridge.menuListener!('edit:copy');
    await mockBridge.menuListener!('edit:paste');
    await mockBridge.menuListener!('edit:select-all');
    await mockBridge.menuListener!('edit:undo');
    await mockBridge.menuListener!('edit:redo');
    expect(mockApp.service!.copySelected).toHaveBeenCalledTimes(1);
    expect(mockApp.service!.pasteAtCursor).toHaveBeenCalledTimes(1);
    expect(mockApp.service!.selectAllNodes).toHaveBeenCalledTimes(1);
    expect(mockApp.service!.undo).toHaveBeenCalledTimes(1);
    expect(mockApp.service!.redo).toHaveBeenCalledTimes(1);
  });
});

