export type ParametricParameterType = 'number' | 'integer' | 'boolean' | 'color' | 'select' | 'material';

export type ParametricParameterValue = number | boolean | string;

export interface ParametricParameterDef {
  key: string;
  label: string;
  type: ParametricParameterType;
  default: ParametricParameterValue;
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
  options?: string[];
  group?: string;
  description?: string;
}

export interface ParametricPresetVariant {
  name: string;
  values: Record<string, ParametricParameterValue>;
}

export interface ParametricBlueprint {
  id: string;
  name: string;
  description: string;
  category: string;
  parameters: ParametricParameterDef[];
  /**
   * Async Babylon.js script body executed via modeler_execute_babylon_code.
   * Receives `params` (typed map of current slider/control values) and `rand` (seeded PRNG).
   */
  code: string;
  presets?: ParametricPresetVariant[];
}

export type ParametricParamValues = Record<string, ParametricParameterValue>;

export interface ParametricRebuildResult {
  rootNodeUniqueId: number;
  rootNodeName: string;
  meshCount: number;
  triangles: number;
  boundsSize: [number, number, number];
  durationMs: number;
}

export interface ParametricSavedInstance {
  rootNodeName: string;
  blueprint: ParametricBlueprint;
  values: ParametricParamValues;
}

export interface ParametricProjectState {
  version: 1;
  activeBlueprint: ParametricBlueprint | null;
  currentValues: ParametricParamValues;
  activeRootNodeName: string | null;
  promptText?: string;
  instances?: ParametricSavedInstance[];
}

const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

/**
 * Sanitizes a parameter key into a safe JavaScript identifier.
 */
export function sanitizeParamKey(raw: string, fallbackIndex: number): string {
  const cleaned = String(raw || '')
    .trim()
    .replace(/[^a-zA-Z0-9_]/g, '_')
    .replace(/^([0-9])/, '_$1');
  return cleaned || `param_${fallbackIndex + 1}`;
}

/**
 * Sanitizes a blueprint node name into a clean TransformNode identifier.
 */
export function sanitizeBlueprintNodeName(name: string): string {
  const cleaned = String(name || 'ParametricAsset')
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return cleaned ? `Parametric_${cleaned}` : 'Parametric_Asset';
}

/**
 * Clamps and coerces a single value against its parameter definition.
 */
export function coerceParameterValue(
  def: ParametricParameterDef,
  rawValue: unknown
): ParametricParameterValue {
  switch (def.type) {
    case 'boolean':
      if (typeof rawValue === 'boolean') return rawValue;
      if (typeof rawValue === 'string') return rawValue.toLowerCase() === 'true' || rawValue === '1';
      return Boolean(rawValue ?? def.default);

    case 'color': {
      const str = String(rawValue ?? def.default ?? '#888888').trim();
      if (HEX_COLOR_RE.test(str)) return str.toLowerCase();
      if (/^#[0-9a-fA-F]{3}$/.test(str)) {
        const r = str[1];
        const g = str[2];
        const b = str[3];
        return `#${r}${r}${g}${g}${b}${b}`.toLowerCase();
      }
      const fallback = String(def.default || '#888888');
      return HEX_COLOR_RE.test(fallback) ? fallback.toLowerCase() : '#888888';
    }

    case 'material': {
      const str = String(rawValue ?? def.default ?? 'preset:stone').trim();
      return str || 'preset:stone';
    }

    case 'select': {
      const opts = Array.isArray(def.options) && def.options.length > 0 ? def.options : [String(def.default || 'default')];
      const str = String(rawValue ?? def.default ?? opts[0]);
      return opts.includes(str) ? str : opts[0];
    }

    case 'integer':
    case 'number':
    default: {
      let num = Number(rawValue);
      if (!Number.isFinite(num)) {
        num = Number(def.default);
      }
      if (!Number.isFinite(num)) num = 0;
      const min = typeof def.min === 'number' && Number.isFinite(def.min) ? def.min : -1000;
      const max = typeof def.max === 'number' && Number.isFinite(def.max) ? def.max : 1000;
      num = Math.min(max, Math.max(min, num));
      if (def.type === 'integer') {
        num = Math.round(num);
      } else if (typeof def.step === 'number' && def.step > 0 && def.step < 1) {
        const decimals = Math.min(4, Math.max(0, Math.ceil(-Math.log10(def.step))));
        const factor = Math.pow(10, decimals);
        num = Math.round(num * factor) / factor;
      }
      return num;
    }
  }
}

/**
 * Extracts a fresh default parameter value map from a blueprint.
 */
export function getDefaultParamValues(blueprint: ParametricBlueprint): ParametricParamValues {
  const out: ParametricParamValues = {};
  for (const def of blueprint.parameters) {
    out[def.key] = coerceParameterValue(def, def.default);
  }
  return out;
}

/**
 * Normalizes and sanitizes any raw blueprint object (from LLM output or imported JSON).
 */
export function normalizeParametricBlueprint(rawInput: any): ParametricBlueprint {
  // Unwrap common wrapper shapes returned by some LLMs (e.g. { blueprint: { ... } })
  const raw =
    rawInput &&
    typeof rawInput === 'object' &&
    !Array.isArray(rawInput) &&
    !rawInput.parameters &&
    !rawInput.params &&
    !rawInput.code &&
    (rawInput.blueprint || rawInput.parametricBlueprint || rawInput.result || rawInput.data) &&
    typeof (rawInput.blueprint || rawInput.parametricBlueprint || rawInput.result || rawInput.data) === 'object'
      ? rawInput.blueprint || rawInput.parametricBlueprint || rawInput.result || rawInput.data
      : rawInput;

  const rawParamsSource = raw?.parameters ?? raw?.params ?? raw?.controls ?? raw?.sliders;
  let rawParams: any[] = [];
  if (Array.isArray(rawParamsSource)) {
    rawParams = rawParamsSource;
  } else if (rawParamsSource && typeof rawParamsSource === 'object') {
    // Support keyed dictionary form: { height: { type: 'number', default: 2, ... } }
    rawParams = Object.entries(rawParamsSource).map(([k, v]) =>
      v && typeof v === 'object' ? { key: k, ...(v as Record<string, any>) } : { key: k, default: v }
    );
  }
  const seenKeys = new Set<string>();
  const parameters: ParametricParameterDef[] = [];

  for (let i = 0; i < rawParams.length && parameters.length < 24; i++) {
    const p = rawParams[i];
    if (!p || typeof p !== 'object') continue;
    let key = sanitizeParamKey(p.key || p.name || p.label, i);
    while (seenKeys.has(key)) {
      key = `${key}_${parameters.length + 1}`;
    }
    seenKeys.add(key);

    const rawType = String(p.type || 'number').toLowerCase();
    const type: ParametricParameterType =
      rawType === 'integer' || rawType === 'int'
        ? 'integer'
        : rawType === 'boolean' || rawType === 'bool'
          ? 'boolean'
          : rawType === 'color'
            ? 'color'
            : rawType === 'material' || rawType === 'mat' || rawType === 'pbr'
              ? 'material'
              : rawType === 'select' || rawType === 'enum'
                ? 'select'
                : 'number';

    const label = String(p.label || key).trim() || key;
    const def: ParametricParameterDef = {
      key,
      label,
      type,
      default:
        p.default ??
        (type === 'boolean'
          ? false
          : type === 'color'
            ? '#7c8a99'
            : type === 'material'
              ? 'preset:stone'
              : type === 'select'
                ? 'default'
                : 1),
      group: p.group ? String(p.group).trim() : undefined,
      unit: p.unit ? String(p.unit).trim() : undefined,
      description: p.description ? String(p.description).trim() : undefined,
    };

    if (type === 'number' || type === 'integer') {
      const defaultNum = Number.isFinite(Number(p.default)) ? Number(p.default) : 1;
      let min = Number.isFinite(Number(p.min)) ? Number(p.min) : Math.min(0, defaultNum);
      let max = Number.isFinite(Number(p.max)) ? Number(p.max) : Math.max(defaultNum * 2, min + 1);
      if (max <= min) max = min + (type === 'integer' ? 10 : 1);
      def.min = type === 'integer' ? Math.floor(min) : min;
      def.max = type === 'integer' ? Math.ceil(max) : max;
      const step = Number(p.step);
      def.step =
        Number.isFinite(step) && step > 0
          ? type === 'integer'
            ? Math.max(1, Math.round(step))
            : step
          : type === 'integer'
            ? 1
            : Number(((def.max - def.min) / 100).toPrecision(2)) || 0.05;
      def.default = coerceParameterValue(def, defaultNum);
    } else if (type === 'select') {
      const opts = Array.isArray(p.options)
        ? p.options.map((o: any) => String(o).trim()).filter(Boolean)
        : [];
      def.options = opts.length > 0 ? Array.from(new Set(opts)) : [String(def.default || 'standard')];
      def.default = coerceParameterValue(def, def.default);
    } else {
      def.default = coerceParameterValue(def, def.default);
    }

    parameters.push(def);
  }

  const presets: ParametricPresetVariant[] = Array.isArray(raw?.presets)
    ? raw.presets
        .filter((pr: any) => pr && typeof pr === 'object' && typeof pr.name === 'string' && pr.values && typeof pr.values === 'object')
        .map((pr: any) => {
          const vals: ParametricParamValues = {};
          for (const def of parameters) {
            if (pr.values[def.key] !== undefined) {
              vals[def.key] = coerceParameterValue(def, pr.values[def.key]);
            }
          }
          return { name: String(pr.name).trim(), values: vals };
        })
        .filter((pr: ParametricPresetVariant) => pr.name.length > 0)
    : [];

  const rawCode =
    typeof raw?.code === 'string'
      ? raw.code
      : typeof raw?.script === 'string'
        ? raw.script
        : typeof raw?.babylonCode === 'string'
          ? raw.babylonCode
          : typeof raw?.generatorCode === 'string'
            ? raw.generatorCode
            : typeof raw?.js === 'string'
              ? raw.js
              : '';

  return {
    id: String(raw?.id || `bp_${Date.now().toString(36)}`).trim(),
    name: String(raw?.name || 'Parametric Asset').trim() || 'Parametric Asset',
    description: String(raw?.description || '').trim(),
    category: String(raw?.category || 'Custom').trim() || 'Custom',
    parameters,
    code: rawCode.trim(),
    presets: presets.length > 0 ? presets : undefined,
  };
}

/**
 * Generates an inline deterministic Mulberry32 PRNG factory string injected into parametric scripts.
 */
export function buildSeededRandomPrelude(seed: number): string {
  const normalizedSeed = Math.floor(Math.abs(Number.isFinite(seed) ? seed : 42)) >>> 0;
  return `
const __paramSeedBase = ${normalizedSeed};
let __paramRngState = (__paramSeedBase || 1) >>> 0;
function rand() {
  __paramRngState = (__paramRngState + 0x6D2B79F5) >>> 0;
  let t = Math.imul(__paramRngState ^ (__paramRngState >>> 15), 1 | __paramRngState);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
function randRange(min, max) {
  return min + (max - min) * rand();
}
`.trim();
}
