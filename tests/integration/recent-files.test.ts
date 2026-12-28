import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RecentFilesService } from '../../src/services/RecentFilesService';

describe('RecentFilesService & File > Open Recent Submenu', () => {
  let root: HTMLElement;
  let mockApp: any;
  let service: RecentFilesService;

  beforeEach(() => {
    localStorage.clear();
    root = document.createElement('div');
    root.innerHTML = `
      <div class="dropdown-wrapper open" id="dropdownFile">
        <button id="btnDropdownFile">File</button>
        <div class="dropdown-menu" id="menuFile">
          <button class="dropdown-item" id="btnOpenModel">Open...</button>
          <div class="file-submenu-container" id="fileOpenRecentContainer">
            <button
              type="button"
              class="dropdown-item dropdown-submenu-trigger"
              id="btnOpenRecentMenu"
              aria-haspopup="menu"
              aria-expanded="false"
              data-submenu-id="menuFileRecent"
            >
              <span class="btn-label">Open Recent</span>
            </button>
            <div class="dropdown-menu dropdown-submenu-menu file-recent-submenu" id="menuFileRecent" popover="auto">
              <div class="dropdown-menu-list" id="menuFileRecentList" focusgroup="menu nomemory"></div>
            </div>
          </div>
          <button class="dropdown-item" id="btnImportModel">Import...</button>
        </div>
      </div>
    `;
    document.body.appendChild(root);

    mockApp = {
      isAIGenerating: false,
      adapter: { id: 'browser', name: 'Browser' },
      service: {
        loadFiles: vi.fn().mockResolvedValue(undefined),
        loadFromUrl: vi.fn().mockResolvedValue(undefined),
      },
      getElement: (id: string) => root.querySelector(`#${id}`) as HTMLElement | null,
      closeAllDropdowns: vi.fn(() => {
        service.closeSubmenu();
      }),
      refreshIcons: vi.fn(),
      showToast: vi.fn(),
    };

    service = new RecentFilesService(mockApp);
  });

  afterEach(() => {
    service.dispose();
    root.remove();
    localStorage.clear();
  });

  it('shows empty state initially and records, opens, and clears recent URL entries in browser mode', async () => {
    service.init();
    await service.refresh();

    const list = root.querySelector('#menuFileRecentList')!;
    expect(list.textContent).toContain('No recent files');

    await service.recordLoadedSource({ name: 'spaceship.glb', url: 'https://example.com/models/spaceship.glb' });

    const items = list.querySelectorAll('.recent-file-item');
    expect(items).toHaveLength(1);
    expect(items[0].textContent).toContain('spaceship.glb');

    // Open submenu via keyboard ArrowRight
    const trigger = root.querySelector('#btnOpenRecentMenu') as HTMLElement;
    trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    expect(service.isSubmenuOpen()).toBe(true);
    expect(trigger.getAttribute('aria-expanded')).toBe('true');

    // Click recent item -> loads URL and closes dropdowns
    (items[0] as HTMLButtonElement).click();
    await Promise.resolve();
    expect(mockApp.closeAllDropdowns).toHaveBeenCalled();
    expect(mockApp.service.loadFromUrl).toHaveBeenCalledWith(
      'https://example.com/models/spaceship.glb',
      'spaceship.glb'
    );

    // Clear recent files via Clear Recent button
    const clearBtn = root.querySelector('#btnClearRecentFiles') as HTMLButtonElement;
    expect(clearBtn).not.toBeNull();
    clearBtn.click();
    await new Promise((r) => setTimeout(r, 0));

    expect(list.textContent).toContain('No recent files');
  });

  it('uses Electron adapter recent-file APIs and updates live on main-process broadcasts', async () => {
    let broadcastCb: ((entries: any[]) => void) | undefined;
    mockApp.adapter = {
      id: 'electron',
      name: 'Electron',
      getRecentFiles: vi.fn().mockResolvedValue([
        { id: '/Users/dev/Scenes/castle.babylon', name: 'castle.babylon', path: '/Users/dev/Scenes/castle.babylon', timestamp: 100 },
      ]),
      openRecentFile: vi.fn().mockResolvedValue(true),
      clearRecentFiles: vi.fn().mockResolvedValue(undefined),
      onRecentFilesChanged: vi.fn((cb) => {
        broadcastCb = cb;
        return () => {};
      }),
    };

    service.init();
    await new Promise((r) => setTimeout(r, 0));

    const list = root.querySelector('#menuFileRecentList')!;
    expect(list.textContent).toContain('castle.babylon');
    expect(list.textContent).toContain('dev/Scenes');

    const item = list.querySelector('.recent-file-item') as HTMLButtonElement;
    item.click();
    await new Promise((r) => setTimeout(r, 0));
    expect(mockApp.adapter.openRecentFile).toHaveBeenCalledWith(
      expect.objectContaining({ path: '/Users/dev/Scenes/castle.babylon' }),
      mockApp
    );

    // Main-process update broadcasts new recent file
    broadcastCb?.([
      { id: '/Users/dev/Scenes/robot.glb', name: 'robot.glb', path: '/Users/dev/Scenes/robot.glb', timestamp: 200 },
    ]);
    expect(list.textContent).toContain('robot.glb');
    expect(list.textContent).not.toContain('castle.babylon');
  });
});
