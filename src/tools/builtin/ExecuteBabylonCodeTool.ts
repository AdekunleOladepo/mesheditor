import * as BABYLON_CORE from '@babylonjs/core';
import {
  AbstractMesh,
  Angle,
  Axis,
  Color3,
  Color4,
  CSG,
  CSG2,
  Curve3,
  DynamicTexture,
  GlowLayer,
  IGlowLayerOptions,
  Material,
  Matrix,
  Mesh,
  MeshBuilder,
  MultiMaterial,
  Path3D,
  PBRMaterial,
  PolygonMeshBuilder,
  Quaternion,
  Scene,
  Space,
  StandardMaterial,
  SubMesh,
  Texture,
  Tools,
  TransformNode,
  Vector2,
  Vector3,
  VertexBuffer,
  VertexData,
} from '@babylonjs/core';
import * as earcutModule from 'earcut';
const earcut: any = (earcutModule as any).default || earcutModule;
import { AbstractTool } from '../AbstractTool';
import { ToolExecutionContext } from '../ToolExecutionContext';
import { isGaussianSplatMesh } from '../../splatting/GaussianSplatUtils';
import { normalizeMeshesForMerge } from '../../geometry/vertexAttributeUtils';
import { createScriptPbrHelpers } from './babylonScriptPbrHelpers';
import { createScriptGeometryHelpers } from './babylonScriptGeometryHelpers';
import { parseColorToHex } from './babylonScriptValidation';
import {
  ParametricMaterialFallbackOptions,
  resolveParametricMaterial,
} from '../../parametric/ParametricMaterialHelper';
import {
  computeTessellationCaps,
  getPolygonBudgetPolicy,
} from '../../ai/polygonBudgetPolicy';

function createFallback2DContext(): Record<string, any> {
  const noop = () => {};
  const gradStub = () => ({ addColorStop: noop });
  return {
    fillStyle: '#000000',
    strokeStyle: '#000000',
    lineWidth: 1,
    font: '10px sans-serif',
    globalAlpha: 1,
    globalCompositeOperation: 'source-over',
    textAlign: 'left',
    textBaseline: 'alphabetic',
    fillRect: noop,
    clearRect: noop,
    strokeRect: noop,
    beginPath: noop,
    closePath: noop,
    moveTo: noop,
    lineTo: noop,
    arc: noop,
    arcTo: noop,
    ellipse: noop,
    rect: noop,
    quadraticCurveTo: noop,
    bezierCurveTo: noop,
    fill: noop,
    stroke: noop,
    clip: noop,
    save: noop,
    restore: noop,
    translate: noop,
    rotate: noop,
    scale: noop,
    transform: noop,
    setTransform: noop,
    resetTransform: noop,
    setLineDash: noop,
    getLineDash: () => [],
    fillText: noop,
    strokeText: noop,
    measureText: (text: string) => ({ width: String(text || '').length * 6 }),
    createLinearGradient: gradStub,
    createRadialGradient: gradStub,
    createConicGradient: gradStub,
    createPattern: () => null,
    drawImage: noop,
    createImageData: (w: number, h: number) => ({
      width: w,
      height: h,
      data: new Uint8ClampedArray(Math.max(1, w * h * 4)),
    }),
    getImageData: (_x: number, _y: number, w: number, h: number) => ({
      width: w,
      height: h,
      data: new Uint8ClampedArray(Math.max(1, w * h * 4)),
    }),
    putImageData: noop,
  };
}

/**
 * DynamicTexture wrapper that preserves native CanvasRenderingContext2D in browsers
 * while providing a safe no-op 2D context fallback in headless jsdom/NullEngine runs.
 */
class SafeDynamicTexture extends DynamicTexture {
  private _fallbackCtx: any = null;

  public override getContext(): any {
    const ctx = super.getContext();
    if (ctx) return ctx;
    if (!this._fallbackCtx) {
      this._fallbackCtx = createFallback2DContext();
      (this as any)._context = this._fallbackCtx;
    }
    return this._fallbackCtx;
  }

  public override update(invertY?: boolean, premulAlpha?: boolean, allowGPUOptimization?: boolean): void {
    if (this._fallbackCtx) return;
    super.update(invertY, premulAlpha, allowGPUOptimization);
  }
}

/**
 * GlowLayer wrapper that preserves proper 3D depth occlusion when scripts call
 * addIncludedOnlyMesh() or addExcludedMesh(). In stock Babylon.js, addIncludedOnlyMesh()
 * skips rendering all non-included opaque meshes into the glow RTT depth buffer, causing
 * hidden emissive parts behind solid geometry to shine through like an X-ray.
 */
class SafeGlowLayer extends GlowLayer {
  private _safeIncludedIds = new Set<number>();
  private _safeExcludedIds = new Set<number>();
  private _occlusionSelectorsInstalled = false;

  constructor(name: string, scene?: Scene, options?: Partial<IGlowLayerOptions>) {
    super(name, scene, options);
  }

  private _isAllowedToGlow(mesh: AbstractMesh): boolean {
    if (this._safeIncludedIds.size > 0 && !this._safeIncludedIds.has(mesh.uniqueId)) {
      return false;
    }
    if (this._safeExcludedIds.has(mesh.uniqueId)) {
      return false;
    }
    return true;
  }

  private _ensureOcclusionSelectors(): void {
    if (this._occlusionSelectorsInstalled) return;
    this._occlusionSelectorsInstalled = true;

    const prevColorSelector = this.customEmissiveColorSelector;
    const prevTextureSelector = this.customEmissiveTextureSelector;

    this.customEmissiveTextureSelector = (mesh: Mesh, subMesh: SubMesh, material: Material) => {
      if (!this._isAllowedToGlow(mesh)) {
        return null;
      }
      if (prevTextureSelector) {
        return prevTextureSelector(mesh, subMesh, material);
      }
      return (material as any)?.emissiveTexture ?? null;
    };

    this.customEmissiveColorSelector = (
      mesh: Mesh,
      subMesh: SubMesh,
      material: Material,
      result: Color4
    ) => {
      if (!this._isAllowedToGlow(mesh)) {
        result.set(0, 0, 0, material ? material.alpha : 1);
        return;
      }
      if (prevColorSelector) {
        prevColorSelector(mesh, subMesh, material, result);
        return;
      }
      const mat: any = material;
      if (mat?.emissiveColor) {
        let textureLevel = mat.emissiveTexture ? mat.emissiveTexture.level : 1.0;
        const emissiveIntensity = mat.emissiveIntensity ?? 1;
        textureLevel *= emissiveIntensity;
        result.set(
          mat.emissiveColor.r * textureLevel,
          mat.emissiveColor.g * textureLevel,
          mat.emissiveColor.b * textureLevel,
          mat.alpha ?? 1
        );
      } else {
        result.set(this.neutralColor.r, this.neutralColor.g, this.neutralColor.b, this.neutralColor.a);
      }
    };
  }

  public override addIncludedOnlyMesh(mesh: Mesh): void {
    if (!mesh) return;
    this._safeIncludedIds.add(mesh.uniqueId);
    this._ensureOcclusionSelectors();
  }

  public override removeIncludedOnlyMesh(mesh: Mesh): void {
    if (!mesh) return;
    this._safeIncludedIds.delete(mesh.uniqueId);
  }

  public override addExcludedMesh(mesh: Mesh): void {
    if (!mesh) return;
    this._safeExcludedIds.add(mesh.uniqueId);
    this._ensureOcclusionSelectors();
  }

  public override removeExcludedMesh(mesh: Mesh): void {
    if (!mesh) return;
    this._safeExcludedIds.delete(mesh.uniqueId);
  }
}

export class ExecuteBabylonCodeTool extends AbstractTool {
  public readonly name = 'modeler_execute_babylon_code';
  public readonly description =
    'Executes custom procedural Babylon.js JavaScript code directly against the live scene with full PBR material and high-level geometry helpers. Ideal for building complete 3D models in a single call.';

  public readonly parameters = {
    type: 'object',
    properties: {
      description: { type: 'string', description: 'Short summary of what this script builds or updates.' },
      code: {
        type: 'string',
        description:
          'JavaScript function body (supports async/await; PBR-only). Scope includes Babylon classes (scene, service, BABYLON, MeshBuilder, Mesh, TransformNode, Vector2, Vector3, Color3, Color4, Quaternion, Matrix, Curve3, Path3D, Axis, Space, Angle, Tools, PolygonMeshBuilder, GlowLayer, PBRMaterial, MultiMaterial, Texture, DynamicTexture, VertexData, VertexBuffer, CSG, CSG2, earcut), PBR helpers (createPBRMaterial, createMaterial, createPBRFromCanvas, createFacadeMaterial, createWaterMaterial, await generatePBRTexture, paintVertexGradient, paintVertexRegions, applyWorldUV, autoUV), Geometry/Architecture/2D Profile helpers (createBeveledBox, bevelMesh, extrudeShape2D, roundedRect, circle, slot, filletPolygon, createWallWithOpenings, createSweptProfile, await createArch, await createStairs, await createColumn, await createRoof, await createMolding, createLathe, createTube, createLoft, solidifyMesh, facetExtrude, facetInset, facetArc, facetCutThrough, subdivideMesh, await createTextMesh, await placeDecal, await createHeightmap), Organic/Nature/Post helpers (await createSDFMesh, getHumanoidLandmarks, applyStandProud, subdSmooth, deformMesh, createTree, createFoliageCluster, createTerrainPatch, await retopologizeMesh, await uvUnwrap, await bakeTextures, await rigMesh, separateMesh), Layout/Scene/Boolean helpers (mergeMeshes, mirrorMesh, arrayAlongPath, radialArray, gridArray, scatterOnMesh, groundMesh, placeOnTop, placeRelative, placeOnSurface, getMesh, getBounds, await booleanOp, registerMesh, getPolyCount, getRemainingPolyBudget, MAX_POLYGONS, POLYGON_BUDGET_MODE). Return a summary string or object.',
      },
    },
    required: ['code'],
  };

  public async execute(args: any, context: ToolExecutionContext): Promise<string> {
    const code = String(args.code || '');
    if (!code.trim()) {
      throw new Error('Empty code passed to modeler_execute_babylon_code.');
    }

    const meshesBefore = new Set(context.service.scene.meshes);
    const hadUserMeshesBefore = context.service.importedMeshes.some(
      (m) => !m.isDisposed() && !context.service.isEditorHelper(m)
    );
    const materialsBefore = new Set(context.service.scene.materials);
    const transformNodesBefore = new Set(context.service.scene.transformNodes);
    const effectLayersBefore = new Set(context.service.scene.effectLayers || []);
    const explicitlyRegistered: Mesh[] = [];
    const runtimeWarnings: string[] = [];
    const seenWarnings = new Set<string>();
    const pushWarning = (msg: string) => {
      if (!msg || seenWarnings.has(msg)) return;
      seenWarnings.add(msg);
      runtimeWarnings.push(msg);
    };

    const registerMesh = (m: Mesh) => {
      if (
        m &&
        m instanceof Mesh &&
        !m.isDisposed() &&
        !context.service.isEditorHelper(m) &&
        !context.service.isGizmoMesh(m)
      ) {
        context.registerCreatedMesh(m);
        explicitlyRegistered.push(m);
      }
      return m;
    };

    const registerPendingScriptMeshes = (): Mesh[] => {
      const newlyRegistered: Mesh[] = [];
      for (const m of context.service.scene.meshes) {
        if (
          !meshesBefore.has(m) &&
          m instanceof Mesh &&
          !m.isDisposed() &&
          m.isEnabled() &&
          !context.service.isEditorHelper(m) &&
          !context.service.isGizmoMesh(m) &&
          m.getTotalVertices() > 0
        ) {
          context.registerCreatedMesh(m);
          newlyRegistered.push(m);
        }
      }
      return newlyRegistered;
    };

    const pbrHelpers = createScriptPbrHelpers(context, {
      warn: pushWarning,
      materialsBefore,
    });
    const geomHelpers = createScriptGeometryHelpers(context, registerMesh, {
      warn: pushWarning,
      registerPendingMeshes: registerPendingScriptMeshes,
    });

    const resolveMeshArg = async (arg: any): Promise<Mesh | null> => {
      const resolved = await Promise.resolve(arg);
      if (!resolved) return null;
      if (typeof resolved === 'string') {
        return (
          context.findMeshByNameOrId(resolved) ||
          (context.scene.getMeshByName(resolved) as Mesh | null) ||
          null
        );
      }
      return resolved as Mesh;
    };

    const booleanOp = async (
      baseMesh: Mesh | string | Promise<Mesh | null>,
      toolMesh:
        | Mesh
        | string
        | Promise<Mesh | null>
        | Array<Mesh | string | Promise<Mesh | null>>,
      op: 'union' | 'subtract' | 'intersect' = 'subtract',
      newNameOrOpts?:
        | string
        | {
            name?: string;
            newName?: string;
            keepTool?: boolean;
            nonDestructive?: boolean;
            bevelWidth?: number;
            bevelSegments?: number;
            angleThresholdDeg?: number;
          },
      keepToolOrOpts?:
        | boolean
        | {
            keepTool?: boolean;
            nonDestructive?: boolean;
            bevelWidth?: number;
            bevelSegments?: number;
            angleThresholdDeg?: number;
          }
    ) => {
      const resolvedBase = await resolveMeshArg(baseMesh);
      const optsObj: {
        name?: string;
        newName?: string;
        keepTool?: boolean;
        nonDestructive?: boolean;
        bevelWidth?: number;
        bevelSegments?: number;
        angleThresholdDeg?: number;
      } =
        typeof newNameOrOpts === 'object' && newNameOrOpts !== null
          ? newNameOrOpts
          : typeof keepToolOrOpts === 'object' && keepToolOrOpts !== null
            ? keepToolOrOpts
            : {};
      const newName =
        typeof newNameOrOpts === 'string'
          ? newNameOrOpts
          : optsObj.newName || optsObj.name;
      const keepTool =
        typeof keepToolOrOpts === 'boolean'
          ? keepToolOrOpts
          : Boolean(optsObj.keepTool);
      const csgOptions =
        optsObj.bevelWidth !== undefined ||
        optsObj.bevelSegments !== undefined ||
        optsObj.angleThresholdDeg !== undefined ||
        optsObj.nonDestructive !== undefined
          ? {
              nonDestructive: optsObj.nonDestructive,
              bevelWidth: optsObj.bevelWidth,
              bevelSegments: optsObj.bevelSegments,
              angleThresholdDeg: optsObj.angleThresholdDeg,
            }
          : undefined;

      // Multi-cutter array support: combine cutters cleanly and perform CSG with a single final bevel
      if (Array.isArray(toolMesh)) {
        if (!resolvedBase) {
          throw new Error(
            `booleanOp requires a valid base mesh (received base=${typeof baseMesh === 'string' ? baseMesh : String(baseMesh)}).`
          );
        }
        const resolvedTools: Mesh[] = [];
        for (let i = 0; i < toolMesh.length; i++) {
          const t = await resolveMeshArg(toolMesh[i]);
          if (t && !t.isDisposed() && t.getTotalVertices() > 0) {
            resolvedTools.push(t);
          } else {
            pushWarning(`booleanOp("${resolvedBase.name}", tools[${i}], "${op}") skipped a null or empty cutter.`);
          }
        }
        if (resolvedTools.length === 0) {
          pushWarning(`booleanOp("${resolvedBase.name}", [], "${op}") received no valid cutters; returning base mesh unchanged.`);
          return resolvedBase;
        }
        if (resolvedTools.length === 1) {
          const singleRes = await context.service.performCSGOperation(
            resolvedBase,
            resolvedTools[0],
            op,
            keepTool,
            csgOptions
          );
          if (singleRes) {
            if (newName) singleRes.name = newName;
            registerMesh(singleRes);
          } else {
            pushWarning(
              `booleanOp("${resolvedBase.name}", "${resolvedTools[0].name}", "${op}") returned null (CSG failed).`
            );
          }
          return singleRes;
        }

        if (op === 'subtract' || op === 'union') {
          // Check whether cutter AABBs are pairwise disjoint (fast 1-pass merge) or overlapping (CSG union first)
          const cutterBounds = resolvedTools.map((t) => {
            t.computeWorldMatrix(true);
            t.refreshBoundingInfo({});
            const bb = t.getBoundingInfo().boundingBox;
            return { min: bb.minimumWorld, max: bb.maximumWorld };
          });
          let anyOverlap = false;
          const eps = 0.002;
          for (let i = 0; i < cutterBounds.length && !anyOverlap; i++) {
            for (let j = i + 1; j < cutterBounds.length; j++) {
              const a = cutterBounds[i];
              const b = cutterBounds[j];
              if (
                a.min.x - eps <= b.max.x &&
                a.max.x + eps >= b.min.x &&
                a.min.y - eps <= b.max.y &&
                a.max.y + eps >= b.min.y &&
                a.min.z - eps <= b.max.z &&
                a.max.z + eps >= b.min.z
              ) {
                anyOverlap = true;
                break;
              }
            }
          }

          let combinedCutter: Mesh | null = null;
          if (!anyOverlap) {
            const mergeInputs = keepTool
              ? resolvedTools.map((t, idx) => {
                  const c = t.clone(`__csg_cutter_clone_${idx}`, null, true) as Mesh;
                  c.makeGeometryUnique();
                  return c;
                })
              : resolvedTools;
            combinedCutter = geomHelpers.mergeMeshes(mergeInputs, '__csg_combined_cutters', {
              multiMaterial: false,
              disposeSource: true,
            });
          } else {
            const workingCutters = keepTool
              ? resolvedTools.map((t, idx) => {
                  const c = t.clone(`__csg_cutter_clone_${idx}`, null, true) as Mesh;
                  c.makeGeometryUnique();
                  return c;
                })
              : resolvedTools;
            combinedCutter = workingCutters[0];
            for (let i = 1; i < workingCutters.length; i++) {
              const nextUnion = await context.service.performCSGOperation(
                combinedCutter,
                workingCutters[i],
                'union',
                false
              );
              if (nextUnion) {
                combinedCutter = nextUnion;
              } else {
                // Fallback: merge remaining cutter if union failed
                const fallbackMerged = geomHelpers.mergeMeshes([combinedCutter, workingCutters[i]], '__csg_combined_cutters', {
                  multiMaterial: false,
                  disposeSource: true,
                });
                if (fallbackMerged) combinedCutter = fallbackMerged;
              }
            }
          }

          if (combinedCutter && !combinedCutter.isDisposed()) {
            const res = await context.service.performCSGOperation(
              resolvedBase,
              combinedCutter,
              op,
              false,
              csgOptions
            );
            if (!combinedCutter.isDisposed()) {
              combinedCutter.dispose(false, false);
            }
            if (res) {
              if (newName) res.name = newName;
              registerMesh(res);
            } else {
              pushWarning(
                `booleanOp("${resolvedBase.name}", [${resolvedTools.length} cutters], "${op}") returned null (CSG failed).`
              );
            }
            return res;
          }
        }

        // Sequential fallback (e.g. for 'intersect')
        let current: Mesh | null = resolvedBase;
        for (let i = 0; i < resolvedTools.length && current; i++) {
          const isLast = i === resolvedTools.length - 1;
          current = await context.service.performCSGOperation(
            current,
            resolvedTools[i],
            op,
            keepTool,
            isLast ? csgOptions : undefined
          );
        }
        if (current) {
          if (newName) current.name = newName;
          registerMesh(current);
        } else {
          pushWarning(
            `booleanOp("${resolvedBase.name}", [${resolvedTools.length} cutters], "${op}") returned null (CSG failed).`
          );
        }
        return current;
      }

      const resolvedTool = await resolveMeshArg(toolMesh);
      if (!resolvedBase || !resolvedTool) {
        throw new Error(
          `booleanOp requires two valid meshes (received base=${typeof baseMesh === 'string' ? baseMesh : resolvedBase?.name || String(baseMesh)}, tool=${typeof toolMesh === 'string' ? toolMesh : resolvedTool?.name || String(toolMesh)}). Note: booleanOp is async, use await booleanOp(...).`
        );
      }

      const res = await context.service.performCSGOperation(
        resolvedBase,
        resolvedTool,
        op,
        keepTool,
        csgOptions
      );
      if (res) {
        if (newName) res.name = newName;
        registerMesh(res);
      } else {
        pushWarning(
          `booleanOp("${resolvedBase.name}", "${resolvedTool.name}", "${op}") returned null (CSG failed).`
        );
      }
      return res;
    };

    // Scoped PBRMaterial subclass catching common Three.js / Blender property aliases with warnings
    class SafePBRMaterial extends PBRMaterial {
      public get color(): Color3 {
        return this.albedoColor;
      }
      public set color(val: any) {
        pushWarning(
          `PBRMaterial "${this.name}": use "albedoColor" instead of "color" (mapped automatically).`
        );
        this._assignAliasedAlbedo(val);
      }
      public get diffuseColor(): Color3 {
        return this.albedoColor;
      }
      public set diffuseColor(val: any) {
        pushWarning(
          `PBRMaterial "${this.name}": use "albedoColor" instead of "diffuseColor" (mapped automatically).`
        );
        this._assignAliasedAlbedo(val);
      }
      public get metalness(): number | null {
        return this.metallic;
      }
      public set metalness(val: number | null) {
        pushWarning(
          `PBRMaterial "${this.name}": use "metallic" instead of "metalness" (mapped automatically).`
        );
        this.metallic = val;
      }
      private _assignAliasedAlbedo(val: any) {
        if (val instanceof Color3) {
          this.albedoColor = val;
        } else {
          const parsed = parseColorToHex(val, '#888888');
          if (!parsed.valid) {
            pushWarning(`PBRMaterial "${this.name}": invalid aliased color value "${String(val)}".`);
          }
          this.albedoColor = Color3.FromHexString(parsed.hex);
        }
      }
    }

    const maxPolygonsBudget =
      typeof args.maxPolygonsOverride === 'number' && Number.isFinite(args.maxPolygonsOverride)
        ? Math.max(500, Math.round(args.maxPolygonsOverride))
        : (context.aiAgent?.config?.maxPolygons ?? 25000);
    const budgetScope: 'scene' | 'new_meshes' =
      args.budgetScope === 'new_meshes' ? 'new_meshes' : 'scene';
    const budgetPolicy = getPolygonBudgetPolicy(context.aiAgent?.config?.polygonBudgetMode);
    const tessCaps = computeTessellationCaps(maxPolygonsBudget, budgetPolicy);
    const clampStats = new Map<string, { count: number; maxRequested: number; cap: number }>();
    const recordClamp = (key: string, requested: number, cap: number) => {
      const existing = clampStats.get(key);
      if (existing) {
        existing.count++;
        if (requested > existing.maxRequested) existing.maxRequested = requested;
      } else {
        clampStats.set(key, { count: 1, maxRequested: requested, cap });
      }
    };

    // Scoped MeshBuilder proxy catching "radius" mistakes on diameter-only builders
    // and applying budget-adaptive tessellation clamps in balanced/strict modes.
    const diameterOnlyRadiusMaps: Record<string, Array<[string, string]>> = {
      CreateSphere: [
        ['radius', 'diameter'],
        ['radiusX', 'diameterX'],
        ['radiusY', 'diameterY'],
        ['radiusZ', 'diameterZ'],
      ],
      CreateCylinder: [
        ['radius', 'diameter'],
        ['radiusTop', 'diameterTop'],
        ['radiusBottom', 'diameterBottom'],
      ],
      CreateHemisphere: [['radius', 'diameter']],
      CreateTorus: [['radius', 'diameter']],
    };

    const clampedBuilders = new Set([
      'CreateSphere',
      'CreateHemisphere',
      'CreateIcoSphere',
      'CreateCylinder',
      'CreateCapsule',
      'CreateTorus',
      'CreateTorusKnot',
      'CreateLathe',
      'CreateTube',
    ]);

    const SafeMeshBuilder = new Proxy(MeshBuilder, {
      get(target, prop, receiver) {
        const orig = Reflect.get(target, prop, receiver);
        if (
          typeof prop === 'string' &&
          typeof orig === 'function' &&
          (prop in diameterOnlyRadiusMaps || (budgetPolicy.clampTessellation && clampedBuilders.has(prop)))
        ) {
          const mappings = diameterOnlyRadiusMaps[prop];
          return (name: string, options?: Record<string, any>, sc?: Scene) => {
            if (options && typeof options === 'object') {
              let patched: Record<string, any> | null = null;
              const ensurePatched = () => {
                if (!patched) patched = { ...options };
                return patched;
              };

              if (mappings) {
                for (const [badKey, goodKey] of mappings) {
                  if (typeof options[badKey] === 'number' && options[goodKey] === undefined) {
                    const p = ensurePatched();
                    const converted = options[badKey] * 2;
                    p[goodKey] = converted;
                    pushWarning(
                      `MeshBuilder.${prop}("${name}"): "${badKey}" is ignored by stock Babylon.js; converted to ${goodKey}=${Number(converted.toFixed(4))}. Use "${goodKey}".`
                    );
                  }
                }
              }

              if (budgetPolicy.clampTessellation) {
                const eff = patched || options;
                if (prop === 'CreateTorus') {
                  if (typeof eff.tessellation === 'number' && eff.tessellation > tessCaps.torusTessellation) {
                    recordClamp('CreateTorus', eff.tessellation, tessCaps.torusTessellation);
                    ensurePatched().tessellation = tessCaps.torusTessellation;
                  }
                } else if (prop === 'CreateTorusKnot') {
                  if (
                    typeof eff.radialSegments === 'number' &&
                    eff.radialSegments > tessCaps.torusKnotRadialSegments
                  ) {
                    recordClamp('CreateTorusKnot(radial)', eff.radialSegments, tessCaps.torusKnotRadialSegments);
                    ensurePatched().radialSegments = tessCaps.torusKnotRadialSegments;
                  }
                  if (
                    typeof eff.tubularSegments === 'number' &&
                    eff.tubularSegments > tessCaps.torusKnotTubularSegments
                  ) {
                    recordClamp('CreateTorusKnot(tubular)', eff.tubularSegments, tessCaps.torusKnotTubularSegments);
                    ensurePatched().tubularSegments = tessCaps.torusKnotTubularSegments;
                  }
                } else if (prop === 'CreateSphere' || prop === 'CreateHemisphere') {
                  const dims = [eff.diameter, eff.diameterX, eff.diameterY, eff.diameterZ].filter(
                    (v): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0
                  );
                  const effDiameter = dims.length > 0 ? Math.max(...dims) : 1;
                  const isSmall = effDiameter <= 0.14;
                  const cap = isSmall ? tessCaps.smallSphereSegments : tessCaps.sphereSegments;
                  const requested = typeof eff.segments === 'number' ? eff.segments : 32;
                  if (requested > cap && (isSmall || typeof eff.segments === 'number')) {
                    recordClamp(isSmall ? `${prop}(small)` : prop, requested, cap);
                    ensurePatched().segments = cap;
                  }
                } else if (prop === 'CreateIcoSphere') {
                  const dims = [eff.radius, eff.radiusX, eff.radiusY, eff.radiusZ].filter(
                    (v): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0
                  );
                  const effRadius = dims.length > 0 ? Math.max(...dims) : 1;
                  const isSmall = effRadius <= 0.08;
                  const cap = isSmall ? tessCaps.smallIcoSphereSubdivisions : tessCaps.icoSphereSubdivisions;
                  const requested = typeof eff.subdivisions === 'number' ? eff.subdivisions : 4;
                  if (requested > cap && (isSmall || typeof eff.subdivisions === 'number')) {
                    recordClamp(isSmall ? 'CreateIcoSphere(small)' : 'CreateIcoSphere', requested, cap);
                    ensurePatched().subdivisions = cap;
                  }
                } else if (prop === 'CreateCylinder' || prop === 'CreateCapsule') {
                  const dims =
                    prop === 'CreateCapsule'
                      ? [typeof eff.radius === 'number' ? eff.radius * 2 : undefined]
                      : [eff.diameter, eff.diameterTop, eff.diameterBottom];
                  const validDims = dims.filter(
                    (v): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0
                  );
                  const effDiameter = validDims.length > 0 ? Math.max(...validDims) : 1;
                  const isSmall = effDiameter <= 0.14;
                  const cap = isSmall ? tessCaps.smallCylinderTessellation : tessCaps.cylinderTessellation;
                  const requested = typeof eff.tessellation === 'number' ? eff.tessellation : 24;
                  if (requested > cap && (isSmall || typeof eff.tessellation === 'number')) {
                    recordClamp(isSmall ? `${prop}(small)` : prop, requested, cap);
                    ensurePatched().tessellation = cap;
                  }
                } else if (prop === 'CreateLathe') {
                  if (typeof eff.tessellation === 'number' && eff.tessellation > tessCaps.latheTessellation) {
                    recordClamp('CreateLathe', eff.tessellation, tessCaps.latheTessellation);
                    ensurePatched().tessellation = tessCaps.latheTessellation;
                  }
                } else if (prop === 'CreateTube') {
                  if (typeof eff.tessellation === 'number' && eff.tessellation > tessCaps.tubeTessellation) {
                    recordClamp('CreateTube', eff.tessellation, tessCaps.tubeTessellation);
                    ensurePatched().tessellation = tessCaps.tubeTessellation;
                  }
                }
              }

              return orig.call(target, name, patched || options, sc);
            }
            return orig.call(target, name, options, sc);
          };
        }
        return typeof orig === 'function' ? orig.bind(target) : orig;
      },
    });

    const SafeMesh = new Proxy(Mesh, {
      get(target, prop, receiver) {
        const orig = Reflect.get(target, prop, receiver);
        if (
          (prop === 'MergeMeshes' || prop === 'MergeMeshesAsync') &&
          typeof orig === 'function'
        ) {
          return (...mergeArgs: any[]) => {
            const meshesArg = mergeArgs[0];
            if (Array.isArray(meshesArg)) {
              const validMeshes = meshesArg.filter(
                (m): m is Mesh =>
                  !!m &&
                  m instanceof Mesh &&
                  !m.isDisposed() &&
                  m.getTotalVertices() > 0 &&
                  m.isVerticesDataPresent(VertexBuffer.PositionKind)
              );
              if (validMeshes.length > 1) {
                for (const m of validMeshes) {
                  m.computeWorldMatrix(true);
                }
                normalizeMeshesForMerge(validMeshes);
              }
            }
            return Reflect.apply(orig, target, mergeArgs);
          };
        }
        return typeof orig === 'function' ? orig.bind(target) : orig;
      },
    });

    const wrapVertexDataForSafeMerge = <T>(vd: T): T => {
      if (vd instanceof VertexData && !(vd as any).__safeMergeWrapped) {
        const origMerge = vd.merge.bind(vd);
        Object.defineProperty(vd, '__safeMergeWrapped', { value: true });
        vd.merge = function (
          others: VertexData | VertexData[],
          use32BitsIndices?: boolean,
          forceCloneIndices?: boolean,
          mergeMaterialIds?: boolean,
          enableCompletion?: boolean
        ) {
          return origMerge(
            others,
            use32BitsIndices,
            forceCloneIndices,
            mergeMaterialIds,
            enableCompletion ?? true
          );
        };
      }
      return vd;
    };

    const SafeVertexData = new Proxy(VertexData, {
      construct(target, args, newTarget) {
        const instance = Reflect.construct(
          target,
          args,
          newTarget === SafeVertexData ? target : newTarget
        );
        return wrapVertexDataForSafeMerge(instance);
      },
      get(target, prop, receiver) {
        const orig = Reflect.get(target, prop, receiver);
        if (typeof prop === 'string' && typeof orig === 'function') {
          return (...fnArgs: any[]) => {
            const res = Reflect.apply(orig, target, fnArgs);
            return wrapVertexDataForSafeMerge(res);
          };
        }
        return typeof orig === 'function' ? orig.bind(target) : orig;
      },
    });

    const BABYLON_NS = {
      ...BABYLON_CORE,
      Mesh: SafeMesh,
      MeshBuilder: SafeMeshBuilder,
      VertexData: SafeVertexData,
      PBRMaterial: SafePBRMaterial,
      DynamicTexture: SafeDynamicTexture,
      GlowLayer: SafeGlowLayer,
    };

    const formatScriptError = (err: any, source: string): Error => {
      const msg = err?.message || String(err);
      const isTruncatedSyntax =
        err instanceof SyntaxError && /unexpected end of input/i.test(msg);
      const stack = String(err?.stack || '');
      const lines = source.split('\n');
      let lineNum: number | null = null;
      const match =
        stack.match(/<anonymous>:(\d+):(\d+)/) ||
        stack.match(/Function:(\d+):(\d+)/) ||
        stack.match(/eval:(\d+):(\d+)/);
      if (match) {
        const candidate = Math.max(1, parseInt(match[1], 10) - 2);
        if (candidate <= lines.length) {
          lineNum = candidate;
        }
      }
      let snippet = '';
      if (lineNum !== null) {
        const start = Math.max(1, lineNum - 3);
        const end = Math.min(lines.length, lineNum + 3);
        const excerpt: string[] = [];
        for (let l = start; l <= end; l++) {
          const marker = l === lineNum ? '>>>' : '   ';
          excerpt.push(`${marker} ${String(l).padStart(3, ' ')} | ${lines[l - 1]}`);
        }
        snippet = `\nNear line ${lineNum}:\n${excerpt.join('\n')}`;
      }
      const truncHint = isTruncatedSyntax
        ? ' (Script appears truncated at max_tokens — split complex models into 2 smaller scripts.)'
        : '';
      return new Error(`Babylon script failed (scene rolled back cleanly): ${msg}${truncHint}${snippet}`);
    };

    const scopeEntries: Array<[string, any]> = [
      ['scene', context.scene],
      ['service', context.service],
      ['BABYLON', BABYLON_NS],
      ['MeshBuilder', SafeMeshBuilder],
      ['Mesh', SafeMesh],
      ['TransformNode', TransformNode],
      ['Vector2', Vector2],
      ['Vector3', Vector3],
      ['Color3', Color3],
      ['Color4', Color4],
      ['Quaternion', Quaternion],
      ['Matrix', Matrix],
      ['Curve3', Curve3],
      ['Path3D', Path3D],
      ['Axis', Axis],
      ['Space', Space],
      ['Angle', Angle],
      ['Tools', Tools],
      ['PolygonMeshBuilder', PolygonMeshBuilder],
      ['GlowLayer', SafeGlowLayer],
      ['PBRMaterial', SafePBRMaterial],
      ['StandardMaterial', StandardMaterial],
      ['MultiMaterial', MultiMaterial],
      ['Texture', Texture],
      ['DynamicTexture', SafeDynamicTexture],
      ['VertexData', SafeVertexData],
      ['VertexBuffer', VertexBuffer],
      ['CSG', CSG],
      ['CSG2', CSG2],
      ['earcut', earcut],
      ['registerMesh', registerMesh],
      // PBR material & surface helpers
      ['createMaterial', pbrHelpers.createMaterial],
      ['createPBRMaterial', pbrHelpers.createPBRMaterial],
      ['resolveMaterial', (ref: unknown, fallback?: ParametricMaterialFallbackOptions) =>
        resolveParametricMaterial(context.service, ref, fallback)],
      ['createPBRFromCanvas', pbrHelpers.createPBRFromCanvas],
      ['createFacadeMaterial', pbrHelpers.createFacadeMaterial],
      ['createWaterMaterial', pbrHelpers.createWaterMaterial],
      ['generatePBRTexture', pbrHelpers.generatePBRTexture],
      ['paintVertexGradient', pbrHelpers.paintVertexGradient],
      ['paintVertexRegions', pbrHelpers.paintVertexRegions],
      ['applyWorldUV', pbrHelpers.applyWorldUV],
      // Geometry, architecture, organic, nature & array helpers
      ['createBeveledBox', geomHelpers.createBeveledBox],
      ['createRoundedBox', geomHelpers.createBeveledBox],
      ['bevelMesh', geomHelpers.bevelMesh],
      ['extrudeShape2D', geomHelpers.extrudeShape2D],
      ['roundedRect', geomHelpers.roundedRect],
      ['circle', geomHelpers.circle],
      ['slot', geomHelpers.slot],
      ['filletPolygon', geomHelpers.filletPolygon],
      ['createWallWithOpenings', geomHelpers.createWallWithOpenings],
      ['createSweptProfile', geomHelpers.createSweptProfile],
      ['createArch', geomHelpers.createArch],
      ['createStairs', geomHelpers.createStairs],
      ['createColumn', geomHelpers.createColumn],
      ['createRoof', geomHelpers.createRoof],
      ['createMolding', geomHelpers.createMolding],
      ['facetExtrude', geomHelpers.facetExtrude],
      ['facetInset', geomHelpers.facetInset],
      ['facetArc', geomHelpers.facetArc],
      ['facetCutThrough', geomHelpers.facetCutThrough],
      ['subdivideMesh', geomHelpers.subdivideMesh],
      ['bakeTextures', geomHelpers.bakeTextures],
      ['separateMesh', geomHelpers.separateMesh],
      ['getMesh', geomHelpers.getMesh],
      ['getBounds', geomHelpers.getBounds],
      ['createLathe', geomHelpers.createLathe],
      ['createTube', geomHelpers.createTube],
      ['createLoft', geomHelpers.createLoft],
      ['createSDFMesh', geomHelpers.createSDFMesh],
      ['getHumanoidLandmarks', geomHelpers.getHumanoidLandmarks],
      ['applyStandProud', geomHelpers.applyStandProud],
      ['subdSmooth', geomHelpers.subdSmooth],
      ['solidifyMesh', geomHelpers.solidifyMesh],
      ['createTextMesh', geomHelpers.createTextMesh],
      ['placeDecal', geomHelpers.placeDecal],
      ['createHeightmap', geomHelpers.createHeightmap],
      ['retopologizeMesh', geomHelpers.retopologizeMesh],
      ['uvUnwrap', geomHelpers.uvUnwrap],
      ['rigMesh', geomHelpers.rigMesh],
      ['deformMesh', geomHelpers.deformMesh],
      ['createTree', geomHelpers.createTree],
      ['createFoliageCluster', geomHelpers.createFoliageCluster],
      ['createTerrainPatch', geomHelpers.createTerrainPatch],
      ['mergeMeshes', geomHelpers.mergeMeshes],
      ['mirrorMesh', geomHelpers.mirrorMesh],
      ['arrayAlongPath', geomHelpers.arrayAlongPath],
      ['radialArray', geomHelpers.radialArray],
      ['gridArray', geomHelpers.gridArray],
      ['scatterOnMesh', geomHelpers.scatterOnMesh],
      ['groundMesh', geomHelpers.groundMesh],
      ['placeOnTop', geomHelpers.placeOnTop],
      ['placeRelative', geomHelpers.placeRelative],
      ['placeOnSurface', geomHelpers.placeOnSurface],
      ['autoUV', geomHelpers.autoUV],
      ['getPolyCount', geomHelpers.getPolyCount],
      [
        'getRemainingPolyBudget',
        () => {
          if (budgetScope === 'new_meshes') {
            let newTris = 0;
            for (const m of context.service.scene.meshes) {
              if (
                !meshesBefore.has(m) &&
                m instanceof Mesh &&
                !m.isDisposed() &&
                !context.service.isEditorHelper(m) &&
                !isGaussianSplatMesh(m)
              ) {
                newTris += context.service.getMeshTriangleCount(m);
              }
            }
            return maxPolygonsBudget - newTris;
          }
          return maxPolygonsBudget - geomHelpers.getPolyCount();
        },
      ],
      ['MAX_POLYGONS', maxPolygonsBudget],
      ['POLYGON_BUDGET_MODE', budgetPolicy.mode],
      ['booleanOp', booleanOp],
    ];

    let returnVal: any;
    try {
      const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
      const fn = new AsyncFunction(...scopeEntries.map(([k]) => k), code);
      returnVal = await fn(...scopeEntries.map(([, v]) => v));
    } catch (err: any) {
      for (const m of [...context.service.scene.meshes]) {
        if (!meshesBefore.has(m) && !m.isDisposed() && !context.service.isEditorHelper(m)) {
          m.dispose(false, false);
        }
      }
      for (const tn of [...context.service.scene.transformNodes]) {
        if (!transformNodesBefore.has(tn) && !tn.isDisposed()) {
          tn.dispose();
        }
      }
      for (const mat of [...context.service.scene.materials]) {
        if (!materialsBefore.has(mat)) {
          mat.dispose(false, false);
        }
      }
      for (const layer of [...(context.service.scene.effectLayers || [])]) {
        if (!effectLayersBefore.has(layer)) {
          layer.dispose();
        }
      }
      context.service.importedMeshes = context.service.importedMeshes.filter((m) => !m.isDisposed());
      throw formatScriptError(err, code);
    }

    // Automatically register any new enabled, non-disposed meshes added to the scene during script execution
    const scriptRunId = `run_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const newlyAdded: string[] = [];
    const newActiveMeshes: Mesh[] = [];
    const seenNewMeshIds = new Set<number>();
    const emptyNewMeshes: string[] = [];
    const nonPbrNewMeshes: string[] = [];
    for (const m of context.service.scene.meshes) {
      if (
        !meshesBefore.has(m) &&
        m instanceof Mesh &&
        !m.isDisposed() &&
        m.isEnabled() &&
        !context.service.isEditorHelper(m)
      ) {
        const isSplat = isGaussianSplatMesh(m);
        if (m.getTotalVertices() > 0 || isSplat) {
          context.registerCreatedMesh(m);
          m.metadata = {
            ...(m.metadata && typeof m.metadata === 'object' ? m.metadata : {}),
            aiScriptRunId: scriptRunId,
          };
          newlyAdded.push(m.name);
          if (!seenNewMeshIds.has(m.uniqueId)) {
            seenNewMeshIds.add(m.uniqueId);
            newActiveMeshes.push(m);
          }
          if (!isSplat && context.service.getMeshTriangleCount(m) === 0) {
            emptyNewMeshes.push(m.name);
          }
          if (!isSplat && m.material instanceof StandardMaterial) {
            nonPbrNewMeshes.push(m.name);
          }
        } else {
          emptyNewMeshes.push(m.name);
        }
      }
    }

    // Remove any disposed meshes from importedMeshes
    context.service.importedMeshes = context.service.importedMeshes.filter((m) => !m.isDisposed());

    // Compute scene (or per-asset new_meshes) polygon telemetry, combined world bounds, per-part bounds, and sanity warnings
    const activeSceneMeshes = context.service.importedMeshes.filter(
      (m) => !m.isDisposed() && m.isEnabled() && !context.service.isEditorHelper(m)
    );
    const budgetMeshes = budgetScope === 'new_meshes' ? newActiveMeshes : activeSceneMeshes;
    const meshPolyStats = budgetMeshes
      .map((m) => ({
        name: m.name,
        triangles: context.service.getMeshTriangleCount(m),
      }))
      .sort((a, b) => b.triangles - a.triangles);
    const totalTriangles = meshPolyStats.reduce((sum, item) => sum + item.triangles, 0);
    const maxPolygons = maxPolygonsBudget;
    const budgetRatio = Number((totalTriangles / Math.max(1, maxPolygons)).toFixed(2));
    const budgetStatus = totalTriangles > maxPolygons ? 'exceeds_maximum' : 'within_budget';

    if (clampStats.size > 0) {
      const clampParts = Array.from(clampStats.entries()).map(
        ([k, v]) => `${k} ×${v.count} (${v.maxRequested} -> ${v.cap})`
      );
      pushWarning(
        `Polygon budget tessellation clamp (${budgetPolicy.mode}, ${maxPolygons.toLocaleString()} tris): ${clampParts.join(', ')}.`
      );
    }

    const meshBoundsMap = new Map<
      number,
      { minX: number; minY: number; minZ: number; maxX: number; maxY: number; maxZ: number }
    >();
    let minX = Infinity, minY = Infinity, minZ = Infinity;
    let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    for (const m of activeSceneMeshes) {
      m.computeWorldMatrix(true);
      m.refreshBoundingInfo({});
      const bb = m.getBoundingInfo()?.boundingBox;
      if (bb && Number.isFinite(bb.minimumWorld.x) && Number.isFinite(bb.maximumWorld.x)) {
        meshBoundsMap.set(m.uniqueId, {
          minX: bb.minimumWorld.x,
          minY: bb.minimumWorld.y,
          minZ: bb.minimumWorld.z,
          maxX: bb.maximumWorld.x,
          maxY: bb.maximumWorld.y,
          maxZ: bb.maximumWorld.z,
        });
        if (bb.minimumWorld.x < minX) minX = bb.minimumWorld.x;
        if (bb.minimumWorld.y < minY) minY = bb.minimumWorld.y;
        if (bb.minimumWorld.z < minZ) minZ = bb.minimumWorld.z;
        if (bb.maximumWorld.x > maxX) maxX = bb.maximumWorld.x;
        if (bb.maximumWorld.y > maxY) maxY = bb.maximumWorld.y;
        if (bb.maximumWorld.z > maxZ) maxZ = bb.maximumWorld.z;
      }
    }

    const round2 = (n: number) => Number(n.toFixed(2));
    const round3 = (n: number) => Number(n.toFixed(3));
    const sceneBounds = Number.isFinite(minX)
      ? {
          min: { x: round3(minX), y: round3(minY), z: round3(minZ) },
          max: { x: round3(maxX), y: round3(maxY), z: round3(maxZ) },
          size: { x: round3(maxX - minX), y: round3(maxY - minY), z: round3(maxZ - minZ) },
        }
      : undefined;

    // Compact per-part world bounds for newly created meshes so the agent can verify alignment directly
    const parts = newActiveMeshes
      .slice(0, 40)
      .map((m) => {
        const b = meshBoundsMap.get(m.uniqueId);
        const tris = context.service.getMeshTriangleCount(m);
        return b
          ? {
              name: m.name,
              min: [round2(b.minX), round2(b.minY), round2(b.minZ)],
              max: [round2(b.maxX), round2(b.maxY), round2(b.maxZ)],
              tris,
            }
          : { name: m.name, tris };
      });

    // Detached-part heuristic: flag floating new meshes that neither rest near Y=0 nor touch any other mesh within 2cm
    if (newActiveMeshes.length >= 2) {
      const eps = 0.02;
      const detachedParts: string[] = [];
      for (const m of newActiveMeshes) {
        if (isGaussianSplatMesh(m)) continue;
        const a = meshBoundsMap.get(m.uniqueId);
        if (!a || a.minY <= 0.05) continue;
        let touchesAny = false;
        for (const other of activeSceneMeshes) {
          if (other.uniqueId === m.uniqueId) continue;
          const b = meshBoundsMap.get(other.uniqueId);
          if (!b) continue;
          if (
            a.minX - eps <= b.maxX &&
            a.maxX + eps >= b.minX &&
            a.minY - eps <= b.maxY &&
            a.maxY + eps >= b.minY &&
            a.minZ - eps <= b.maxZ &&
            a.maxZ + eps >= b.minZ
          ) {
            touchesAny = true;
            break;
          }
        }
        if (!touchesAny) {
          detachedParts.push(m.name);
        }
      }
      if (detachedParts.length > 0) {
        pushWarning(
          `Potentially detached/floating part(s) (not touching ground or any adjacent mesh within 2cm): ${detachedParts.slice(0, 6).join(', ')}. Check alignment or use placeRelative(..., { gap: -0.02 }).`
        );
      }
    }

    if (emptyNewMeshes.length > 0) {
      pushWarning(
        `Degenerate 0-triangle mesh(es) detected: ${emptyNewMeshes.slice(0, 5).join(', ')}.`
      );
    }
    if (nonPbrNewMeshes.length > 0) {
      pushWarning(
        `StandardMaterial used on ${nonPbrNewMeshes.slice(0, 5).join(', ')}; prefer createPBRMaterial(...) for 100% PBR output.`
      );
    }
    if (budgetStatus === 'exceeds_maximum') {
      const topSummary = meshPolyStats
        .slice(0, 3)
        .map((m) => `"${m.name}" (${m.triangles.toLocaleString()} tris)`)
        .join(', ');
      pushWarning(
        `Polygon budget exceeded (${totalTriangles.toLocaleString()} > ${maxPolygons.toLocaleString()} tris, ${budgetRatio}x budget${topSummary ? `; heaviest: ${topSummary}` : ''}). Reduce tessellation on the heaviest mesh(es) or call retopologizeMesh(...) to stay within MAX_POLYGONS.`
      );
    }
    if (sceneBounds) {
      if (sceneBounds.min.y < -0.15) {
        pushWarning(
          `Scene extends below Y=0 (min.y = ${sceneBounds.min.y}); call groundMesh(mesh, 0) if the model should stand on the ground.`
        );
      } else if (!hadUserMeshesBefore && sceneBounds.min.y > 0.25) {
        pushWarning(
          `All created meshes float above Y=0 (min.y = ${sceneBounds.min.y}); call groundMesh(mesh, 0) if the model should rest on the ground.`
        );
      }
      const maxExtent = Math.max(sceneBounds.size.x, sceneBounds.size.y, sceneBounds.size.z);
      if (maxExtent > 0 && maxExtent < 0.02) {
        pushWarning(
          `Scene size is very small (${maxExtent}m); check whether dimensions were accidentally written in meters vs millimeters.`
        );
      } else if (maxExtent > 200) {
        pushWarning(
          `Scene size is very large (${maxExtent}m); check whether dimensions were accidentally written in millimeters instead of meters.`
        );
      }
    }

    const sanitizeReturnValue = (val: any, seen = new WeakSet<object>(), depth = 0): any => {
      if (val === undefined || val === null) return val;
      const t = typeof val;
      if (t === 'string' || t === 'number' || t === 'boolean') return val;
      if (t === 'bigint') return val.toString();
      if (t === 'function' || t === 'symbol') return undefined;
      if (depth > 4) return '[Object]';
      if (typeof val === 'object') {
        if (seen.has(val)) return '[Circular]';
        // Summarize Babylon.js Scene/Node/Mesh/Material instances cleanly instead of traversing internal graphs
        if (typeof (val as any).getClassName === 'function') {
          const cls = String((val as any).getClassName());
          const objName = typeof (val as any).name === 'string' ? (val as any).name : undefined;
          return objName ? `${cls}(${objName})` : cls;
        }
        seen.add(val);
        if (Array.isArray(val)) {
          return val.slice(0, 50).map((item) => sanitizeReturnValue(item, seen, depth + 1));
        }
        const out: Record<string, any> = {};
        for (const [k, v] of Object.entries(val).slice(0, 50)) {
          if (k.startsWith('_')) continue;
          const sanitized = sanitizeReturnValue(v, seen, depth + 1);
          if (sanitized !== undefined) out[k] = sanitized;
        }
        return out;
      }
      return String(val);
    };

    const safeResult = returnVal !== undefined ? sanitizeReturnValue(returnVal) : undefined;

    return JSON.stringify({
      status: 'ok',
      scriptRunId,
      createdMeshes: Array.from(
        new Set([
          ...explicitlyRegistered.filter((m) => !m.isDisposed() && m.isEnabled()).map((m) => m.name),
          ...newlyAdded,
        ])
      ),
      ...(parts.length > 0 ? { parts } : {}),
      totalTriangles,
      maxPolygons,
      polygonBudgetMode: budgetPolicy.mode,
      budgetRatio,
      budgetStatus,
      heaviestMeshes: meshPolyStats.slice(0, 5).map((m) => ({
        ...m,
        sharePercent: totalTriangles > 0 ? Number(((m.triangles / totalTriangles) * 100).toFixed(1)) : 0,
      })),
      ...(sceneBounds ? { sceneBounds } : {}),
      ...(runtimeWarnings.length > 0 ? { warnings: runtimeWarnings } : {}),
      result: safeResult,
    });
  }
}
