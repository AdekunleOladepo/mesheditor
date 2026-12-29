import type { MeshEditorApp } from '../MeshEditorApp';
import type { ExportOptions, ExportSaveIntent } from '../types';

export interface NativeFilePayload {
  name: string;
  path?: string;
  data: Uint8Array | ArrayBuffer;
  mimeType?: string;
}

export interface RecentFileEntry {
  id: string;
  name: string;
  path?: string;
  url?: string;
  timestamp: number;
}

export interface ElectronBridgeAPI {
  readonly isElectron: boolean;
  readonly platform: string; // 'darwin' | 'win32' | 'linux'
  openFilesDialog(options?: {
    title?: string;
    multiSelections?: boolean;
    extensions?: string[];
    kind?: 'model' | 'texture';
    defaultPath?: string;
  }): Promise<NativeFilePayload[] | null>;
  saveFileDialog(options: {
    title?: string;
    defaultPath?: string;
    data: Uint8Array | ArrayBuffer;
    format?: string;
    addToRecent?: boolean;
  }): Promise<{ saved: boolean; filePath?: string }>;
  writeFile?(options: {
    filePath: string;
    data: Uint8Array | ArrayBuffer;
  }): Promise<{ saved: boolean; filePath?: string; error?: string; missingDirectory?: boolean }>;
  getRecentFiles?(): Promise<Array<{ path: string; name: string; timestamp: number }>>;
  openRecentFile?(filePath: string): Promise<{ ok: boolean; missing?: boolean; payloads?: NativeFilePayload[] }>;
  clearRecentFiles?(): Promise<{ ok: boolean }>;
  onRecentFilesChanged?(
    callback: (entries: Array<{ path: string; name: string; timestamp: number }>) => void
  ): () => void;
  onMenuCommand(callback: (command: string, payload?: any) => void): () => void;
  onFileOpenFromOS?(callback: (payloads: NativeFilePayload[]) => void): () => void;
  notifyReady?(): void;
  previewFile?(filePath: string, displayName?: string): Promise<{ success: boolean; error?: string }>;
  previewSnapshot?(
    base64Data: string,
    filename?: string,
    displayName?: string
  ): Promise<{ success: boolean; filePath?: string; error?: string }>;
  setWindowTitle?(title: string): void;
  setRepresentedFilename?(filePath: string): void;
  setDocumentEdited?(isEdited: boolean): void;
  performEditAction?(
    action: 'undo' | 'redo' | 'cut' | 'copy' | 'paste' | 'pasteAndMatchStyle' | 'delete' | 'selectAll'
  ): void;
}

declare global {
  interface Window {
    meshEditorElectron?: ElectronBridgeAPI;
  }
}

/**
 * Adapter interface that abstracts platform-specific operations
 * (Standalone Browser, Electron Desktop App on macOS/Windows/Linux, or Embedded Host Web App).
 */
export interface MeshEditorPlatformAdapter {
  /**
   * Identifier of the platform adapter (e.g. 'browser', 'electron', 'host-app').
   */
  readonly id: string;

  /**
   * Human-readable name of the adapter.
   */
  readonly name: string;

  /**
   * Called when MeshEditorApp initializes this adapter.
   */
  initialize?(app: MeshEditorApp): void | Promise<void>;

  /**
   * Optional custom handler for "File > Open...".
   * Return `true` if the adapter handled the open dialog, or `false` to fall back to the browser file input.
   */
  openModelDialog?(app: MeshEditorApp): Promise<boolean>;

  /**
   * Optional custom handler for "File > Import...".
   * Return `true` if the adapter handled the import dialog, or `false` to fall back to the browser file input.
   */
  importModelDialog?(app: MeshEditorApp): Promise<boolean>;

  /**
   * Optional custom handler for "Replace Texture...".
   * Return `true` if the adapter handled the texture dialog, or `false` to fall back to the browser file input.
   */
  openTextureDialog?(app: MeshEditorApp): Promise<boolean>;

  /**
   * Optional custom handler for "Load Bump Map...".
   * Return `true` if the adapter handled the bump texture dialog, or `false` to fall back to the browser file input.
   */
  openBumpTextureDialog?(app: MeshEditorApp): Promise<boolean>;

  /**
   * Optional custom handler for saving/exporting a 3D model.
   * Return `true` if the adapter handled saving (e.g., native OS save dialog or host app callback),
   * or `false` to fall back to standard browser download.
   */
  saveExportedModel?(
    blob: Blob,
    filename: string,
    format: ExportOptions['format'],
    app: MeshEditorApp,
    saveIntent?: ExportSaveIntent
  ): Promise<boolean>;

  /**
   * Optional notification hook invoked when a model has been loaded.
   */
  onModelLoaded?(filename: string, app: MeshEditorApp): void;

  /**
   * Optional notification hook invoked when the user starts a fresh new scene.
   */
  onNewScene?(app: MeshEditorApp): void;

  /**
   * Optional hook returning recently opened/saved files for the File > Open Recent submenu.
   */
  getRecentFiles?(): Promise<RecentFileEntry[]>;

  /**
   * Optional hook to open a selected recent file entry.
   * Return `true` if handled by the adapter.
   */
  openRecentFile?(entry: RecentFileEntry, app: MeshEditorApp): Promise<boolean>;

  /**
   * Optional hook to clear the recent files history.
   */
  clearRecentFiles?(): Promise<void>;

  /**
   * Optional subscription to external recent-file list updates (e.g. from Electron main process).
   */
  onRecentFilesChanged?(callback: (entries: RecentFileEntry[]) => void): () => void;

  /**
   * Cleanup resources when the editor is disposed.
   */
  dispose?(): void;
}

