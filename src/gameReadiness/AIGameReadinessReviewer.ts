import {
  AIGameReadinessCritique,
  AIGameReadinessIssue,
  GameReadinessReport,
} from './GameReadinessTypes';

/**
 * Builds the system prompt for multimodal AI Game-Readiness Review.
 */
export function buildAIGameReadinessSystemPrompt(): string {
  return `You are a Principal 3D Technical Artist & Game Asset Reviewer.
You receive:
1. A deterministic Game-Readiness audit report (triangle count, draw calls, VRAM, UVs, grounding, topology, Z-fighting)
2. Optionally, a 4-panel multi-view inspection render (Front, Side, 3/4 Perspective, 3/4 Wireframe) of the 3D asset.

Your job is to evaluate both technical game-engine readiness AND visual craftsmanship (silhouette readability, proportions, material PBR realism, topology distribution, floating parts, and engine-specific pitfalls).

Return ONLY a valid JSON object matching this exact schema:
{
  "overallVerdict": "2-sentence summary of asset readiness for the target platform.",
  "strengths": ["Short strength #1", "Short strength #2"],
  "prioritizedIssues": [
    {
      "title": "Short issue title",
      "severity": "error | warning | info",
      "explanation": "Concrete observation grounded in the metrics and/or render.",
      "suggestedFix": "Clear recommended action.",
      "affectedMeshes": ["mesh_name_if_known"],
      "autoFixPrompt": "Optional concrete instruction for the AI Mesh Agent to fix this issue directly in the scene"
    }
  ],
  "engineTips": ["Engine-specific export/import tip for the target platform"]
}

Keep feedback sharp, actionable, and concise (at most 5 prioritized issues, 3 strengths, 3 engine tips).`;
}

/**
 * Builds the user prompt summarizing the deterministic audit report for the LLM/VLM.
 */
export function buildAIGameReadinessUserPrompt(
  report: GameReadinessReport,
  customNotes?: string
): string {
  const compactReport = {
    targetProfile: report.profile.name,
    targetEngines: report.profile.targetEngineHint,
    score: report.score,
    grade: report.grade,
    stats: report.stats,
    nonPassingChecks: report.checks
      .filter((c) => c.status !== 'pass')
      .map((c) => ({
        title: c.title,
        status: c.status,
        summary: c.summary,
        affectedMeshes: c.affectedMeshes.slice(0, 8),
      })),
  };

  const lines = [
    `Review this 3D asset for "${report.profile.name}" (${report.profile.targetEngineHint}).`,
    '',
    'DETERMINISTIC AUDIT DATA:',
    JSON.stringify(compactReport, null, 2),
  ];

  if (customNotes && customNotes.trim()) {
    lines.push('', `DEVELOPER CONTEXT / GOAL: ${customNotes.trim()}`);
  }

  lines.push('', 'Return ONLY the JSON critique object.');
  return lines.join('\n');
}

/**
 * Parses and normalizes an AI Game-Readiness JSON critique response.
 */
export function parseAIGameReadinessResponse(
  rawReply: string,
  usedVision: boolean
): AIGameReadinessCritique {
  const text = String(rawReply || '').trim();
  if (!text) {
    throw new Error('Empty critique received from AI model.');
  }

  const candidates: string[] = [];
  const fence = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence?.[1]) candidates.push(fence[1].trim());
  const first = text.indexOf('{');
  const last = text.lastIndexOf('}');
  if (first !== -1 && last > first) candidates.push(text.slice(first, last + 1));
  candidates.push(text);

  let parsed: any = null;
  for (const candidate of candidates) {
    try {
      const obj = JSON.parse(candidate);
      if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
        parsed = obj;
        break;
      }
    } catch {
      // try next candidate
    }
  }

  if (!parsed) {
    // Graceful text fallback if a small local model responded in prose
    return {
      overallVerdict: text.slice(0, 420),
      strengths: [],
      prioritizedIssues: [],
      engineTips: [],
      usedVision,
    };
  }

  const issues: AIGameReadinessIssue[] = Array.isArray(parsed.prioritizedIssues)
    ? parsed.prioritizedIssues
        .filter((it: any) => it && typeof it === 'object' && it.title)
        .slice(0, 8)
        .map((it: any) => ({
          title: String(it.title).trim(),
          severity:
            it.severity === 'error' || it.severity === 'warning' || it.severity === 'info'
              ? it.severity
              : 'warning',
          explanation: String(it.explanation || '').trim(),
          suggestedFix: String(it.suggestedFix || '').trim(),
          affectedMeshes: Array.isArray(it.affectedMeshes)
            ? it.affectedMeshes.map((m: any) => String(m)).filter(Boolean)
            : [],
          autoFixPrompt: it.autoFixPrompt ? String(it.autoFixPrompt).trim() : undefined,
        }))
    : [];

  return {
    overallVerdict: String(parsed.overallVerdict || 'Review completed.').trim(),
    strengths: Array.isArray(parsed.strengths)
      ? parsed.strengths.map((s: any) => String(s).trim()).filter(Boolean).slice(0, 5)
      : [],
    prioritizedIssues: issues,
    engineTips: Array.isArray(parsed.engineTips)
      ? parsed.engineTips.map((t: any) => String(t).trim()).filter(Boolean).slice(0, 5)
      : [],
    usedVision,
  };
}

/**
 * Runs a multimodal AI Game-Readiness review combining deterministic metrics with a 4-view render.
 */
export async function runAIGameReadinessReview(
  app: any,
  report: GameReadinessReport,
  options: {
    includeVision?: boolean;
    customNotes?: string;
    signal?: AbortSignal;
  } = {}
): Promise<AIGameReadinessCritique> {
  const aiAgent = app?.service?.aiAgent;
  if (!aiAgent || !aiAgent.isAIConfigured?.()) {
    throw new Error('No AI provider is configured. Please configure an AI endpoint in Settings.');
  }

  const systemPrompt = buildAIGameReadinessSystemPrompt();
  const userPrompt = buildAIGameReadinessUserPrompt(report, options.customNotes);

  let snapshotUrl: string | null = null;
  if (options.includeVision !== false) {
    try {
      snapshotUrl =
        aiAgent.captureMultiViewDataUrl?.() || aiAgent.captureViewportDataUrl?.() || null;
    } catch {
      snapshotUrl = null;
    }
  }

  let rawReply: string;
  const usedVision = Boolean(snapshotUrl && typeof aiAgent.sendVisionChat === 'function');
  if (usedVision && snapshotUrl) {
    rawReply = await aiAgent.sendVisionChat(
      systemPrompt,
      userPrompt,
      [snapshotUrl],
      options.signal,
      'game_readiness'
    );
  } else {
    rawReply = await aiAgent.sendPlainChat(
      [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
      ],
      options.signal,
      'game_readiness'
    );
  }

  return parseAIGameReadinessResponse(rawReply, usedVision);
}
