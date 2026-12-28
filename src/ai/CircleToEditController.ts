import { Mesh, Scene, Vector3 } from '@babylonjs/core';
import type { MeshEditorService } from '../MeshEditorService';
import type { MeshEditorAppHost } from '../services/MeshEditorAppHost';

export type CircleToEditDrawTool = 'freehand' | 'arrow' | 'rect';

export interface CircleToEditPoint2D {
  x: number;
  y: number;
}

export interface CircleToEditStroke {
  id: number;
  tool: CircleToEditDrawTool;
  color: string;
  lineWidth: number;
  points: CircleToEditPoint2D[];
  /** Numbered badge anchor in canvas CSS coordinates */
  badgePoint: CircleToEditPoint2D;
}

export interface CircleToEditMeshHit {
  meshName: string;
  hitCount: number;
  materialName: string;
  faceIds: number[];
  meshBoundsMin: [number, number, number];
  meshBoundsMax: [number, number, number];
}

export interface CircleToEditRegionSummary {
  index: number;
  tool: CircleToEditDrawTool;
  color: string;
  screenBounds: { minX: number; minY: number; maxX: number; maxY: number };
  hitCount: number;
  hitMeshes: CircleToEditMeshHit[];
  worldCentroid: [number, number, number] | null;
  worldBoundsMin: [number, number, number] | null;
  worldBoundsMax: [number, number, number] | null;
  dominantNormal: [number, number, number] | null;
  dominantDirectionLabel: string | null;
}

export interface CircleToEditCaptureResult {
  annotatedImageDataUrl: string | null;
  regions: CircleToEditRegionSummary[];
  prompt: string;
  primaryHitMeshNames: string[];
}

export const CIRCLE_TO_EDIT_COLORS: readonly { hex: string; name: string }[] = [
  { hex: '#ff3b30', name: 'Red' },
  { hex: '#f59e0b', name: 'Amber' },
  { hex: '#06b6d4', name: 'Cyan' },
  { hex: '#22c55e', name: 'Lime' },
];

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

function getColorLabel(hex: string): string {
  const found = CIRCLE_TO_EDIT_COLORS.find((c) => c.hex.toLowerCase() === hex.toLowerCase());
  return found ? found.name : hex;
}

/**
 * Classifies a unit normal vector into a human- and LLM-readable cardinal surface label.
 */
export function describeSurfaceNormalDirection(normal: Vector3): string {
  const len = normal.length();
  if (!Number.isFinite(len) || len < 1e-5) return 'surface';
  const nx = normal.x / len;
  const ny = normal.y / len;
  const nz = normal.z / len;
  const ax = Math.abs(nx);
  const ay = Math.abs(ny);
  const az = Math.abs(nz);
  if (ay >= ax && ay >= az) {
    return ny >= 0 ? 'top (+Y)' : 'bottom (-Y)';
  }
  if (ax >= ay && ax >= az) {
    return nx >= 0 ? 'right (+X)' : 'left (-X)';
  }
  return nz >= 0 ? 'front (+Z)' : 'back (-Z)';
}

/**
 * Computes 2D sample coordinates in canvas CSS pixel space for raycasting a drawn stroke
 * against the 3D scene. For circles/freehand loops and rectangles, samples both perimeter
 * and interior grid points; for arrows, prioritizes the arrowhead tip and nearby area.
 */
export function samplePointsForStroke(
  stroke: CircleToEditStroke,
  maxSamples: number = 49
): CircleToEditPoint2D[] {
  const pts = stroke.points;
  if (pts.length === 0) return [];
  if (pts.length === 1) return [pts[0]];

  if (stroke.tool === 'arrow') {
    const start = pts[0];
    const tip = pts[pts.length - 1];
    const samples: CircleToEditPoint2D[] = [tip];
    // Cluster around the arrowhead tip for reliable hit detection
    const offsets = [
      [-6, 0],
      [6, 0],
      [0, -6],
      [0, 6],
      [-4, -4],
      [4, 4],
      [-4, 4],
      [4, -4],
    ];
    for (const [dx, dy] of offsets) {
      samples.push({ x: tip.x + dx, y: tip.y + dy });
    }
    // Also sample a few points near the last 25% of the arrow shaft
    for (const t of [0.85, 0.7]) {
      samples.push({
        x: start.x + (tip.x - start.x) * t,
        y: start.y + (tip.y - start.y) * t,
      });
    }
    return samples.slice(0, maxSamples);
  }

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of pts) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }

  const width = Math.max(1, maxX - minX);
  const height = Math.max(1, maxY - minY);
  const samples: CircleToEditPoint2D[] = [];

  if (stroke.tool === 'rect') {
    const gridN = Math.max(3, Math.min(7, Math.floor(Math.sqrt(maxSamples))));
    for (let gy = 0; gy < gridN; gy++) {
      for (let gx = 0; gx < gridN; gx++) {
        const u = (gx + 0.5) / gridN;
        const v = (gy + 0.5) / gridN;
        samples.push({
          x: minX + width * u,
          y: minY + height * v,
        });
      }
    }
    return samples.slice(0, maxSamples);
  }

  // Freehand: combine evenly spaced points along the stroke + interior grid inside the loop bbox
  const pathCount = Math.min(16, pts.length);
  for (let i = 0; i < pathCount; i++) {
    const idx = Math.min(pts.length - 1, Math.floor((i * (pts.length - 1)) / Math.max(1, pathCount - 1)));
    samples.push(pts[idx]);
  }

  // Check if stroke forms an enclosing region (non-trivial 2D bounding box)
  const remaining = Math.max(0, maxSamples - samples.length);
  if (remaining > 0 && width > 8 && height > 8) {
    const gridN = Math.max(2, Math.min(6, Math.floor(Math.sqrt(remaining))));
    const cx = (minX + maxX) * 0.5;
    const cy = (minY + maxY) * 0.5;
    const rx = width * 0.5;
    const ry = height * 0.5;
    for (let gy = 0; gy < gridN; gy++) {
      for (let gx = 0; gx < gridN; gx++) {
        const x = minX + width * ((gx + 0.5) / gridN);
        const y = minY + height * ((gy + 0.5) / gridN);
        // Elliptical interior mask approximates a circled area well
        const dx = (x - cx) / rx;
        const dy = (y - cy) / ry;
        if (dx * dx + dy * dy <= 1.05) {
          samples.push({ x, y });
        }
      }
    }
  }

  return samples.slice(0, maxSamples);
}

/**
 * Raycasts a single 2D viewport annotation stroke into the 3D Babylon scene and extracts
 * structured spatial grounding (hit meshes, 3D world centroid/bounds, surface normal, face IDs).
 */
export function analyzeStrokeAgainstScene(
  stroke: CircleToEditStroke,
  index: number,
  service: MeshEditorService,
  scaleX: number = 1,
  scaleY: number = 1
): CircleToEditRegionSummary {
  const scene: Scene = service.scene;
  const pts = stroke.points;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of pts) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  if (!Number.isFinite(minX)) {
    minX = minY = maxX = maxY = 0;
  }

  const samplePts = samplePointsForStroke(stroke);
  const meshMap = new Map<
    number,
    {
      mesh: Mesh;
      hitCount: number;
      faceIdSet: Set<number>;
    }
  >();

  let hitCount = 0;
  const sumPos = new Vector3(0, 0, 0);
  const sumNormal = new Vector3(0, 0, 0);
  let hasNormal = false;
  let worldMin = new Vector3(Infinity, Infinity, Infinity);
  let worldMax = new Vector3(-Infinity, -Infinity, -Infinity);

  const pickPredicate = (m: any): boolean => {
    if (!m || m.isDisposed?.() || !m.isVisible || !m.isEnabled?.()) return false;
    if (service.isEditorHelper(m) || service.isGizmoMesh(m)) return false;
    return true;
  };

  for (const pt of samplePts) {
    try {
      const pick = scene.pick(pt.x * scaleX, pt.y * scaleY, pickPredicate);
      if (pick?.hit && pick.pickedMesh && pick.pickedPoint) {
        const mesh = pick.pickedMesh as Mesh;
        hitCount++;
        sumPos.addInPlace(pick.pickedPoint);
        worldMin = Vector3.Minimize(worldMin, pick.pickedPoint);
        worldMax = Vector3.Maximize(worldMax, pick.pickedPoint);

        const normal = pick.getNormal(true, true);
        if (normal && Number.isFinite(normal.x) && normal.lengthSquared() > 1e-6) {
          sumNormal.addInPlace(normal);
          hasNormal = true;
        }

        let entry = meshMap.get(mesh.uniqueId);
        if (!entry) {
          entry = { mesh, hitCount: 0, faceIdSet: new Set<number>() };
          meshMap.set(mesh.uniqueId, entry);
        }
        entry.hitCount++;
        if (typeof pick.faceId === 'number' && pick.faceId >= 0 && entry.faceIdSet.size < 24) {
          entry.faceIdSet.add(pick.faceId);
        }
      }
    } catch {
      // Ignore pick failures in headless/disposed edge cases
    }
  }

  const hitMeshes: CircleToEditMeshHit[] = Array.from(meshMap.values())
    .sort((a, b) => b.hitCount - a.hitCount)
    .map(({ mesh, hitCount: hc, faceIdSet }) => {
      mesh.computeWorldMatrix(true);
      const bb = mesh.getBoundingInfo()?.boundingBox;
      const bMin: [number, number, number] = bb
        ? [round3(bb.minimumWorld.x), round3(bb.minimumWorld.y), round3(bb.minimumWorld.z)]
        : [0, 0, 0];
      const bMax: [number, number, number] = bb
        ? [round3(bb.maximumWorld.x), round3(bb.maximumWorld.y), round3(bb.maximumWorld.z)]
        : [0, 0, 0];
      return {
        meshName: mesh.name || `mesh_${mesh.uniqueId}`,
        hitCount: hc,
        materialName: mesh.material?.name || 'none',
        faceIds: Array.from(faceIdSet).slice(0, 12),
        meshBoundsMin: bMin,
        meshBoundsMax: bMax,
      };
    });

  let worldCentroid: [number, number, number] | null = null;
  let worldBoundsMin: [number, number, number] | null = null;
  let worldBoundsMax: [number, number, number] | null = null;
  let dominantNormal: [number, number, number] | null = null;
  let dominantDirectionLabel: string | null = null;

  if (hitCount > 0) {
    const centroid = sumPos.scale(1 / hitCount);
    worldCentroid = [round3(centroid.x), round3(centroid.y), round3(centroid.z)];
    worldBoundsMin = [round3(worldMin.x), round3(worldMin.y), round3(worldMin.z)];
    worldBoundsMax = [round3(worldMax.x), round3(worldMax.y), round3(worldMax.z)];
    if (hasNormal && sumNormal.lengthSquared() > 1e-6) {
      const n = sumNormal.normalize();
      dominantNormal = [round3(n.x), round3(n.y), round3(n.z)];
      dominantDirectionLabel = describeSurfaceNormalDirection(n);
    }
  }

  return {
    index,
    tool: stroke.tool,
    color: stroke.color,
    screenBounds: {
      minX: Math.round(minX),
      minY: Math.round(minY),
      maxX: Math.round(maxX),
      maxY: Math.round(maxY),
    },
    hitCount,
    hitMeshes,
    worldCentroid,
    worldBoundsMin,
    worldBoundsMax,
    dominantNormal,
    dominantDirectionLabel,
  };
}

/**
 * Builds a concise, spatially-grounded prompt for the AI Mesh Agent combining the user's
 * visual redline instruction with exact 3D raycast hits, world coordinates, and surface normals.
 */
export function buildCircleToEditPrompt(
  userInstruction: string,
  regions: CircleToEditRegionSummary[],
  camera?: { position: Vector3; target?: Vector3 } | null
): string {
  const cleanInstruction = userInstruction.trim() || 'Refine and improve the marked region(s) shown in the annotated viewport image.';
  const lines: string[] = [
    cleanInstruction,
    '',
    '[Circle-to-Edit Spatial Grounding — see attached annotated 3D viewport image]',
  ];

  if (camera?.position) {
    const p = camera.position;
    lines.push(
      `- Camera position: (${round3(p.x)}, ${round3(p.y)}, ${round3(p.z)})`
    );
  }

  if (regions.length === 0) {
    lines.push('- No strokes drawn; use the attached viewport snapshot for visual context.');
  } else {
    for (const r of regions) {
      const shapeLabel = r.tool === 'arrow' ? 'Arrow' : r.tool === 'rect' ? 'Box' : 'Circle';
      const colorLabel = getColorLabel(r.color);
      if (r.hitMeshes.length === 0) {
        lines.push(
          `- Marker #${r.index} (${colorLabel} ${shapeLabel}): Drawn in empty viewport space (no direct mesh surface hit). Interpret placement visually from the attached image.`
        );
      } else {
        const meshSummary = r.hitMeshes
          .slice(0, 4)
          .map((m) => `"${m.meshName}" (material: ${m.materialName})`)
          .join(', ');
        const centroidStr = r.worldCentroid
          ? `(${r.worldCentroid[0]}, ${r.worldCentroid[1]}, ${r.worldCentroid[2]})`
          : 'unknown';
        const boundsStr =
          r.worldBoundsMin && r.worldBoundsMax
            ? `[${r.worldBoundsMin.join(', ')}] to [${r.worldBoundsMax.join(', ')}]`
            : '';
        const normalStr = r.dominantDirectionLabel
          ? `, facing ${r.dominantDirectionLabel} normal (${r.dominantNormal?.join(', ')})`
          : '';
        const sampleFaces = r.hitMeshes[0]?.faceIds?.length
          ? `, sample faceIds on "${r.hitMeshes[0].meshName}": [${r.hitMeshes[0].faceIds.slice(0, 8).join(', ')}]`
          : '';
        lines.push(
          `- Marker #${r.index} (${colorLabel} ${shapeLabel}): Hits ${meshSummary} at world pos ${centroidStr}${boundsStr ? ` (region bounds ${boundsStr})` : ''}${normalStr}${sampleFaces}.`
        );
      }
    }
  }

  lines.push(
    'Focus your edits specifically on the marked 3D region(s) and hit mesh(es) while preserving the rest of the scene intact.'
  );
  return lines.join('\n');
}

/**
 * Renders Circle-to-Edit strokes and numbered region badges onto a 2D canvas context.
 */
export function renderCircleToEditStrokes(
  ctx: CanvasRenderingContext2D,
  strokes: CircleToEditStroke[],
  activeStroke: CircleToEditStroke | null,
  scaleX: number = 1,
  scaleY: number = 1
): void {
  const all = activeStroke ? [...strokes, activeStroke] : strokes;
  const avgScale = (scaleX + scaleY) * 0.5;

  for (let idx = 0; idx < all.length; idx++) {
    const stroke = all[idx];
    const pts = stroke.points;
    if (pts.length === 0) continue;

    ctx.save();
    ctx.strokeStyle = stroke.color;
    ctx.fillStyle = stroke.color;
    ctx.lineWidth = Math.max(2, stroke.lineWidth * avgScale);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
    ctx.shadowBlur = 4 * avgScale;

    if (stroke.tool === 'freehand') {
      ctx.beginPath();
      ctx.moveTo(pts[0].x * scaleX, pts[0].y * scaleY);
      for (let i = 1; i < pts.length; i++) {
        ctx.lineTo(pts[i].x * scaleX, pts[i].y * scaleY);
      }
      ctx.stroke();
    } else if (stroke.tool === 'rect' && pts.length >= 2) {
      const p0 = pts[0];
      const p1 = pts[pts.length - 1];
      const x = Math.min(p0.x, p1.x) * scaleX;
      const y = Math.min(p0.y, p1.y) * scaleY;
      const w = Math.abs(p1.x - p0.x) * scaleX;
      const h = Math.abs(p1.y - p0.y) * scaleY;
      ctx.strokeRect(x, y, w, h);
      ctx.save();
      ctx.globalAlpha = 0.14;
      ctx.fillRect(x, y, w, h);
      ctx.restore();
    } else if (stroke.tool === 'arrow' && pts.length >= 2) {
      const p0 = pts[0];
      const p1 = pts[pts.length - 1];
      const x0 = p0.x * scaleX;
      const y0 = p0.y * scaleY;
      const x1 = p1.x * scaleX;
      const y1 = p1.y * scaleY;

      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.lineTo(x1, y1);
      ctx.stroke();

      const angle = Math.atan2(y1 - y0, x1 - x0);
      const headLen = Math.max(14, 16 * avgScale);
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x1 - headLen * Math.cos(angle - Math.PI / 6), y1 - headLen * Math.sin(angle - Math.PI / 6));
      ctx.lineTo(x1 - headLen * Math.cos(angle + Math.PI / 6), y1 - headLen * Math.sin(angle + Math.PI / 6));
      ctx.closePath();
      ctx.fill();
    }

    // Draw numbered badge for committed strokes
    if (stroke !== activeStroke) {
      const badgeRadius = 11 * avgScale;
      const bx = stroke.badgePoint.x * scaleX;
      const by = stroke.badgePoint.y * scaleY;
      ctx.beginPath();
      ctx.arc(bx, by, badgeRadius, 0, Math.PI * 2);
      ctx.fillStyle = stroke.color;
      ctx.fill();
      ctx.lineWidth = Math.max(1.5, 2 * avgScale);
      ctx.strokeStyle = '#ffffff';
      ctx.stroke();

      ctx.shadowBlur = 0;
      ctx.fillStyle = '#ffffff';
      ctx.font = `700 ${Math.round(12 * avgScale)}px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(idx + 1), bx, by + 0.5 * avgScale);
    }

    ctx.restore();
  }
}

/**
 * Interactive Viewport Redline ("Circle-to-Edit") Controller.
 *
 * Lets users sketch circles, boxes, or arrows directly over the live 3D viewport,
 * raycasts those annotations into 3D world space (meshes, coordinates, surface normals,
 * face IDs), composites an annotated PNG snapshot, and sends it to the AI Mesh Agent.
 */
export class CircleToEditController {
  private readonly app: MeshEditorAppHost;
  private isActiveState = false;
  private isBound = false;
  private activeTool: CircleToEditDrawTool = 'freehand';
  private activeColor: string = CIRCLE_TO_EDIT_COLORS[0].hex;
  private lineWidth = 4;
  private strokes: CircleToEditStroke[] = [];
  private currentStroke: CircleToEditStroke | null = null;
  private activePointerId: number | null = null;
  private nextStrokeId = 1;
  private cameraWasDetached = false;

  private boundKeyDown = (e: KeyboardEvent) => this.handleKeyDown(e);
  private boundResize = () => this.syncCanvasSize();

  constructor(app: MeshEditorAppHost) {
    this.app = app;
  }

  public isActive(): boolean {
    return this.isActiveState;
  }

  public getStrokes(): CircleToEditStroke[] {
    return [...this.strokes];
  }

  public setDrawTool(tool: CircleToEditDrawTool): void {
    this.activeTool = tool;
    this.updateHudState();
  }

  public setColor(hex: string): void {
    this.activeColor = hex;
    this.updateHudState();
  }

  public toggle(): void {
    if (this.isActiveState) {
      this.deactivate();
    } else {
      this.activate();
    }
  }

  public activate(): void {
    if (this.isActiveState) return;
    this.ensureBound();

    const overlay = this.getOverlayCanvas();
    const hud = this.getHudElement();
    if (!overlay || !hud) {
      this.app.showToast('Circle-to-Edit overlay is unavailable in this container.', 'warning');
      return;
    }

    // Pause other exclusive 3D tools so pointer clicks belong strictly to redline drawing
    this.app.deactivateOtherExclusiveTools?.();

    this.isActiveState = true;
    this.strokes = [];
    this.currentStroke = null;
    this.activePointerId = null;

    overlay.style.display = 'block';
    hud.style.display = 'flex';
    this.syncCanvasSize();
    this.redraw();

    // Detach Babylon camera input while drawing annotations so drags draw rather than orbit
    try {
      const cam = this.app.service.camera;
      if (cam && typeof cam.detachControl === 'function') {
        cam.detachControl();
        this.cameraWasDetached = true;
      }
    } catch {
      this.cameraWasDetached = false;
    }

    if (typeof window !== 'undefined') {
      window.addEventListener('keydown', this.boundKeyDown);
      window.addEventListener('resize', this.boundResize);
    }

    const triggerBtn = this.app.getElement('btnAICircleToEdit');
    triggerBtn?.classList.add('active');

    this.updateHudState();
    this.app.refreshIcons?.(hud);
    this.app.setStatus('Circle-to-Edit active — draw on the 3D viewport to mark regions for the AI Agent.');
  }

  public deactivate(): void {
    if (!this.isActiveState) return;
    this.isActiveState = false;
    this.currentStroke = null;
    this.activePointerId = null;

    const overlay = this.getOverlayCanvas();
    const hud = this.getHudElement();
    if (overlay) {
      overlay.style.display = 'none';
      const ctx = overlay.getContext('2d');
      ctx?.clearRect(0, 0, overlay.width, overlay.height);
    }
    if (hud) {
      hud.style.display = 'none';
    }

    if (this.cameraWasDetached) {
      try {
        this.app.service.camera?.attachControl(this.app.canvas, true);
      } catch {
        // Ignore if disposed
      }
      this.cameraWasDetached = false;
    }

    if (typeof window !== 'undefined') {
      window.removeEventListener('keydown', this.boundKeyDown);
      window.removeEventListener('resize', this.boundResize);
    }

    const triggerBtn = this.app.getElement('btnAICircleToEdit');
    triggerBtn?.classList.remove('active');
    this.app.setStatus('Ready');
  }

  public undoLastStroke(): void {
    if (this.strokes.length === 0) return;
    this.strokes.pop();
    this.redraw();
    this.updateHudState();
  }

  public clearStrokes(): void {
    this.strokes = [];
    this.currentStroke = null;
    this.redraw();
    this.updateHudState();
  }

  /**
   * Builds the annotated composite image, raycasted 3D region summaries, and structured prompt.
   */
  public captureAnnotatedPayload(userInstruction: string): CircleToEditCaptureResult {
    const overlay = this.getOverlayCanvas();
    const renderCanvas = this.app.canvas;

    const cssWidth = Math.max(1, overlay?.clientWidth || renderCanvas?.clientWidth || 800);
    const cssHeight = Math.max(1, overlay?.clientHeight || renderCanvas?.clientHeight || 600);

    // Babylon scene.pick expects coordinates in client CSS pixels relative to canvas
    const regions: CircleToEditRegionSummary[] = this.strokes.map((stroke, idx) =>
      analyzeStrokeAgainstScene(stroke, idx + 1, this.app.service, 1, 1)
    );

    const primaryMeshCounts = new Map<string, number>();
    for (const region of regions) {
      for (const hit of region.hitMeshes) {
        primaryMeshCounts.set(hit.meshName, (primaryMeshCounts.get(hit.meshName) || 0) + hit.hitCount);
      }
    }
    const primaryHitMeshNames = Array.from(primaryMeshCounts.entries())
      .sort((a, b) => b[1] - a[1])
      .map(([name]) => name);

    const prompt = buildCircleToEditPrompt(userInstruction, regions, this.app.service.camera);
    const annotatedImageDataUrl = this.compositeAnnotatedSnapshot(cssWidth, cssHeight);

    return {
      annotatedImageDataUrl,
      regions,
      prompt,
      primaryHitMeshNames,
    };
  }

  /**
   * Submits the annotated snapshot + spatial prompt to the AI Mesh Agent.
   */
  public async submitToAIAgent(autoRun: boolean): Promise<CircleToEditCaptureResult> {
    const input = this.app.getElement<HTMLInputElement>('circleToEditPromptInput');
    const instruction = input?.value?.trim() || '';
    const payload = this.captureAnnotatedPayload(instruction);

    // Select the primary hit mesh so AI Agent's selected-mesh context matches the circled target
    if (payload.primaryHitMeshNames.length > 0) {
      const targetMesh = this.app.service.scene.getMeshByName(payload.primaryHitMeshNames[0]);
      if (targetMesh && !targetMesh.isDisposed()) {
        this.app.service.selectNodes([targetMesh], false);
      }
    }

    if (input) {
      input.value = '';
    }
    this.deactivate();

    // Ensure AI Mesh Agent dialog is visible and receive the annotated snapshot + spatial prompt
    this.app.toggleDialog('dialog-ai-agent', true);
    const aiAgentUI = (this.app as any).aiAgentUI;
    if (aiAgentUI && typeof aiAgentUI.applyCircleToEditSubmission === 'function') {
      await aiAgentUI.applyCircleToEditSubmission(payload, autoRun);
    } else if (payload.annotatedImageDataUrl) {
      const promptEl = this.app.getElement<HTMLTextAreaElement>('aiPromptInput');
      if (autoRun) {
        if (promptEl) promptEl.value = '';
        await (this.app as any).runAIAgentPrompt?.(payload.prompt);
      } else {
        if (promptEl) promptEl.value = payload.prompt;
      }
    }

    return payload;
  }

  public dispose(): void {
    this.deactivate();
  }

  private compositeAnnotatedSnapshot(cssWidth: number, cssHeight: number): string | null {
    try {
      this.app.service.scene.render();
    } catch {
      // Ignore render errors in headless tests
    }

    const renderCanvas = this.app.canvas;
    if (typeof document === 'undefined' || !renderCanvas) {
      return this.app.service.aiAgent.captureViewportDataUrl();
    }

    try {
      const outW = Math.max(1, renderCanvas.width || cssWidth);
      const outH = Math.max(1, renderCanvas.height || cssHeight);
      const offscreen = document.createElement('canvas');
      offscreen.width = outW;
      offscreen.height = outH;
      const ctx = offscreen.getContext('2d');
      if (!ctx) {
        return this.app.service.aiAgent.captureViewportDataUrl();
      }

      ctx.drawImage(renderCanvas, 0, 0, outW, outH);
      const scaleX = outW / Math.max(1, cssWidth);
      const scaleY = outH / Math.max(1, cssHeight);
      renderCircleToEditStrokes(ctx, this.strokes, null, scaleX, scaleY);

      const dataUrl = offscreen.toDataURL('image/png');
      if (dataUrl && dataUrl.startsWith('data:image/')) {
        return dataUrl;
      }
    } catch (err) {
      console.warn('[CircleToEditController] Failed to composite annotated viewport snapshot:', err);
    }

    return this.app.service.aiAgent.captureViewportDataUrl();
  }

  private getOverlayCanvas(): HTMLCanvasElement | null {
    return this.app.getElement<HTMLCanvasElement>('circleToEditOverlayCanvas');
  }

  private getHudElement(): HTMLElement | null {
    return this.app.getElement<HTMLElement>('circleToEditHud');
  }

  private ensureBound(): void {
    if (this.isBound) return;
    const overlay = this.getOverlayCanvas();
    const hud = this.getHudElement();
    if (!overlay || !hud) return;
    this.isBound = true;

    overlay.addEventListener('pointerdown', (e) => this.handlePointerDown(e));
    overlay.addEventListener('pointermove', (e) => this.handlePointerMove(e));
    overlay.addEventListener('pointerup', (e) => this.handlePointerUp(e));
    overlay.addEventListener('pointercancel', (e) => this.handlePointerUp(e));

    hud.querySelectorAll<HTMLButtonElement>('[data-c2e-tool]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const tool = btn.dataset.c2eTool as CircleToEditDrawTool | undefined;
        if (tool) this.setDrawTool(tool);
      });
    });

    hud.querySelectorAll<HTMLButtonElement>('[data-c2e-color]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const color = btn.dataset.c2eColor;
        if (color) this.setColor(color);
      });
    });

    this.app.getElement('btnC2EUndo')?.addEventListener('click', () => this.undoLastStroke());
    this.app.getElement('btnC2EClear')?.addEventListener('click', () => this.clearStrokes());
    this.app.getElement('btnC2EAttach')?.addEventListener('click', () => {
      void this.submitToAIAgent(false);
    });
    this.app.getElement('btnC2ESend')?.addEventListener('click', () => {
      void this.submitToAIAgent(true);
    });
    this.app.getElement('btnC2ECancel')?.addEventListener('click', () => this.deactivate());

    const promptInput = this.app.getElement<HTMLInputElement>('circleToEditPromptInput');
    promptInput?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        void this.submitToAIAgent(true);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        this.deactivate();
      }
    });
  }

  private handleKeyDown(e: KeyboardEvent): void {
    if (!this.isActiveState) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      this.deactivate();
    } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
      const activeTag = (document.activeElement as HTMLElement | null)?.tagName;
      if (activeTag !== 'INPUT' && activeTag !== 'TEXTAREA') {
        e.preventDefault();
        this.undoLastStroke();
      }
    }
  }

  private getCanvasPoint(e: PointerEvent): CircleToEditPoint2D {
    const overlay = this.getOverlayCanvas();
    if (!overlay) return { x: e.clientX, y: e.clientY };
    const rect = overlay.getBoundingClientRect();
    return {
      x: e.clientX - rect.left,
      y: e.clientY - rect.top,
    };
  }

  private handlePointerDown(e: PointerEvent): void {
    if (!this.isActiveState || e.button !== 0) return;
    const overlay = this.getOverlayCanvas();
    if (!overlay) return;
    e.preventDefault();

    this.activePointerId = e.pointerId;
    try {
      overlay.setPointerCapture(e.pointerId);
    } catch {
      // Optional in jsdom
    }

    const pt = this.getCanvasPoint(e);
    this.currentStroke = {
      id: this.nextStrokeId++,
      tool: this.activeTool,
      color: this.activeColor,
      lineWidth: this.lineWidth,
      points: [pt],
      badgePoint: pt,
    };
    this.redraw();
  }

  private handlePointerMove(e: PointerEvent): void {
    if (!this.isActiveState || !this.currentStroke || this.activePointerId !== e.pointerId) return;
    e.preventDefault();
    const pt = this.getCanvasPoint(e);
    if (this.currentStroke.tool === 'freehand') {
      const last = this.currentStroke.points[this.currentStroke.points.length - 1];
      const dx = pt.x - last.x;
      const dy = pt.y - last.y;
      if (dx * dx + dy * dy >= 9) {
        this.currentStroke.points.push(pt);
      }
    } else {
      if (this.currentStroke.points.length === 1) {
        this.currentStroke.points.push(pt);
      } else {
        this.currentStroke.points[1] = pt;
      }
    }
    this.redraw();
  }

  private handlePointerUp(e: PointerEvent): void {
    if (!this.isActiveState || !this.currentStroke || this.activePointerId !== e.pointerId) return;
    const overlay = this.getOverlayCanvas();
    if (overlay) {
      try {
        if (overlay.hasPointerCapture?.(e.pointerId)) {
          overlay.releasePointerCapture(e.pointerId);
        }
      } catch {
        // Optional in jsdom
      }
    }

    const stroke = this.currentStroke;
    this.currentStroke = null;
    this.activePointerId = null;

    // Position the numbered badge cleanly at top-left of freehand/rect or start of arrow
    if (stroke.tool === 'arrow') {
      stroke.badgePoint = stroke.points[0];
    } else {
      let minX = Infinity;
      let minY = Infinity;
      for (const p of stroke.points) {
        if (p.x < minX) minX = p.x;
        if (p.y < minY) minY = p.y;
      }
      stroke.badgePoint = { x: Math.max(16, minX), y: Math.max(16, minY) };
    }

    this.strokes.push(stroke);
    this.redraw();
    this.updateHudState();
  }

  private syncCanvasSize(): void {
    const overlay = this.getOverlayCanvas();
    const renderCanvas = this.app.canvas;
    if (!overlay || !renderCanvas) return;

    const dpr = Math.max(1, typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1);
    const rect = renderCanvas.getBoundingClientRect();
    const cssW = Math.max(1, Math.round(rect.width || renderCanvas.clientWidth || 800));
    const cssH = Math.max(1, Math.round(rect.height || renderCanvas.clientHeight || 600));

    overlay.width = Math.round(cssW * dpr);
    overlay.height = Math.round(cssH * dpr);
    this.redraw();
  }

  private redraw(): void {
    const overlay = this.getOverlayCanvas();
    if (!overlay) return;
    const ctx = overlay.getContext('2d');
    if (!ctx) return;

    ctx.clearRect(0, 0, overlay.width, overlay.height);
    const cssW = Math.max(1, overlay.clientWidth || overlay.width);
    const cssH = Math.max(1, overlay.clientHeight || overlay.height);
    const scaleX = overlay.width / cssW;
    const scaleY = overlay.height / cssH;

    renderCircleToEditStrokes(ctx, this.strokes, this.currentStroke, scaleX, scaleY);
  }

  private updateHudState(): void {
    const hud = this.getHudElement();
    if (!hud) return;

    hud.querySelectorAll<HTMLButtonElement>('[data-c2e-tool]').forEach((btn) => {
      const isActive = btn.dataset.c2eTool === this.activeTool;
      btn.classList.toggle('active', isActive);
      btn.setAttribute('aria-pressed', String(isActive));
    });

    hud.querySelectorAll<HTMLButtonElement>('[data-c2e-color]').forEach((btn) => {
      const isActive = btn.dataset.c2eColor?.toLowerCase() === this.activeColor.toLowerCase();
      btn.classList.toggle('active', isActive);
      btn.setAttribute('aria-pressed', String(isActive));
    });

    const summaryEl = this.app.getElement('c2eHitSummary');
    if (summaryEl) {
      if (this.strokes.length === 0) {
        summaryEl.textContent = 'Draw a circle, box, or arrow on any 3D surface';
      } else {
        const regions = this.strokes.map((s, idx) =>
          analyzeStrokeAgainstScene(s, idx + 1, this.app.service, 1, 1)
        );
        const hitMeshNames = Array.from(
          new Set(regions.flatMap((r) => r.hitMeshes.map((m) => m.meshName)))
        );
        summaryEl.textContent =
          hitMeshNames.length > 0
            ? `${this.strokes.length} mark${this.strokes.length === 1 ? '' : 's'} • Targeting: ${hitMeshNames.slice(0, 3).join(', ')}${hitMeshNames.length > 3 ? '…' : ''}`
            : `${this.strokes.length} mark${this.strokes.length === 1 ? '' : 's'} • Viewport area marked`;
      }
    }

    const undoBtn = this.app.getElement<HTMLButtonElement>('btnC2EUndo');
    const clearBtn = this.app.getElement<HTMLButtonElement>('btnC2EClear');
    if (undoBtn) undoBtn.disabled = this.strokes.length === 0;
    if (clearBtn) clearBtn.disabled = this.strokes.length === 0;
  }
}
