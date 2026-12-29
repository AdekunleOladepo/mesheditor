import type { MeshEditorApp } from '../MeshEditorApp';
import type { ExportOptions, ExportSaveIntent } from '../types';
import { MeshEditorPlatformAdapter } from './PlatformAdapter';

/**
 * Default adapter for running Mesh Editor as a standalone web application in any browser.
 * Uses standard HTML5 File inputs and Blob downloads.
 */
export class BrowserPlatformAdapter implements MeshEditorPlatformAdapter {
  public readonly id = 'browser';
  public readonly name = 'Standalone Web Browser Adapter';

  public initialize(_app: MeshEditorApp): void {
    // Standard browser mode requires no extra setup
  }

  public async openModelDialog(_app: MeshEditorApp): Promise<boolean> {
    return false; // Use standard HTML <input type="file">
  }

  public async importModelDialog(_app: MeshEditorApp): Promise<boolean> {
    return false; // Use standard HTML <input type="file">
  }

  public async saveExportedModel(
    blob: Blob,
    filename: string,
    format: ExportOptions['format'],
    app: MeshEditorApp,
    saveIntent: ExportSaveIntent = 'export'
  ): Promise<boolean> {
    if (
      saveIntent === 'save-as' &&
      format === 'babylon' &&
      typeof window !== 'undefined' &&
      typeof (window as any).showSaveFilePicker === 'function'
    ) {
      const ext = '.babylon';
      const suggestedName = filename.toLowerCase().endsWith(ext) ? filename : `${filename}${ext}`;
      try {
        const handle = await (window as any).showSaveFilePicker({
          suggestedName,
          types: [
            {
              description: 'Babylon.js Scene (.babylon)',
              accept: { 'application/json': ['.babylon'] },
            },
          ],
        });
        const writable = await handle.createWritable();
        await writable.write(blob);
        await writable.close();

        const chosenName = String(handle.name || suggestedName).replace(/\.[^/.]+$/, '');
        if (chosenName) {
          app.service.setSceneName(chosenName, { markCustom: true });
        }
        app.service.markDocumentClean();
        app.showToast(`Saved scene as "${handle.name || suggestedName}"`, 'success');
        return true;
      } catch (err: any) {
        if (err?.name === 'AbortError') {
          app.setStatus('Save cancelled');
          return true;
        }
        // Fall back to standard browser download if File System Access API is blocked/unavailable
      }
    }
    return false; // Use standard browser download
  }

  public onModelLoaded(filename: string, _app: MeshEditorApp): void {
    if (typeof document !== 'undefined' && document.body && document.getElementById('renderCanvas')?.parentElement === document.getElementById('app-container')) {
      document.title = `${filename} — Mesh Editor`;
    }
  }
}

