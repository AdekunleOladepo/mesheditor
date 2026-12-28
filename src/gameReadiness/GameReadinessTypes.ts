import type { ZFightingReport } from '../geometry/zFightingDetector';

export type GameReadinessProfileId =
  | 'mobile_web'
  | 'indie_pc'
  | 'aaa_hero'
  | 'vr_xr'
  | 'roblox_ugc';

export interface GameReadinessProfile {
  id: GameReadinessProfileId;
  name: string;
  targetEngineHint: string;
  maxTriangles: number;
  warnTriangles: number;
  maxDrawCalls: number;
  warnDrawCalls: number;
  maxMaterials: number;
  maxTextureSize: number;
  maxVramMB: number;
  requireGroundPivot: boolean;
}

export const GAME_READINESS_PROFILES: Record<GameReadinessProfileId, GameReadinessProfile> = {
  mobile_web: {
    id: 'mobile_web',
    name: 'Mobile / WebGL',
    targetEngineHint: 'Babylon.js / Three.js / Mobile Unity / Godot',
    maxTriangles: 15000,
    warnTriangles: 10000,
    maxDrawCalls: 4,
    warnDrawCalls: 2,
    maxMaterials: 4,
    maxTextureSize: 1024,
    maxVramMB: 16,
    requireGroundPivot: true,
  },
  indie_pc: {
    id: 'indie_pc',
    name: 'Indie PC (Unity / Godot)',
    targetEngineHint: 'Godot 4 / Unity URP / Desktop WebGPU',
    maxTriangles: 50000,
    warnTriangles: 30000,
    maxDrawCalls: 12,
    warnDrawCalls: 6,
    maxMaterials: 8,
    maxTextureSize: 2048,
    maxVramMB: 64,
    requireGroundPivot: true,
  },
  aaa_hero: {
    id: 'aaa_hero',
    name: 'PC / Console Hero Asset',
    targetEngineHint: 'Unreal Engine 5 / Unity HDRP',
    maxTriangles: 120000,
    warnTriangles: 80000,
    maxDrawCalls: 24,
    warnDrawCalls: 14,
    maxMaterials: 16,
    maxTextureSize: 4096,
    maxVramMB: 128,
    requireGroundPivot: true,
  },
  vr_xr: {
    id: 'vr_xr',
    name: 'VR / WebXR (Quest)',
    targetEngineHint: 'Meta Quest / WebXR / OpenXR',
    maxTriangles: 20000,
    warnTriangles: 12000,
    maxDrawCalls: 4,
    warnDrawCalls: 2,
    maxMaterials: 4,
    maxTextureSize: 1024,
    maxVramMB: 24,
    requireGroundPivot: true,
  },
  roblox_ugc: {
    id: 'roblox_ugc',
    name: 'UGC / Stylized Avatar Prop',
    targetEngineHint: 'Roblox / Lightweight UGC Platforms',
    maxTriangles: 10000,
    warnTriangles: 6000,
    maxDrawCalls: 2,
    warnDrawCalls: 1,
    maxMaterials: 2,
    maxTextureSize: 1024,
    maxVramMB: 8,
    requireGroundPivot: true,
  },
};

export type ReadinessSeverity = 'pass' | 'warning' | 'error';

export type ReadinessCheckCategory =
  | 'budget'
  | 'materials'
  | 'uv_textures'
  | 'geometry'
  | 'transform'
  | 'hygiene';

export type ReadinessAutoFixId =
  | 'center_pivot_bottom'
  | 'weld_and_clean_geometry'
  | 'decimate_to_budget'
  | 'fix_missing_uvs'
  | 'recompute_normals'
  | 'optimize_textures_webp'
  | 'merge_same_material_meshes'
  | 'fix_negative_scale'
  | 'normalize_names';

export interface ReadinessCheckItem {
  id: string;
  category: ReadinessCheckCategory;
  title: string;
  status: ReadinessSeverity;
  summary: string;
  details?: string;
  affectedMeshes: string[];
  metricValue?: string;
  metricLimit?: string;
  autoFixId?: ReadinessAutoFixId;
  autoFixLabel?: string;
  /** Optional targeted prompt to send to AI Mesh Agent for complex geometric/visual fixes */
  aiFixPrompt?: string;
}

export interface GameReadinessStats {
  meshCount: number;
  totalTriangles: number;
  totalVertices: number;
  drawCalls: number;
  uniqueMaterialCount: number;
  textureCount: number;
  maxTextureDimension: number;
  estimatedVramMB: number;
  boundsWidth: number;
  boundsHeight: number;
  boundsDepth: number;
  bottomY: number;
  centerX: number;
  centerZ: number;
  degenerateTriangles: number;
  nonManifoldEdges: number;
  meshesWithoutUVs: number;
  meshesWithNegativeScale: number;
  mergeableSameMaterialGroups: number;
  zFightingIssues: number;
}

export interface GameReadinessReport {
  profile: GameReadinessProfile;
  score: number;
  grade: 'A' | 'B' | 'C' | 'D' | 'F';
  stats: GameReadinessStats;
  checks: ReadinessCheckItem[];
  zFightingReport: ZFightingReport | null;
  timestamp: number;
}

export interface AIGameReadinessIssue {
  title: string;
  severity: 'error' | 'warning' | 'info';
  explanation: string;
  suggestedFix: string;
  affectedMeshes: string[];
  autoFixPrompt?: string;
}

export interface AIGameReadinessCritique {
  overallVerdict: string;
  strengths: string[];
  prioritizedIssues: AIGameReadinessIssue[];
  engineTips: string[];
  usedVision: boolean;
}

export interface AutoFixExecutionResult {
  fixId: ReadinessAutoFixId;
  applied: boolean;
  summary: string;
}
