import { AIPolygonBudgetMode } from '../types';

export interface AIPolygonBudgetPolicy {
  mode: AIPolygonBudgetMode;
  label: string;
  shortLabel: string;
  description: string;
  /** Soft tolerance multiplier above maxPolygons before automatic AI optimization guard triggers (Infinity = disabled). */
  guardToleranceMultiplier: number;
  /** Whether SafeMeshBuilder and script helpers apply budget-adaptive tessellation clamps to prevent runaway geometry. */
  clampTessellation: boolean;
  /** Tightness factor applied to tessellation caps (1.0 = balanced, 0.8 = strict). */
  clampTightness: number;
  /** Whether to automatically QEM-decimate remaining over-budget meshes at the end of the run. */
  autoDecimateFallback: boolean;
  /** Target fraction of maxPolygons used when auto-decimating fallback meshes. */
  autoDecimateTargetFraction: number;
}

export interface TessellationBudgetCaps {
  torusTessellation: number;
  torusKnotRadialSegments: number;
  torusKnotTubularSegments: number;
  sphereSegments: number;
  smallSphereSegments: number;
  icoSphereSubdivisions: number;
  smallIcoSphereSubdivisions: number;
  cylinderTessellation: number;
  smallCylinderTessellation: number;
  latheTessellation: number;
  tubeTessellation: number;
}

export const AI_POLYGON_BUDGET_POLICIES: Record<AIPolygonBudgetMode, AIPolygonBudgetPolicy> = {
  soft: {
    mode: 'soft',
    label: 'Soft (Guidance Only)',
    shortLabel: 'Soft',
    description:
      'Prompt guidance and polygon telemetry warnings only — no automatic tessellation clamps, correction passes, or decimation.',
    guardToleranceMultiplier: Infinity,
    clampTessellation: false,
    clampTightness: 1.0,
    autoDecimateFallback: false,
    autoDecimateTargetFraction: 0.92,
  },
  balanced: {
    mode: 'balanced',
    label: 'Balanced (+20% Guard)',
    shortLabel: 'Balanced',
    description:
      'Caps runaway primitive tessellation and triggers an automatic AI optimization pass if the scene exceeds the budget by more than 20%.',
    guardToleranceMultiplier: 1.2,
    clampTessellation: true,
    clampTightness: 1.0,
    autoDecimateFallback: false,
    autoDecimateTargetFraction: 0.92,
  },
  strict: {
    mode: 'strict',
    label: 'Strict (+ Auto-Decimate)',
    shortLabel: 'Strict',
    description:
      'Tighter tessellation caps, enforces budget above +5%, and automatically QEM-decimates the heaviest meshes if the scene still exceeds the limit.',
    guardToleranceMultiplier: 1.05,
    clampTessellation: true,
    clampTightness: 0.8,
    autoDecimateFallback: true,
    autoDecimateTargetFraction: 0.92,
  },
};

export function normalizePolygonBudgetMode(value: unknown): AIPolygonBudgetMode {
  return value === 'soft' || value === 'balanced' || value === 'strict' ? value : 'balanced';
}

export function getPolygonBudgetPolicy(mode?: unknown): AIPolygonBudgetPolicy {
  return AI_POLYGON_BUDGET_POLICIES[normalizePolygonBudgetMode(mode)];
}

export function computeTessellationCaps(
  maxPolygons: number,
  policy: AIPolygonBudgetPolicy
): TessellationBudgetCaps {
  const budget = Math.max(500, Number(maxPolygons) || 25000);
  const tight = policy.clampTightness;
  const scale = (base: number, minVal: number) => Math.max(minVal, Math.round(base * tight));

  const torusBase =
    budget <= 5000
      ? 16
      : budget <= 15000
        ? 24
        : budget <= 50000
          ? 32
          : budget <= 150000
            ? 44
            : budget <= 500000
              ? 56
              : 64;
  const sphereBase =
    budget <= 5000
      ? 16
      : budget <= 15000
        ? 24
        : budget <= 50000
          ? 32
          : budget <= 150000
            ? 40
            : budget <= 500000
              ? 48
              : 56;
  const cylBase = budget <= 5000 ? 20 : budget <= 50000 ? 36 : budget <= 500000 ? 48 : 64;
  const latheBase =
    budget <= 5000
      ? 20
      : budget <= 15000
        ? 32
        : budget <= 50000
          ? 48
          : budget <= 500000
            ? 64
            : 80;
  const tubeBase = budget <= 5000 ? 12 : budget <= 50000 ? 20 : budget <= 500000 ? 32 : 40;

  const torusTessellation = scale(torusBase, 12);

  return {
    torusTessellation,
    torusKnotRadialSegments: torusTessellation,
    torusKnotTubularSegments: Math.min(96, torusTessellation * 2),
    sphereSegments: scale(sphereBase, 10),
    smallSphereSegments: scale(8, 6),
    icoSphereSubdivisions: budget <= 15000 ? 3 : 4,
    smallIcoSphereSubdivisions: 2,
    cylinderTessellation: scale(cylBase, 12),
    smallCylinderTessellation: scale(12, 8),
    latheTessellation: scale(latheBase, 12),
    tubeTessellation: scale(tubeBase, 6),
  };
}
