import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  Color3,
  Engine,
  Mesh,
  MeshBuilder,
  MultiMaterial,
  NullEngine,
  StandardMaterial,
  TransformNode,
  Vector3,
  VertexBuffer,
  VertexData,
} from '@babylonjs/core';
import { MeshEditorApp } from '../../src/MeshEditorApp';
import { MeshEditorService } from '../../src/MeshEditorService';

describe('Scene Hierarchy Tree, Selection-Aware Operations & Loose Parts Separation', () => {
  let engine: Engine;
  let service: MeshEditorService;
  let app: MeshEditorApp;
  let container: HTMLDivElement;

  beforeEach(() => {
    engine = new NullEngine({
      renderWidth: 800,
      renderHeight: 600,
      textureSize: 256,
      deterministicLockstep: false,
      lockstepMaxSteps: 4,
    });

    container = document.createElement('div');
    container.id = 'test-container';
    document.body.appendChild(container);

    app = new MeshEditorApp({
      container,
      engine,
      layoutMode: 'floating',
    });
    service = app.service;
  });

  afterEach(() => {
    app.dispose();
    engine.dispose();
    container.remove();
  });

  describe('1. Separate Loose Parts: Geometry Connectivity & Material Preservation', () => {
    it('does NOT disassemble a continuous mesh that contains UV seams or duplicate vertices', () => {
      // Create a cylinder or sphere mesh (which naturally has UV seams and duplicate vertices along the seam)
      const cylinder = MeshBuilder.CreateCylinder('SeamedCylinder', { height: 2, diameter: 1, tessellation: 16 }, service.scene);
      service.importedMeshes.push(cylinder);
      service.selectMesh(cylinder);

      const parts = service.separateSelectedLooseParts();
      // Continuous cylinder must remain 1 piece and not be shredded along UV seams
      expect(parts.length).toBe(1);
      expect(parts[0]).toBe(cylinder);
      expect(cylinder.isEnabled()).toBe(true);
    });

    it('separates physically disconnected loose parts into distinct meshes', () => {
      // Create two disconnected cubes and combine their geometry into one mesh
      const box1 = MeshBuilder.CreateBox('B1', { size: 1 }, service.scene);
      box1.position.x = -5;
      const box2 = MeshBuilder.CreateBox('B2', { size: 1 }, service.scene);
      box2.position.x = 5;

      const merged = Mesh.MergeMeshes([box1, box2], true, true, undefined, false, true)!;
      merged.name = 'TwoLooseCubes';
      service.importedMeshes.push(merged);
      service.selectMesh(merged);

      const parts = service.separateSelectedLooseParts();
      expect(parts.length).toBe(2);
      expect(service.importedMeshes).toContain(parts[0]);
      expect(service.importedMeshes).toContain(parts[1]);
      expect(service.importedMeshes).not.toContain(merged);
      expect(merged.isEnabled()).toBe(false);

      // Verify each part has valid geometry
      expect(parts[0].getTotalVertices()).toBeGreaterThan(0);
      expect(parts[1].getTotalVertices()).toBeGreaterThan(0);
    });

    it('preserves distinct submaterials when separating loose parts from a MultiMaterial mesh', () => {
      const matRed = new StandardMaterial('matRed', service.scene);
      matRed.diffuseColor = new Color3(1, 0, 0);

      const matBlue = new StandardMaterial('matBlue', service.scene);
      matBlue.diffuseColor = new Color3(0, 0, 1);

      const boxRed = MeshBuilder.CreateBox('BoxRed', { size: 1 }, service.scene);
      boxRed.position.x = -4;
      boxRed.material = matRed;

      const boxBlue = MeshBuilder.CreateBox('BoxBlue', { size: 1 }, service.scene);
      boxBlue.position.x = 4;
      boxBlue.material = matBlue;

      // Merge with multiMultiMaterials = true creates MultiMaterial with subMeshes
      const mergedWithMaterials = Mesh.MergeMeshes([boxRed, boxBlue], true, true, undefined, false, true)!;
      mergedWithMaterials.name = 'CompoundMesh';
      service.importedMeshes.push(mergedWithMaterials);
      service.selectMesh(mergedWithMaterials);

      expect(mergedWithMaterials.material instanceof MultiMaterial).toBe(true);

      const parts = service.separateSelectedLooseParts();
      expect(parts.length).toBe(2);

      // Loose parts should receive their respective individual materials without losing them
      const partMaterials = parts.map((p) => p.material);
      expect(partMaterials).toContain(matRed);
      expect(partMaterials).toContain(matBlue);
    });
  });

  describe('2. Selection-Aware Loose Parts & Merge Operations', () => {
    it('executes separateSelectedLooseParts on the selected node in the hierarchy', () => {
      const parent = new TransformNode('CharacterRoot', service.scene);
      const b1 = MeshBuilder.CreateBox('b1', { size: 1 }, service.scene);
      b1.position.x = -3;
      const b2 = MeshBuilder.CreateBox('b2', { size: 1 }, service.scene);
      b2.position.x = 3;
      const compound = Mesh.MergeMeshes([b1, b2], true, true)!;
      compound.name = 'LooseCompound';
      compound.parent = parent;
      service.importedMeshes.push(compound);

      // Select specific compound mesh in hierarchy
      service.selectNodes([compound]);
      expect(service.selectedMesh).toBe(compound);

      const parts = service.separateSelectedLooseParts();
      expect(parts.length).toBe(2);
      expect(service.getNodeLogicalParent(parts[0])).toBe(parent);
      expect(service.getNodeLogicalParent(parts[1])).toBe(parent);
    });

    it('executes mergeSelectedMeshes when a parent node containing child meshes is selected in the hierarchy', async () => {
      const parentGroup = new TransformNode('ParentGroup', service.scene);
      (parentGroup as any).metadata = { isEditorGroup: true };
      service.groups.push(parentGroup);

      const m1 = MeshBuilder.CreateBox('M1', { size: 1 }, service.scene);
      m1.position.x = -2;
      m1.parent = parentGroup;
      service.importedMeshes.push(m1);

      const m2 = MeshBuilder.CreateBox('M2', { size: 1 }, service.scene);
      m2.position.x = 2;
      m2.parent = parentGroup;
      service.importedMeshes.push(m2);

      // Select parent node in hierarchy
      service.selectNodes([parentGroup]);

      const merged = service.mergeSelectedMeshes();
      expect(merged).not.toBeNull();
      expect(merged?.parent).toBe(parentGroup);
      expect(parentGroup.isEnabled()).toBe(true);
      expect(merged?.isEnabled(true)).toBe(true);
      expect(service.shouldExportNode(merged!)).toBe(true);
      expect(service.importedMeshes).toContain(merged);
      expect(service.importedMeshes).not.toContain(m1);
      expect(service.importedMeshes).not.toContain(m2);

      // Merged mesh under the selected parent group must be serialized in .babylon exports
      let exportedBlob: Blob | null = null;
      service.events.onExportModel = async (blob, _filename, format) => {
        if (format === 'babylon') exportedBlob = blob;
        return true;
      };
      await service.exportCurrentModel({ format: 'babylon', filename: 'merged_parent_group' });
      expect(exportedBlob).not.toBeNull();
      const parsed = JSON.parse(await (exportedBlob as unknown as Blob).text());
      expect(parsed.meshes.map((m: any) => m.name)).toContain(merged!.name);

      // Undo and Redo must keep parentGroup and merged enabled appropriately
      service.undo();
      expect(parentGroup.isEnabled()).toBe(true);
      expect(m1.isEnabled(true)).toBe(true);
      expect(m2.isEnabled(true)).toBe(true);
      service.redo();
      expect(parentGroup.isEnabled()).toBe(true);
      expect(merged?.isEnabled(true)).toBe(true);
    });
  });

  describe('3. Scene Objects Outliner Tree View & Node Actions', () => {
    it('renders a hierarchical tree with nested indentation and chevrons for parent and child nodes', () => {
      const rootNode = new TransformNode('RootModel', service.scene);
      const childMeshA = MeshBuilder.CreateBox('ChildMeshA', { size: 1 }, service.scene);
      childMeshA.parent = rootNode;
      service.importedMeshes.push(childMeshA);

      const childMeshB = MeshBuilder.CreateSphere('ChildMeshB', { diameter: 1 }, service.scene);
      childMeshB.parent = rootNode;
      service.importedMeshes.push(childMeshB);

      app.updateOutliner();

      const outliner = container.querySelector('#outlinerTreeContainer');
      expect(outliner).not.toBeNull();
      expect(outliner?.textContent).toContain('RootModel');
      expect(outliner?.textContent).toContain('ChildMeshA');
      expect(outliner?.textContent).toContain('ChildMeshB');

      // Parent node should have a chevron toggle for expanding/collapsing
      const chevrons = outliner?.querySelectorAll('.outliner-chevron');
      expect(chevrons?.length).toBeGreaterThan(0);

      // Child meshes should have greater indentation than parent root
      const items = Array.from(outliner?.querySelectorAll('.outliner-item') || []) as HTMLElement[];
      const rootItem = items.find((el) => el.textContent?.includes('RootModel'));
      const childItem = items.find((el) => el.textContent?.includes('ChildMeshA'));

      expect(rootItem).toBeDefined();
      expect(childItem).toBeDefined();

      const rootPadding = parseInt(rootItem!.style.paddingLeft || '0', 10);
      const childPadding = parseInt(childItem!.style.paddingLeft || '0', 10);
      expect(childPadding).toBeGreaterThan(rootPadding);
    });

    it('deleting a parent node in the hierarchy also deletes all its children and descendants', () => {
      const parentNode = new TransformNode('ParentArmature', service.scene);
      const torso = MeshBuilder.CreateBox('Torso', { size: 2 }, service.scene);
      torso.parent = parentNode;
      service.importedMeshes.push(torso);

      const limb = MeshBuilder.CreateBox('Limb', { size: 1 }, service.scene);
      limb.parent = torso;
      service.importedMeshes.push(limb);

      expect(service.importedMeshes).toContain(torso);
      expect(service.importedMeshes).toContain(limb);

      // Select and delete parent node
      service.selectNodes([parentNode]);
      service.deleteSelected();

      // Parent and all descendants must be disabled and removed from active scene meshes
      expect(service.importedMeshes).not.toContain(torso);
      expect(service.importedMeshes).not.toContain(limb);
      expect(torso.isEnabled()).toBe(false);
      expect(limb.isEnabled()).toBe(false);

      // Scene Objects Outliner tree must NOT contain deleted nodes
      const outliner = container.querySelector('#outlinerTreeContainer');
      expect(outliner?.textContent).not.toContain('ParentArmature');
      expect(outliner?.textContent).not.toContain('Torso');
      expect(outliner?.textContent).not.toContain('Limb');

      // Undo restores parent and all children in both service and Outliner
      service.undo();
      expect(service.importedMeshes).toContain(torso);
      expect(service.importedMeshes).toContain(limb);
      expect(torso.isEnabled()).toBe(true);
      expect(limb.isEnabled()).toBe(true);
      expect(outliner?.textContent).toContain('ParentArmature');
      expect(outliner?.textContent).toContain('Torso');
      expect(outliner?.textContent).toContain('Limb');
    });

    it('filters hierarchy tree with search input and auto-expands branches with matching objects', () => {
      const parent = new TransformNode('Character', service.scene);
      const sword = MeshBuilder.CreateBox('GoldenSword', { size: 1 }, service.scene);
      sword.parent = parent;
      service.importedMeshes.push(sword);

      const shield = MeshBuilder.CreateBox('IronShield', { size: 1 }, service.scene);
      shield.parent = parent;
      service.importedMeshes.push(shield);

      const searchInput = container.querySelector('#outlinerSearch') as HTMLInputElement;
      expect(searchInput).not.toBeNull();

      // Filter by 'Sword'
      searchInput.value = 'Sword';
      searchInput.dispatchEvent(new Event('input'));

      const outliner = container.querySelector('#outlinerTreeContainer');
      expect(outliner?.textContent).toContain('GoldenSword');
      expect(outliner?.textContent).toContain('Character'); // Parent included to display hierarchy branch
      expect(outliner?.textContent).not.toContain('IronShield');
    });

    it('toggles mesh visibility immediately on consecutive clicks of the eye icon without requiring clicking another icon', () => {
      const box = MeshBuilder.CreateBox('ToggleEyeBox', { size: 1 }, service.scene);
      service.importedMeshes.push(box);
      app.updateOutliner();

      expect(box.isVisible).toBe(true);

      const outliner = container.querySelector('#outlinerTreeContainer') as HTMLElement;
      const getEyeBtn = () => {
        const rows = Array.from(outliner.querySelectorAll('.outliner-item'));
        const row = rows.find((r) => r.textContent?.includes('ToggleEyeBox'));
        return row?.querySelector('.outliner-item-actions .outliner-btn') as HTMLButtonElement | null;
      };

      // 1st click: hides the mesh
      let eyeBtn = getEyeBtn();
      expect(eyeBtn).not.toBeNull();
      eyeBtn!.click();
      expect(box.isVisible).toBe(false);

      // 2nd consecutive click on the same eye icon: immediately makes mesh visible again
      eyeBtn = getEyeBtn();
      expect(eyeBtn).not.toBeNull();
      eyeBtn!.click();
      expect(box.isVisible).toBe(true);

      // 3rd consecutive click: hides it again
      eyeBtn = getEyeBtn();
      expect(eyeBtn).not.toBeNull();
      eyeBtn!.click();
      expect(box.isVisible).toBe(false);
    });
  });

  describe('4. Group Renaming & Selected Group Export Filename Suggestion', () => {
    it('renames a group inline in the Outliner via the rename button and F2 shortcut with Undo/Redo', () => {
      const m1 = MeshBuilder.CreateBox('SwordBlade', { size: 1 }, service.scene);
      const m2 = MeshBuilder.CreateBox('SwordHilt', { size: 0.4 }, service.scene);
      service.importedMeshes.push(m1, m2);

      service.selectNodes([m1, m2]);
      const group = service.groupSelected();
      expect(group).not.toBeNull();
      const initialName = group!.name;

      app.updateOutliner();
      const outliner = container.querySelector('#outlinerTreeContainer') as HTMLElement;
      const groupRow = outliner.querySelector(`.outliner-item[data-node-id="${group!.uniqueId}"]`) as HTMLElement;
      expect(groupRow).not.toBeNull();

      // Click the rename button on the group row
      const renameBtn = groupRow.querySelector('.outliner-btn-rename') as HTMLButtonElement;
      expect(renameBtn).not.toBeNull();
      renameBtn.click();

      const renameInput = groupRow.querySelector('.outliner-rename-input') as HTMLInputElement;
      expect(renameInput).not.toBeNull();
      expect(renameInput.value).toBe(initialName);

      // Escape cancels without changing the name
      renameInput.value = 'Canceled_Name';
      renameInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      expect(group!.name).toBe(initialName);

      // F2 opens inline rename for the selected group and Enter commits it
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'F2', bubbles: true, cancelable: true }));
      const f2Row = outliner.querySelector(`.outliner-item[data-node-id="${group!.uniqueId}"]`) as HTMLElement;
      const f2Input = f2Row.querySelector('.outliner-rename-input') as HTMLInputElement;
      expect(f2Input).not.toBeNull();

      f2Input.value = 'Medieval_Sword';
      f2Input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));

      expect(group!.name).toBe('Medieval_Sword');
      expect(outliner.textContent).toContain('Medieval_Sword');

      // Undo restores original group name; Redo reapplies renamed name
      service.undo();
      expect(group!.name).toBe(initialName);
      expect(outliner.textContent).toContain(initialName);

      service.redo();
      expect(group!.name).toBe('Medieval_Sword');
      expect(outliner.textContent).toContain('Medieval_Sword');
    });

    it('displays and renames a selected group in the Mesh Properties inspector', () => {
      const m1 = MeshBuilder.CreateBox('BarrelBody', { size: 1 }, service.scene);
      const m2 = MeshBuilder.CreateBox('BarrelHoops', { size: 1.05 }, service.scene);
      service.importedMeshes.push(m1, m2);

      service.selectNodes([m1, m2]);
      const group = service.groupSelected()!;
      expect(service.selectedMesh).toBeNull();
      expect(service.selectedNodes).toEqual([group]);

      app.inspectorGui.updateMeshGUI();
      expect(app.inspectorGui.meshParams.name).toBe(group.name);

      // Trigger inspector Name controller finish-change callback
      const nameController = app.inspectorGui.meshControllers['name'] as any;
      expect(nameController).toBeDefined();
      nameController.setValue('Oak_Barrel');
      if (typeof nameController.__onFinishChange === 'function') {
        nameController.__onFinishChange('Oak_Barrel');
      }

      expect(group.name).toBe('Oak_Barrel');
      expect(app.inspectorGui.meshParams.name).toBe('Oak_Barrel');
    });

    it('suggests the selected group name as the export filename and preserves scene name on selected-only export', async () => {
      service.setSceneName('village_scene');

      const m1 = MeshBuilder.CreateBox('ChestBase', { size: 1 }, service.scene);
      const m2 = MeshBuilder.CreateBox('ChestLid', { size: 0.8 }, service.scene);
      const unrelated = MeshBuilder.CreateBox('RoadStone', { size: 1 }, service.scene);
      service.importedMeshes.push(m1, m2, unrelated);

      service.selectNodes([m1, m2]);
      const group = service.groupSelected()!;
      service.renameNode(group, 'Treasure_Chest');

      // Group is selected -> opening Export dialog immediately suggests the group name
      service.selectNodes([group]);
      app.openExportDialog();

      const filenameInput = container.querySelector('#exportFilenameInput') as HTMLInputElement;
      const selectedOnlyCheckbox = container.querySelector('#exportSelectedOnlyCheckbox') as HTMLInputElement;
      const details = container.querySelector('#exportSelectionDetails') as HTMLElement;
      expect(filenameInput.value).toBe('Treasure_Chest');

      // Checking "Export selected objects only" keeps the group name and displays group mesh count
      selectedOnlyCheckbox.checked = true;
      selectedOnlyCheckbox.dispatchEvent(new Event('change'));
      expect(filenameInput.value).toBe('Treasure_Chest');
      expect(details.textContent).toContain('Group "Treasure_Chest" (2 meshes)');

      // Unchecking "Export selected objects only" switches untouched filename back to scene name
      selectedOnlyCheckbox.checked = false;
      selectedOnlyCheckbox.dispatchEvent(new Event('change'));
      expect(filenameInput.value).toBe('village_scene');

      // Checking it back on restores the selected group name suggestion
      selectedOnlyCheckbox.checked = true;
      selectedOnlyCheckbox.dispatchEvent(new Event('change'));
      expect(filenameInput.value).toBe('Treasure_Chest');

      // Confirming selected-only export uses the group filename and does NOT overwrite the scene name
      const exportSpy = vi.spyOn(service, 'exportCurrentModel').mockResolvedValue(undefined as any);
      const btnConfirm = container.querySelector('#btnConfirmExport') as HTMLButtonElement;
      btnConfirm.click();

      expect(exportSpy).toHaveBeenCalledWith({
        filename: 'Treasure_Chest',
        format: 'glb',
        selectedOnly: true,
        saveIntent: 'export',
      });
      expect(service.getSceneName()).toBe('village_scene');
    });

    it('does not overwrite a user-typed export filename when toggling Export selected objects only', () => {
      service.setSceneName('dungeon_pack');

      const m1 = MeshBuilder.CreateBox('TorchBody', { size: 1 }, service.scene);
      const m2 = MeshBuilder.CreateBox('TorchFlame', { size: 0.4 }, service.scene);
      service.importedMeshes.push(m1, m2);

      service.selectNodes([m1, m2]);
      const group = service.groupSelected()!;
      service.renameNode(group, 'Wall_Torch');
      service.selectNodes([group]);

      app.openExportDialog();
      const filenameInput = container.querySelector('#exportFilenameInput') as HTMLInputElement;
      const selectedOnlyCheckbox = container.querySelector('#exportSelectedOnlyCheckbox') as HTMLInputElement;

      expect(filenameInput.value).toBe('Wall_Torch');

      // User manually edits filename
      filenameInput.value = 'Custom_Export_Name';
      filenameInput.dispatchEvent(new Event('input'));

      // Toggling checkbox preserves user's manual filename
      selectedOnlyCheckbox.checked = true;
      selectedOnlyCheckbox.dispatchEvent(new Event('change'));
      expect(filenameInput.value).toBe('Custom_Export_Name');

      selectedOnlyCheckbox.checked = false;
      selectedOnlyCheckbox.dispatchEvent(new Event('change'));
      expect(filenameInput.value).toBe('Custom_Export_Name');
    });

    it('selects all top-level groups and loose meshes via Ctrl/Cmd+A without double-selecting group children', () => {
      const gChild1 = MeshBuilder.CreateBox('GroupedPartA', { size: 1 }, service.scene);
      const gChild2 = MeshBuilder.CreateBox('GroupedPartB', { size: 1 }, service.scene);
      const loose1 = MeshBuilder.CreateSphere('LooseOrb', { diameter: 1 }, service.scene);
      const loose2 = MeshBuilder.CreateCylinder('LoosePillar', { height: 2, diameter: 0.6 }, service.scene);
      service.importedMeshes.push(gChild1, gChild2, loose1, loose2);

      // Put gChild1 & gChild2 into a group, then clear selection
      service.selectNodes([gChild1, gChild2]);
      const group = service.groupSelected()!;
      service.selectNodes([]);
      expect(service.selectedNodes.length).toBe(0);

      // Press Ctrl+A
      const ev = new KeyboardEvent('keydown', { key: 'a', ctrlKey: true, bubbles: true, cancelable: true });
      window.dispatchEvent(ev);

      expect(ev.defaultPrevented).toBe(true);
      expect(service.selectedNodes).toEqual([group, loose1, loose2]);
      expect(service.selectedNodes).not.toContain(gChild1);
      expect(service.selectedNodes).not.toContain(gChild2);

      // Does not hijack Ctrl/Cmd+A while typing in an input field
      service.selectNodes([]);
      const searchInput = container.querySelector('#outlinerSearch') as HTMLInputElement;
      searchInput.focus();
      const inputEv = new KeyboardEvent('keydown', { key: 'a', metaKey: true, bubbles: true, cancelable: true });
      searchInput.dispatchEvent(inputEv);
      expect(inputEv.defaultPrevented).toBe(false);
      expect(service.selectedNodes.length).toBe(0);
    });
  });
});
