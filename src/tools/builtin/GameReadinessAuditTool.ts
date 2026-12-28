import {
  analyzeGameReadiness,
  applyGameReadinessAutoFix,
  GAME_READINESS_PROFILES,
  GameReadinessProfileId,
  ReadinessAutoFixId,
} from '../../gameReadiness';
import { AbstractTool } from '../AbstractTool';
import { ToolExecutionContext } from '../ToolExecutionContext';

/**
 * Built-in AI / MCP Tool for running a deterministic Game-Readiness audit
 * (budgets, draw calls, VRAM, UVs, grounding, topology, Z-fighting) and optionally
 * applying safe automated fixes.
 */
export class GameReadinessAuditTool extends AbstractTool {
  public readonly name = 'modeler_game_readiness_audit';
  public readonly description =
    'Audits the active 3D scene for game-engine readiness against a target platform budget (mobile_web, indie_pc, aaa_hero, vr_xr, roblox_ugc). Reports triangle count, draw calls, texture VRAM, missing UVs, grounding/pivot alignment, negative scaling, degenerate faces, non-manifold edges, and Z-fighting, and can optionally apply targeted auto-fixes.';

  public readonly parameters = {
    type: 'object',
    properties: {
      profile: {
        type: 'string',
        enum: ['mobile_web', 'indie_pc', 'aaa_hero', 'vr_xr', 'roblox_ugc'],
        description: 'Target game platform profile (default: indie_pc).',
      },
      checkZFighting: {
        type: 'boolean',
        description: 'Whether to include coplanar Z-fighting detection (default: true).',
      },
      applyFix: {
        type: 'string',
        enum: [
          'center_pivot_bottom',
          'weld_and_clean_geometry',
          'decimate_to_budget',
          'fix_missing_uvs',
          'recompute_normals',
          'optimize_textures_webp',
          'merge_same_material_meshes',
          'fix_negative_scale',
          'normalize_names',
        ],
        description: 'Optional deterministic auto-fix to execute before returning the updated audit report.',
      },
    },
  };

  public async execute(args: any, context: ToolExecutionContext): Promise<string> {
    const rawProfile = String(args?.profile || 'indie_pc') as GameReadinessProfileId;
    const profileId: GameReadinessProfileId =
      rawProfile in GAME_READINESS_PROFILES ? rawProfile : 'indie_pc';

    let fixResult: any = null;
    if (args?.applyFix) {
      fixResult = await applyGameReadinessAutoFix(
        context.service,
        args.applyFix as ReadinessAutoFixId,
        profileId
      );
    }

    const report = analyzeGameReadiness(context.service, profileId, {
      checkZFighting: args?.checkZFighting !== false,
    });

    return JSON.stringify({
      status: 'ok',
      profile: report.profile.id,
      score: report.score,
      grade: report.grade,
      fixApplied: fixResult,
      stats: report.stats,
      checks: report.checks,
    });
  }
}
