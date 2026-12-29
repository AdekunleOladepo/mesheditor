import type { MeshEditorApp } from '../MeshEditorApp';
import type { ExportOptions, ExportSaveIntent } from '../types';
import { ElectronBridgeAPI, MeshEditorPlatformAdapter, NativeFilePayload, RecentFileEntry } from './PlatformAdapter';

const PRIMARY_MODEL_EXTENSIONS = new Set([
  '.babylon',
  '.glb',
  '.gltf',
  '.obj',
  '.stl',
  '.ply',
  '.fbx',
  '.dae',
  '.splat',
  '.spz',
  '.sog',
]);

/**
 * Desktop Platform Adapter for Electron (macOS, Windows, Linux).
 * Integrates native OS file open/save dialogs, direct .babylon overwrite saves,
 * native application menu bar commands, macOS Quick Look, proxy icons, file associations, and window styling.
 */
export class ElectronPlatformAdapter implements MeshEditorPlatformAdapter {
  public readonly id = 'electron';
  public readonly name = 'Electron Desktop Adapter (macOS / Windows / Linux)';

  private bridge: ElectronBridgeAPI | undefined;
  private unsubscribeMenu?: () => void;
  private unsubscribeOpenFile?: () => void;
  private unsubscribeKeyDown?: () => void;
  private currentFilePath?: string;
  private currentSceneFilePath?: string;

  constructor(bridge?: ElectronBridgeAPI) {
    this.bridge = bridge || (typeof window !== 'undefined' ? window.meshEditorElectron : undefined);
  }

  public static isSupported(): boolean {
    return typeof window !== 'undefined' && !!window.meshEditorElectron?.isElectron;
  }

  public initialize(app: MeshEditorApp): void {
    if (!this.bridge) return;

    // Apply platform-specific classes for native macOS styling
    if (typeof document !== 'undefined' && document.body) {
      document.body.classList.add('is-electron');
      if (this.bridge.platform === 'darwin') {
        document.body.classList.add('is-electron-mac');
      }
    }

    // Register native macOS Quick Look Preview in the File menu
    if (this.bridge.platform === 'darwin') {
      app.registerFileMenuItem({
        id: 'menuFileNativeQuickLook',
        label: 'Quick Look Preview',
        icon: 'eye',
        shortcut: 'Space',
        onClick: async () => {
          await this.triggerQuickLook(app);
        },
      });

      // Handle Spacebar shortcut for Quick Look (only when not editing text in inputs)
      if (typeof window !== 'undefined') {
        const handleKeyDown = (e: KeyboardEvent) => {
          if (e.code === 'Space' && !e.repeat) {
            const target = e.target as HTMLElement | null;
            const isEditable =
              target &&
              (target.tagName === 'INPUT' ||
                target.tagName === 'TEXTAREA' ||
                target.isContentEditable ||
                target.getAttribute('contenteditable') === 'true' ||
                target.closest('input') ||
                target.closest('textarea'));
            if (!isEditable) {
              e.preventDefault();
              this.triggerQuickLook(app);
            }
          }
        };
        window.addEventListener('keydown', handleKeyDown);
        this.unsubscribeKeyDown = () => window.removeEventListener('keydown', handleKeyDown);
      }
    }

    // Hook scene modifications to update macOS native dirty indicator dot
    const origSceneModified = app.service.events.onSceneModified;
    app.service.events.onSceneModified = () => {
      origSceneModified?.();
      this.bridge?.setDocumentEdited?.(true);
    };

    const origHistoryChanged = app.service.events.onHistoryChanged;
    app.service.events.onHistoryChanged = (canUndo, canRedo) => {
      origHistoryChanged?.(canUndo, canRedo);
      this.bridge?.setDocumentEdited?.(canUndo);
    };

    const getDeepActiveElement = (): HTMLElement | null => {
      if (typeof document === 'undefined') return null;
      let active: Element | null = document.activeElement;
      while (active && (active as HTMLElement).shadowRoot?.activeElement) {
        active = (active as HTMLElement).shadowRoot!.activeElement;
      }
      return active instanceof HTMLElement ? active : null;
    };

    const NON_TEXT_INPUT_TYPES = new Set([
      'button',
      'checkbox',
      'color',
      'file',
      'hidden',
      'image',
      'radio',
      'range',
      'reset',
      'submit',
    ]);

    const isTextEditableElement = (el: HTMLElement | null): boolean => {
      if (!el) return false;
      if (el.tagName === 'TEXTAREA') return true;
      if (el.tagName === 'INPUT') {
        const inputType = ((el as HTMLInputElement).type || 'text').toLowerCase();
        return !NON_TEXT_INPUT_TYPES.has(inputType);
      }
      if (el.isContentEditable || el.getAttribute('contenteditable') === 'true') return true;
      if (el.closest?.('[contenteditable="true"], .cm-content')) return true;
      return false;
    };

    const isFormControlElement = (el: HTMLElement | null): boolean => {
      if (!el) return false;
      return (
        isTextEditableElement(el) ||
        el.tagName === 'INPUT' ||
        el.tagName === 'SELECT' ||
        el.tagName === 'TEXTAREA'
      );
    };

    const hasSelectedText = (): boolean => {
      if (typeof window === 'undefined' || typeof window.getSelection !== 'function') return false;
      const sel = window.getSelection();
      return Boolean(sel && !sel.isCollapsed && sel.toString().length > 0);
    };

    const isAnyModalOpen = (): boolean => {
      if (typeof document === 'undefined') return false;
      if (
        document.querySelector(
          'dialog[open], .modal-overlay.active, #exportModal.active, #optimizeActionModal.active, #aboutModal.active, #promptHelpModal.active, #toolHelpModal.active, #assetModal.active, #newSceneConfirmModal.active'
        )
      ) {
        return true;
      }
      const heightmapModal = document.getElementById('heightmapPaintModal');
      if (heightmapModal && heightmapModal.style.display !== 'none' && heightmapModal.style.display !== '') {
        return true;
      }
      return false;
    };

    // Listen to native OS Menu Bar commands (macOS / Windows / Linux)
    this.unsubscribeMenu = this.bridge.onMenuCommand(async (command: string) => {
      const activeEl = getDeepActiveElement();
      const inTextInput = isTextEditableElement(activeEl);
      const modalOpen = isAnyModalOpen();

      switch (command) {
        case 'file:new':
          await app.newScene();
          break;
        case 'file:open':
          await app.triggerOpenModel();
          break;
        case 'file:import':
          await app.triggerImportModel();
          break;
        case 'file:save':
          await app.saveBabylonScene();
          break;
        case 'file:save-as':
          await app.saveBabylonSceneAs();
          break;
        case 'file:export':
          app.openExportDialog();
          break;
        case 'file:quicklook':
          await this.triggerQuickLook(app);
          break;
        case 'edit:undo':
          if (inTextInput) {
            this.bridge?.performEditAction?.('undo');
          } else if (!modalOpen) {
            app.service.undo();
          }
          break;
        case 'edit:redo':
          if (inTextInput) {
            this.bridge?.performEditAction?.('redo');
          } else if (!modalOpen) {
            app.service.redo();
          }
          break;
        case 'edit:copy':
          if (inTextInput || hasSelectedText()) {
            this.bridge?.performEditAction?.('copy');
          } else if (!modalOpen) {
            app.service.copySelected();
          }
          break;
        case 'edit:paste':
          if (inTextInput) {
            this.bridge?.performEditAction?.('paste');
          } else if (!modalOpen) {
            app.service.pasteAtCursor();
          }
          break;
        case 'edit:select-all':
          if (inTextInput) {
            this.bridge?.performEditAction?.('selectAll');
          } else if (!modalOpen) {
            app.service.selectAllNodes();
          }
          break;
        case 'edit:duplicate':
          if (!inTextInput && !modalOpen) {
            app.service.duplicateSelectedMesh();
          }
          break;
        case 'edit:delete':
          if (!isFormControlElement(activeEl) && !modalOpen) {
            app.service.deleteSelected();
          }
          break;
        case 'edit:group':
          if (!inTextInput && !modalOpen) {
            app.service.groupSelected();
          }
          break;
        case 'edit:ungroup':
          if (!inTextInput && !modalOpen) {
            app.service.ungroupSelected();
          }
          break;
        case 'view:focus':
          if (!isFormControlElement(activeEl) && !modalOpen) {
            app.service.focusOnSelected();
          }
          break;
        case 'view:toggle-grid':
          app.service.setGridVisible(!app.service.sceneParams.grid);
          app.saveSettingsToStorage?.();
          app.syncSettingsUI?.();
          app.updatePanelButtonStates();
          break;
        case 'view:layout-floating':
          app.setLayoutMode('floating');
          break;
        case 'view:layout-stack':
          app.setLayoutMode('stackpanel');
          break;
        case 'view:layout-dock':
          app.setLayoutMode('dock');
          break;
        case 'help:documentation':
          if (typeof app.openHelpModal === 'function') {
            app.openHelpModal();
          } else {
            const btnHelp = document.getElementById('btnHelp');
            btnHelp?.click();
          }
          break;
      }
    });

    // Listen to files opened from OS (Finder double-click, drag & drop to Dock icon, or CLI arguments)
    if (this.bridge.onFileOpenFromOS) {
      this.unsubscribeOpenFile = this.bridge.onFileOpenFromOS(async (payloads) => {
        if (payloads && payloads.length > 0) {
          this.trackOpenedPayloads(payloads);
          const files = this.payloadsToFiles(payloads);
          await app.service.loadFiles(files);
        }
      });
    }

    // Signal main process that renderer is ready to receive any queued launch files
    this.bridge.notifyReady?.();
  }

  private getFileExtension(filePath: string): string {
    const base = filePath.replace(/\\/g, '/').split('/').pop() || '';
    const dotIdx = base.lastIndexOf('.');
    return dotIdx >= 0 ? base.slice(dotIdx).toLowerCase() : '';
  }

  private extractBasenameWithoutExt(filePath: string): string {
    const base = filePath.replace(/\\/g, '/').split('/').pop() || '';
    return base.replace(/\.[^/.]+$/, '');
  }

  private buildDefaultSavePath(filenameWithExt: string): string {
    const referencePath = this.currentSceneFilePath || this.currentFilePath;
    if (!referencePath) return filenameWithExt;
    const sep = referencePath.includes('\\') && !referencePath.includes('/') ? '\\' : '/';
    const lastSepIdx = Math.max(referencePath.lastIndexOf('/'), referencePath.lastIndexOf('\\'));
    if (lastSepIdx < 0) return filenameWithExt;
    const dir = referencePath.slice(0, lastSepIdx);
    return dir ? `${dir}${sep}${filenameWithExt}` : filenameWithExt;
  }

  private trackOpenedPayloads(payloads: NativeFilePayload[]): void {
    const primary =
      payloads.find((p) => p.path && PRIMARY_MODEL_EXTENSIONS.has(this.getFileExtension(p.path))) || payloads[0];
    if (primary?.path) {
      this.currentFilePath = primary.path;
      this.currentSceneFilePath = this.getFileExtension(primary.path) === '.babylon' ? primary.path : undefined;
      this.bridge?.setRepresentedFilename?.(primary.path);
      this.bridge?.setDocumentEdited?.(false);
    }
  }

  private payloadsToFiles(payloads: NativeFilePayload[]): File[] {
    return payloads.map((p) => {
      const uint8 = p.data instanceof Uint8Array ? p.data : new Uint8Array(p.data);
      const blob = new Blob([uint8 as any], { type: p.mimeType || 'application/octet-stream' });
      const file = new File([blob], p.name, { type: p.mimeType || 'application/octet-stream' });
      if (p.path) {
        (file as any).nativePath = p.path;
      }
      return file;
    });
  }

  public async openModelDialog(app: MeshEditorApp): Promise<boolean> {
    if (!this.bridge) return false;
    const payloads = await this.bridge.openFilesDialog({
      title: 'Open 3D Model',
      kind: 'model',
      multiSelections: true,
      extensions: [
        'glb',
        'gltf',
        'obj',
        'stl',
        'ply',
        'fbx',
        'dae',
        'babylon',
        'splat',
        'spz',
        'sog',
        'bin',
        'png',
        'jpg',
        'jpeg',
        'webp',
        'bmp',
        'gif',
        'tga',
      ],
    });
    if (!payloads) return true; // User cancelled native dialog
    if (payloads.length > 0) {
      this.trackOpenedPayloads(payloads);
      const files = this.payloadsToFiles(payloads);
      await app.service.loadFiles(files);
    }
    return true;
  }

  public async importModelDialog(app: MeshEditorApp): Promise<boolean> {
    if (!this.bridge) return false;
    const payloads = await this.bridge.openFilesDialog({
      title: 'Import 3D Model into Scene',
      kind: 'model',
      multiSelections: true,
      extensions: [
        'glb',
        'gltf',
        'obj',
        'stl',
        'ply',
        'fbx',
        'dae',
        'babylon',
        'splat',
        'spz',
        'sog',
        'bin',
        'png',
        'jpg',
        'jpeg',
        'webp',
        'bmp',
        'gif',
        'tga',
      ],
    });
    if (!payloads) return true;
    if (payloads.length > 0) {
      const files = this.payloadsToFiles(payloads);
      await app.service.importFiles(files);
    }
    return true;
  }

  public async openTextureDialog(app: MeshEditorApp): Promise<boolean> {
    if (!this.bridge) return false;
    const payloads = await this.bridge.openFilesDialog({
      title: 'Select Texture Image',
      kind: 'texture',
      multiSelections: false,
      extensions: ['png', 'jpg', 'jpeg', 'webp', 'bmp', 'gif'],
    });
    if (!payloads) return true;
    if (payloads.length > 0) {
      const files = this.payloadsToFiles(payloads);
      await app.service.replaceSelectedTexture(files[0]);
    }
    return true;
  }

  public async openBumpTextureDialog(app: MeshEditorApp): Promise<boolean> {
    if (!this.bridge) return false;
    const payloads = await this.bridge.openFilesDialog({
      title: 'Select Bump / Normal Map Image',
      kind: 'texture',
      multiSelections: false,
      extensions: ['png', 'jpg', 'jpeg', 'webp', 'bmp', 'dds'],
    });
    if (!payloads) return true;
    if (payloads.length > 0) {
      const files = this.payloadsToFiles(payloads);
      app.service.applyBumpTextureToSelectedMaterial(files[0]);
      (app as any).updateMaterialGUI?.();
    }
    return true;
  }

  public async getRecentFiles(): Promise<RecentFileEntry[]> {
    if (!this.bridge?.getRecentFiles) return [];
    const list = await this.bridge.getRecentFiles();
    return (list || []).map((item) => ({
      id: item.path,
      name: item.name,
      path: item.path,
      timestamp: item.timestamp,
    }));
  }

  public async openRecentFile(entry: RecentFileEntry, app: MeshEditorApp): Promise<boolean> {
    if (!this.bridge?.openRecentFile || !entry.path) return false;
    const res = await this.bridge.openRecentFile(entry.path);
    if (!res?.ok || !res.payloads || res.payloads.length === 0) {
      app.showToast(`Recent file not found: ${entry.name}`, 'warning');
      return true;
    }
    this.trackOpenedPayloads(res.payloads);
    const files = this.payloadsToFiles(res.payloads);
    await app.service.loadFiles(files);
    return true;
  }

  public async clearRecentFiles(): Promise<void> {
    await this.bridge?.clearRecentFiles?.();
  }

  public onRecentFilesChanged(callback: (entries: RecentFileEntry[]) => void): () => void {
    if (!this.bridge?.onRecentFilesChanged) {
      return () => {};
    }
    return this.bridge.onRecentFilesChanged((list) => {
      callback(
        (list || []).map((item) => ({
          id: item.path,
          name: item.name,
          path: item.path,
          timestamp: item.timestamp,
        }))
      );
    });
  }

  public async saveExportedModel(
    blob: Blob,
    filename: string,
    format: ExportOptions['format'],
    app: MeshEditorApp,
    saveIntent: ExportSaveIntent = 'export'
  ): Promise<boolean> {
    if (!this.bridge) return false;

    const ext = `.${format.toLowerCase()}`;
    const fullFilename = filename.toLowerCase().endsWith(ext) ? filename : `${filename}${ext}`;
    const buffer = await blob.arrayBuffer();
    const bytes = new Uint8Array(buffer);

    // Direct overwrite for Save Scene when a .babylon file path is already known
    if (saveIntent === 'save' && format === 'babylon' && this.currentSceneFilePath && this.bridge.writeFile) {
      const writeRes = await this.bridge.writeFile({
        filePath: this.currentSceneFilePath,
        data: bytes,
      });

      if (writeRes?.saved) {
        const savedPath = writeRes.filePath || this.currentSceneFilePath;
        this.currentSceneFilePath = savedPath;
        this.currentFilePath = savedPath;
        app.service.markDocumentClean?.();
        this.bridge.setRepresentedFilename?.(savedPath);
        this.bridge.setDocumentEdited?.(false);
        app.showToast(`Saved scene to ${savedPath}`, 'success');
        return true;
      }

      if (writeRes?.missingDirectory) {
        // Parent folder was removed/moved — fall through to Save Scene As dialog
        this.currentSceneFilePath = undefined;
      } else {
        app.showToast(`Failed to save scene: ${writeRes?.error || 'Unknown error'}`, 'error');
        app.setStatus('Save error');
        return true;
      }
    }

    // Scene Save As (or Save fallback when no .babylon file path exists yet)
    if (saveIntent === 'save' || saveIntent === 'save-as') {
      const res = await this.bridge.saveFileDialog({
        title: 'Save Scene As',
        defaultPath: this.buildDefaultSavePath(fullFilename),
        data: bytes,
        format,
      });

      if (res.saved && res.filePath) {
        const savedBaseName = this.extractBasenameWithoutExt(res.filePath);
        if (this.getFileExtension(res.filePath) === '.babylon') {
          this.currentSceneFilePath = res.filePath;
        }
        this.currentFilePath = res.filePath;
        if (savedBaseName && typeof app.service.setSceneName === 'function') {
          app.service.setSceneName(savedBaseName, { markCustom: true });
        }
        app.service.markDocumentClean?.();
        this.bridge.setRepresentedFilename?.(res.filePath);
        this.bridge.setWindowTitle?.(`${savedBaseName || app.service.getSceneName?.() || 'Mesh Editor'} — Mesh Editor`);
        this.bridge.setDocumentEdited?.(false);
        app.showToast(`Saved scene to ${res.filePath}`, 'success');
      } else {
        app.setStatus('Save cancelled');
      }
      return true;
    }

    // Model Export — never mutates scene name, current .babylon path, represented filename, or dirty state
    const res = await this.bridge.saveFileDialog({
      title: `Export 3D Model (${format.toUpperCase()})`,
      defaultPath: fullFilename,
      data: bytes,
      format,
    });

    if (res.saved && res.filePath) {
      app.showToast(`Exported to ${res.filePath}`, 'success');
    } else {
      app.setStatus('Export cancelled');
    }
    return true;
  }

  /**
   * Triggers native macOS Quick Look preview for the current model or a rendered viewport snapshot.
   */
  public async triggerQuickLook(app: MeshEditorApp): Promise<boolean> {
    if (!this.bridge) return false;

    // 1. If the current file is a format natively supported by macOS Quick Look (e.g. USDZ, images),
    // preview the file on disk directly.
    const ext = this.currentFilePath ? this.currentFilePath.split('.').pop()?.toLowerCase() : '';
    const isDirectlySupported = ['usdz', 'reality', 'png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'tiff'].includes(
      ext || ''
    );

    if (this.currentFilePath && isDirectlySupported && this.bridge.previewFile) {
      const res = await this.bridge.previewFile(this.currentFilePath);
      if (res?.success) return true;
    }

    // 2. For 3D mesh formats (.glb, .gltf, .obj, .stl, .ply, .babylon) or unsaved scenes:
    // macOS Quick Look does not have a native glTF/OBJ parser.
    // Render a crisp beauty snapshot of the current 3D viewport canvas.
    try {
      app.service.scene?.render();
    } catch {
      // Ignore if headless or rendering not available
    }

    let snapshotDataUrl: string | null = null;
    try {
      if (app.service.canvas && typeof app.service.canvas.toDataURL === 'function') {
        snapshotDataUrl = app.service.canvas.toDataURL('image/png');
      }
    } catch {
      // Ignore
    }

    if (!snapshotDataUrl || !snapshotDataUrl.startsWith('data:image/')) {
      snapshotDataUrl = app.service.aiAgent?.captureViewportDataUrl() || null;
    }

    if (snapshotDataUrl && this.bridge.previewSnapshot) {
      const baseName = this.currentFilePath
        ? this.currentFilePath.replace(/\\/g, '/').split('/').pop()?.replace(/\.[^/.]+$/, '')
        : (app.service.exportParams?.filename || '3D_Model');
      const filename = `${baseName}_Preview.png`;

      const res = await this.bridge.previewSnapshot(snapshotDataUrl, filename, filename);
      if (res?.success) {
        return true;
      }
    }

    app.showToast('Could not open macOS Quick Look preview.', 'warning');
    return false;
  }

  public onModelLoaded(filename: string, _app: MeshEditorApp): void {
    this.bridge?.setWindowTitle?.(`${filename} — Mesh Editor`);
    this.bridge?.setDocumentEdited?.(false);
  }

  public onNewScene(_app: MeshEditorApp): void {
    this.currentFilePath = undefined;
    this.currentSceneFilePath = undefined;
    this.bridge?.setRepresentedFilename?.('');
    this.bridge?.setWindowTitle?.('Mesh Editor');
    this.bridge?.setDocumentEdited?.(false);
  }

  public dispose(): void {
    if (this.unsubscribeMenu) {
      this.unsubscribeMenu();
      this.unsubscribeMenu = undefined;
    }
    if (this.unsubscribeOpenFile) {
      this.unsubscribeOpenFile();
      this.unsubscribeOpenFile = undefined;
    }
    if (this.unsubscribeKeyDown) {
      this.unsubscribeKeyDown();
      this.unsubscribeKeyDown = undefined;
    }
  }
}
