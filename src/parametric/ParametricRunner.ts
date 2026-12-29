import { Mesh, Node, Scene, TransformNode, Vector3 } from '@babylonjs/core';
import {
  buildParametricGeneratorSystemPrompt,
  buildParametricGeneratorUserPrompt,
  parseParametricBlueprintResponse,
} from './ParametricPrompts';
import {
  buildSeededRandomPrelude,
  coerceParameterValue,
  getDefaultParamValues,
  ParametricBlueprint,
  ParametricParamValues,
  ParametricRebuildResult,
  sanitizeBlueprintNodeName,
} from './ParametricTypes';

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

/**
 * Runtime orchestrator for AI Parametric Blueprints.
 *
 * - Generates or refines ParametricBlueprints via the active BYO-AI provider
 * - Atomically builds & live-rebuilds geometry under a dedicated root TransformNode
 *   whenever sliders change (preserving root transform position/rotation in the scene)
 * - Supports stamping independent variants (Duplicate Variant) and baking to static meshes
 */
export class ParametricRunner {
  private activeAbortController: AbortController | null = null;
  private isGeneratingBlueprint = false;
  private rebuildChain: Promise<void> = Promise.resolve();
  private activeRootUniqueId: number | null = null;

  public isGenerating(): boolean {
    return this.isGeneratingBlueprint;
  }

  public getActiveRootUniqueId(): number | null {
    return this.activeRootUniqueId;
  }

  public setActiveRootUniqueId(uniqueId: number | null): void {
    this.activeRootUniqueId = uniqueId;
  }

  public abortGeneration(): void {
    this.activeAbortController?.abort();
    this.activeAbortController = null;
    this.isGeneratingBlueprint = false;
  }

  /**
   * Generates a new ParametricBlueprint (or refines an existing one) using the configured AI provider.
   * Automatically performs 1 targeted repair retry if the initial LLM reply is malformed.
   */
  public async generateBlueprint(
    app: any,
    options: {
      prompt: string;
      existingBlueprint?: ParametricBlueprint | null;
      referenceImageDataUrl?: string | null;
      referenceImages?: string[];
      onStatus?: (detail: string) => void;
    }
  ): Promise<ParametricBlueprint> {
    const aiAgent = app?.service?.aiAgent;
    if (!aiAgent || !aiAgent.isAIConfigured?.()) {
      throw new Error('No AI provider is configured. Please configure an AI endpoint in Settings.');
    }

    const promptText = String(options.prompt || '').trim();
    const images: string[] = Array.isArray(options.referenceImages)
      ? options.referenceImages.filter((s): s is string => typeof s === 'string' && s.length > 0)
      : options.referenceImageDataUrl
        ? [options.referenceImageDataUrl]
        : [];

    if (!promptText && images.length === 0) {
      throw new Error('Please describe the parametric 3D asset or attach a reference image.');
    }

    this.activeAbortController?.abort();
    const controller = new AbortController();
    this.activeAbortController = controller;
    this.isGeneratingBlueprint = true;

    try {
      const sceneMaterialNames: string[] = (app?.service?.getSceneEditableMaterials?.() || [])
        .map((m: any) => String(m?.name || '').trim())
        .filter(Boolean);
      const systemPrompt = buildParametricGeneratorSystemPrompt();
      const userPrompt = buildParametricGeneratorUserPrompt({
        prompt: promptText || 'Recreate the attached reference image as a parametric 3D generator with useful sliders.',
        existingBlueprint: options.existingBlueprint || null,
        hasReferenceImage: images.length > 0,
        sceneMaterialNames,
      });

      let rawReply: string;
      if (images.length > 0 && typeof aiAgent.sendVisionChat === 'function') {
        rawReply = await aiAgent.sendVisionChat(
          systemPrompt,
          userPrompt,
          images,
          controller.signal,
          'parametric_generator'
        );
      } else {
        rawReply = await aiAgent.sendPlainChat(
          [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt },
          ],
          controller.signal,
          'parametric_generator'
        );
      }

      try {
        return parseParametricBlueprintResponse(rawReply);
      } catch (firstErr: any) {
        if (controller.signal.aborted || typeof aiAgent.sendPlainChat !== 'function') {
          throw firstErr;
        }
        const errMessage = firstErr?.message || String(firstErr);
        console.warn(
          '[ParametricRunner] Initial AI blueprint reply could not be parsed; requesting formatted repair:',
          errMessage
        );
        options.onStatus?.('Reformatting AI blueprint response...');

        const repairPrompt = [
          `Your previous response could not be parsed (${errMessage}).`,
          'Re-output the COMPLETE parametric blueprint using ONLY these two fenced blocks and NO other text:',
          '1. One ```json block containing strict valid JSON with "name", "description", "category", a non-empty "parameters" array, and "presets" (do NOT put "code" inside the JSON, and do NOT include comments or trailing commas).',
          '2. One ```javascript block containing the complete executable Babylon.js generator script body.',
        ].join('\n');

        const repairMessages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }> = [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ];
        if (rawReply && rawReply.trim()) {
          repairMessages.push({ role: 'assistant', content: rawReply.slice(0, 12000) });
        }
        repairMessages.push({ role: 'user', content: repairPrompt });

        const repairedReply = await aiAgent.sendPlainChat(
          repairMessages,
          controller.signal,
          'parametric_generator'
        );
        return parseParametricBlueprintResponse(repairedReply);
      }
    } finally {
      if (this.activeAbortController === controller) {
        this.activeAbortController = null;
      }
      this.isGeneratingBlueprint = false;
    }
  }

  /**
   * Locates the live root TransformNode currently driven by this parametric runner.
   */
  public findActiveRootNode(
    app: any,
    blueprintId?: string,
    rootNodeName?: string | null
  ): TransformNode | null {
    const scene: Scene | undefined = app?.service?.scene;
    if (!scene) return null;

    if (typeof this.activeRootUniqueId === 'number') {
      const byId = scene.transformNodes.find(
        (tn) => !tn.isDisposed() && tn.uniqueId === this.activeRootUniqueId
      );
      if (byId) return byId;
    }

    if (rootNodeName) {
      const byNameAndMeta = scene.transformNodes.find(
        (tn) =>
          !tn.isDisposed() &&
          tn.name === rootNodeName &&
          tn.metadata?.isParametricRoot
      );
      if (byNameAndMeta) {
        this.activeRootUniqueId = byNameAndMeta.uniqueId;
        return byNameAndMeta;
      }
    }

    if (blueprintId) {
      const byMeta = scene.transformNodes.find(
        (tn) =>
          !tn.isDisposed() &&
          tn.metadata?.isParametricRoot &&
          tn.metadata?.parametricBlueprintId === blueprintId
      );
      if (byMeta) {
        this.activeRootUniqueId = byMeta.uniqueId;
        return byMeta;
      }
    }

    if (rootNodeName) {
      const byName = scene.transformNodes.find(
        (tn) => !tn.isDisposed() && tn.name === rootNodeName
      );
      if (byName) {
        this.activeRootUniqueId = byName.uniqueId;
        return byName;
      }
    }

    return null;
  }

  /**
   * Rebuilds (or creates) the live parametric asset in the 3D scene atomically.
   * Serialized via `rebuildChain` so rapid slider drags never interleave scene mutations.
   */
  public async rebuildLive(
    app: any,
    blueprint: ParametricBlueprint,
    rawValues: ParametricParamValues,
    options: {
      createNewInstance?: boolean;
      offsetX?: number;
      replaceRootNode?: TransformNode | null;
      preserveTransform?: boolean;
    } = {}
  ): Promise<ParametricRebuildResult> {
    let result!: ParametricRebuildResult;
    const run = this.rebuildChain.then(async () => {
      result = await this.executeRebuildAtomically(app, blueprint, rawValues, options);
    });
    this.rebuildChain = run.catch(() => {});
    await run;
    return result;
  }

  /**
   * Stamps a baked, independent copy of the current parametric model next to the active one.
   */
  public async stampVariant(
    app: any,
    blueprint: ParametricBlueprint,
    rawValues: ParametricParamValues
  ): Promise<ParametricRebuildResult> {
    const existing = this.findActiveRootNode(app, blueprint.id);
    let offsetX = 2.5;
    if (existing) {
      const bounds = this.measureNodeBounds(existing);
      const width = Math.max(1.2, bounds.size.x);
      offsetX = existing.position.x + width + 0.8;
    }

    const prevRootId = this.activeRootUniqueId;
    const stamped = await this.rebuildLive(app, blueprint, rawValues, {
      createNewInstance: true,
      offsetX,
    });

    // Convert stamped copy into a normal static group and restore live link to original root
    const scene: Scene | undefined = app?.service?.scene;
    const stampedNode = scene?.transformNodes.find(
      (tn) => !tn.isDisposed() && tn.uniqueId === stamped.rootNodeUniqueId
    );
    if (stampedNode && stampedNode.metadata) {
      stampedNode.metadata.isParametricRoot = false;
      stampedNode.metadata.bakedFromParametricId = blueprint.id;
    }
    this.activeRootUniqueId = prevRootId;
    app?.updateOutliner?.();
    return stamped;
  }

  /**
   * Detaches the live root TransformNode from parametric control so it stays a normal static group.
   */
  public bakeAndDetach(app: any, blueprintId?: string): boolean {
    const rootNode = this.findActiveRootNode(app, blueprintId);
    if (!rootNode) {
      this.activeRootUniqueId = null;
      return false;
    }
    rootNode.metadata = {
      ...(rootNode.metadata || {}),
      isParametricRoot: false,
      bakedFromParametricId: blueprintId || rootNode.metadata?.parametricBlueprintId,
    };
    this.activeRootUniqueId = null;
    app?.updateOutliner?.();
    return true;
  }

  private async executeRebuildAtomically(
    app: any,
    blueprint: ParametricBlueprint,
    rawValues: ParametricParamValues,
    options: {
      createNewInstance?: boolean;
      offsetX?: number;
      replaceRootNode?: TransformNode | null;
      preserveTransform?: boolean;
    }
  ): Promise<ParametricRebuildResult> {
    const service = app?.service;
    const scene: Scene | undefined = service?.scene;
    const aiAgent = service?.aiAgent;
    if (!service || !scene || !aiAgent) {
      throw new Error('MeshEditor service is not initialized.');
    }

    const startMs = Date.now();
    const coercedValues: ParametricParamValues = { ...getDefaultParamValues(blueprint) };
    for (const def of blueprint.parameters) {
      if (rawValues[def.key] !== undefined) {
        coercedValues[def.key] = coerceParameterValue(def, rawValues[def.key]);
      }
    }

    const seedValue =
      typeof coercedValues.seed === 'number'
        ? coercedValues.seed
        : 42;

    const replaceTarget =
      !options.createNewInstance &&
      options.replaceRootNode &&
      !options.replaceRootNode.isDisposed()
        ? options.replaceRootNode
        : null;

    const existingRoot =
      options.createNewInstance || replaceTarget
        ? null
        : this.findActiveRootNode(app, blueprint.id);

    const transformSource =
      existingRoot || (replaceTarget && options.preserveTransform ? replaceTarget : null);

    const savedPos = transformSource
      ? transformSource.position.clone()
      : new Vector3(options.offsetX || 0, 0, 0);
    const savedRot = transformSource ? transformSource.rotation.clone() : Vector3.Zero();
    const savedScale = transformSource ? transformSource.scaling.clone() : Vector3.One();

    // Snapshot existing scene nodes before running the script
    const meshesBefore = new Set(scene.meshes);
    const transformsBefore = new Set(scene.transformNodes);
    const materialsBefore = new Set(scene.materials);

    const wrappedCode = [
      `const params = Object.freeze(${JSON.stringify(coercedValues)});`,
      buildSeededRandomPrelude(seedValue),
      blueprint.code,
    ].join('\n');

    try {
      await aiAgent.executeToolCall('modeler_execute_babylon_code', {
        description: `Parametric build: ${blueprint.name}`,
        code: wrappedCode,
      });
    } catch (err) {
      // Guarantee clean rollback if anything threw after meshes were added
      for (const m of [...scene.meshes]) {
        if (!meshesBefore.has(m) && !m.isDisposed() && !service.isEditorHelper(m) && !service.isGizmoMesh(m)) {
          m.dispose(false, false);
        }
      }
      for (const tn of [...scene.transformNodes]) {
        if (!transformsBefore.has(tn) && !tn.isDisposed()) {
          tn.dispose();
        }
      }
      for (const mat of [...scene.materials]) {
        if (!materialsBefore.has(mat)) {
          mat.dispose(false, false);
        }
      }
      if (Array.isArray(service.importedMeshes)) {
        service.importedMeshes = service.importedMeshes.filter((m: any) => !m.isDisposed());
      }
      service.updateStats?.();
      throw err;
    }

    const newMeshes = scene.meshes.filter(
      (m): m is Mesh =>
        !meshesBefore.has(m) &&
        m instanceof Mesh &&
        !m.isDisposed() &&
        !service.isEditorHelper(m) &&
        !service.isGizmoMesh(m) &&
        m.getTotalVertices() > 0
    );
    const newTransforms = scene.transformNodes.filter(
      (tn) => !transformsBefore.has(tn) && !tn.isDisposed()
    );

    if (newMeshes.length === 0) {
      throw new Error(`Parametric script "${blueprint.name}" produced no visible meshes.`);
    }

    // Ensure every new mesh is registered in service.importedMeshes
    if (Array.isArray(service.importedMeshes)) {
      for (const m of newMeshes) {
        if (!service.importedMeshes.includes(m)) {
          service.importedMeshes.push(m);
        }
      }
    }

    // Track whether the previous root or any of its children were selected before atomic swap
    const hadSelectionInPrevious = existingRoot
      ? this.hasSelectedNodeInside(service, existingRoot)
      : replaceTarget
        ? this.hasSelectedNodeInside(service, replaceTarget)
        : false;

    // Dispose old children only AFTER the new build succeeded (atomic swap!)
    if (existingRoot && !existingRoot.isDisposed()) {
      this.disposeNodeChildren(service, existingRoot);
    }

    // Compute combined world bounding box of newly created meshes
    let minX = Infinity;
    let minY = Infinity;
    let minZ = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    let maxZ = -Infinity;
    let totalTriangles = 0;

    for (const m of newMeshes) {
      m.computeWorldMatrix(true);
      m.refreshBoundingInfo({});
      const bb = m.getBoundingInfo().boundingBox;
      if (Number.isFinite(bb.minimumWorld.x) && Number.isFinite(bb.maximumWorld.x)) {
        minX = Math.min(minX, bb.minimumWorld.x);
        minY = Math.min(minY, bb.minimumWorld.y);
        minZ = Math.min(minZ, bb.minimumWorld.z);
        maxX = Math.max(maxX, bb.maximumWorld.x);
        maxY = Math.max(maxY, bb.maximumWorld.y);
        maxZ = Math.max(maxZ, bb.maximumWorld.z);
      }
      totalTriangles +=
        typeof service.getMeshTriangleCount === 'function'
          ? service.getMeshTriangleCount(m)
          : (() => {
              const idxCount = m.getTotalIndices();
              return idxCount > 0 ? Math.floor(idxCount / 3) : Math.floor(m.getTotalVertices() / 3);
            })();
    }

    const centerX = Number.isFinite(minX) ? (minX + maxX) * 0.5 : 0;
    const groundY = Number.isFinite(minY) ? minY : 0;
    const centerZ = Number.isFinite(minZ) ? (minZ + maxZ) * 0.5 : 0;
    const width = Number.isFinite(minX) ? round3(maxX - minX) : 1;
    const height = Number.isFinite(minY) ? round3(maxY - minY) : 1;
    const depth = Number.isFinite(minZ) ? round3(maxZ - minZ) : 1;

    const rootNode =
      existingRoot && !existingRoot.isDisposed()
        ? existingRoot
        : new TransformNode(sanitizeBlueprintNodeName(blueprint.name), scene);

    if (existingRoot && existingRoot.metadata?.parametricBlueprintId !== blueprint.id) {
      rootNode.name = sanitizeBlueprintNodeName(blueprint.name);
    }

    rootNode.parent = null;
    rootNode.position.set(centerX, groundY, centerZ);
    rootNode.rotation.set(0, 0, 0);
    rootNode.scaling.set(1, 1, 1);
    rootNode.computeWorldMatrix(true);

    const newNodeSet = new Set<Node>([...newMeshes, ...newTransforms]);
    for (const node of [...newTransforms, ...newMeshes]) {
      if (node.isDisposed() || node === rootNode) continue;
      if (!node.parent || !newNodeSet.has(node.parent)) {
        node.setParent(rootNode);
      }
    }

    // Restore user's placed world transform
    rootNode.position.copyFrom(savedPos);
    rootNode.rotation.copyFrom(savedRot);
    rootNode.scaling.copyFrom(savedScale);
    rootNode.computeWorldMatrix(true);

    rootNode.metadata = {
      isParametricRoot: true,
      parametricBlueprintId: blueprint.id,
      parametricBlueprintName: blueprint.name,
      parametricBlueprint: {
        id: blueprint.id,
        name: blueprint.name,
        description: blueprint.description,
        category: blueprint.category,
        parameters: blueprint.parameters.map((p) => ({ ...p })),
        code: blueprint.code,
        ...(blueprint.presets ? { presets: blueprint.presets.map((pr) => ({ name: pr.name, values: { ...pr.values } })) } : {}),
      },
      parametricValues: { ...coercedValues },
    };

    if (!service.groups.includes(rootNode)) {
      service.groups.push(rootNode);
    }

    if (!options.createNewInstance) {
      this.activeRootUniqueId = rootNode.uniqueId;
    }

    // Atomically dispose the replaced previous live parametric root AFTER the new one is ready
    if (replaceTarget && replaceTarget !== rootNode && !replaceTarget.isDisposed()) {
      this.disposeRootNode(service, replaceTarget);
    }

    // Keep selection pointing at the valid root node if a disposed node/child was selected
    if (hadSelectionInPrevious && typeof service.selectNodes === 'function') {
      const surviving = (service.selectedNodes || []).filter(
        (n: any) => n && !n.isDisposed?.() && n !== rootNode
      );
      service.selectNodes([rootNode, ...surviving], false);
    }

    service.suggestSceneNameIfDefault?.([
      { text: blueprint.name, stripLeadingPromptVerbs: false },
      { text: blueprint.description, stripLeadingPromptVerbs: true },
    ]);

    service.updateStats?.();
    app.updateOutliner?.();
    app.updateSceneGUI?.();
    app.updateMeshGUI?.();
    service.events?.onSceneModified?.();

    return {
      rootNodeUniqueId: rootNode.uniqueId,
      rootNodeName: rootNode.name,
      meshCount: newMeshes.length,
      triangles: totalTriangles,
      boundsSize: [width, height, depth],
      durationMs: Math.max(1, Date.now() - startMs),
    };
  }

  private hasSelectedNodeInside(service: any, rootNode: TransformNode): boolean {
    const selected: any[] = Array.isArray(service.selectedNodes) ? service.selectedNodes : [];
    const check = (node: any): boolean => {
      let cur = node;
      while (cur) {
        if (cur === rootNode) return true;
        cur = cur.parent;
      }
      return false;
    };
    if (service.selectedMesh && check(service.selectedMesh)) return true;
    return selected.some((n) => check(n));
  }

  private disposeNodeChildren(service: any, rootNode: TransformNode): void {
    const childMeshes = rootNode.getChildMeshes(false);
    const childTransforms = rootNode.getChildTransformNodes(false);
    const removedSet = new Set<any>([...childMeshes, ...childTransforms]);

    if (Array.isArray(service.importedMeshes)) {
      service.importedMeshes = service.importedMeshes.filter((m: any) => !removedSet.has(m));
    }
    if (Array.isArray(service.groups)) {
      service.groups = service.groups.filter((g: any) => !removedSet.has(g));
    }
    if (Array.isArray(service.selectedNodes)) {
      service.selectedNodes = service.selectedNodes.filter((n: any) => !removedSet.has(n));
    }
    if (service.selectedMesh && removedSet.has(service.selectedMesh)) {
      service.selectedMesh = null;
    }

    for (const m of childMeshes) {
      if (!m.isDisposed()) m.dispose(false, false);
    }
    for (const tn of childTransforms) {
      if (!tn.isDisposed()) tn.dispose();
    }
  }

  private disposeRootNode(service: any, rootNode: TransformNode): void {
    this.disposeNodeChildren(service, rootNode);
    if (Array.isArray(service.groups)) {
      service.groups = service.groups.filter((g: any) => g !== rootNode);
    }
    if (Array.isArray(service.selectedNodes)) {
      service.selectedNodes = service.selectedNodes.filter((n: any) => n !== rootNode);
    }
    if (!rootNode.isDisposed()) {
      rootNode.dispose();
    }
  }

  private measureNodeBounds(node: TransformNode): { min: Vector3; max: Vector3; size: Vector3 } {
    let min = new Vector3(Infinity, Infinity, Infinity);
    let max = new Vector3(-Infinity, -Infinity, -Infinity);
    for (const m of node.getChildMeshes(false)) {
      m.computeWorldMatrix(true);
      const bb = m.getBoundingInfo()?.boundingBox;
      if (bb && Number.isFinite(bb.minimumWorld.x)) {
        min = Vector3.Minimize(min, bb.minimumWorld);
        max = Vector3.Maximize(max, bb.maximumWorld);
      }
    }
    if (!Number.isFinite(min.x)) {
      return { min: Vector3.Zero(), max: Vector3.One(), size: Vector3.One() };
    }
    return { min, max, size: max.subtract(min) };
  }
}
