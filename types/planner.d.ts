// TypeScript declarations for `synth-6k/planner`

export type S6kPlannerPriority = 'balanced' | 'colour' | 'color' | 'normals' | 'size';
export type S6kPlannerInfeasiblePolicy = 'error' | 'best-effort';
export type S6kPlannerErrorCode =
  | 'PLANNER_ERROR'
  | 'INVALID_BUDGET'
  | 'INVALID_INPUT'
  | 'NO_ELIGIBLE_CANDIDATES'
  | 'INFEASIBLE_BUDGET';

export type S6kPlannerSolver = 'exact-bnb' | 'exact-mitm' | 'dp-refined' | 'trivial' | 'size-min' | 'best-effort';

export interface S6kPlannerMetrics {
  albedoPsnrDb?: number | null;
  normalAngMeanDeg?: number | null;
  roughnessMae?: number | null;
  msSsim?: number | null;
  vggLpips?: number | null;
  psnr?: number | null;
  normalErrDeg?: number | null;
  lpips?: number | null;
}

export interface S6kPlannerCandidateInput {
  tier?: string;
  bytes?: number;
  totalBytes?: number;
  psnr?: number | null;
  normalErrDeg?: number | null;
  roughnessMae?: number | null;
  msSsim?: number | null;
  lpips?: number | null;
  isSynthesis?: boolean;
  path?: string | null;
  url?: string | null;
  meta?: Record<string, unknown> | null;
  bc7Metrics?: S6kPlannerMetrics;
  rgba8Metrics?: S6kPlannerMetrics;
  metrics?: S6kPlannerMetrics;
}

export interface S6kPlannerCandidate {
  tier: string;
  bytes: number;
  psnr: number | null;
  normalErrDeg: number | null;
  roughnessMae: number | null;
  msSsim: number | null;
  lpips: number | null;
  isSynthesis: boolean;
  path: string | null;
  url: string | null;
  meta: Record<string, unknown> | null;
}

export interface S6kPlannerMaterialInput {
  id?: string;
  slug?: string;
  name?: string;
  typography?: boolean;
  borderClamp?: boolean;
  borderMode?: 'wrap' | 'clamp' | string;
  suitability?: 'good' | 'usable' | 'unsuitable' | string | null;
  label?: string;
  category?: string;
  candidates?: readonly S6kPlannerCandidateInput[] | Record<string, S6kPlannerCandidateInput>;
  codecs?: Record<string, S6kPlannerCandidateInput>;
  tiers?: Record<string, S6kPlannerCandidateInput>;
}

export interface S6kPlannerMaterial {
  id: string;
  typography?: boolean;
  borderClamp?: boolean;
  suitability?: string;
  label?: string;
  category?: string;
  candidates: S6kPlannerCandidate[];
}

export interface S6kBenchmarkJsonLike {
  materials: readonly S6kPlannerMaterialInput[];
  [key: string]: unknown;
}

export type S6kPlannerMaterialsInput =
  | readonly S6kPlannerMaterialInput[]
  | S6kBenchmarkJsonLike
  | Record<string, S6kPlannerMaterialInput | Record<string, S6kPlannerCandidateInput>>;

export interface S6kBudgetBoundsOptions {
  allowStochastic?: boolean;
  preserveTypography?: boolean;
  minAlbedoPSNR?: number | null;
  maxNormalError?: number | null;
}

export interface S6kBudgetBoundsResult {
  materialCount: number;
  feasible: boolean;
  minBytes: number;
  maxBytes: number;
  minMiB: number;
  maxMiB: number;
  perMaterial: Array<{
    id: string;
    minBytes: number | null;
    maxBytes: number | null;
    eligibleCount: number;
  }>;
}

export interface S6kOptimiseMaterialsOptions extends S6kBudgetBoundsOptions {
  budgetMiB?: number;
  budgetBytes?: number;
  priority?: S6kPlannerPriority;
  infeasiblePolicy?: S6kPlannerInfeasiblePolicy;
}

export interface S6kPlannerSelection {
  id: string;
  tier: string;
  bytes: number;
  psnr: number | null;
  normalErrDeg: number | null;
  roughnessMae: number | null;
  msSsim: number | null;
  lpips: number | null;
  path: string | null;
  url: string | null;
  candidate: S6kPlannerCandidate;
  reason: string;
}

export interface S6kPlannerSummary {
  materialCount: number;
  meanPsnr: number | null;
  meanNormalErrDeg: number | null;
  meanRoughnessMae: number | null;
  meanMsSsim: number | null;
  meanLpips: number | null;
  tierCounts: Record<string, number>;
}

export interface S6kPlannerSavings {
  allBestBytes: number;
  allBestMiB: number;
  savedBytes: number;
  savedMiB: number;
  savedPercent: number;
}

export interface S6kOptimiseMaterialsResult {
  selections: S6kPlannerSelection[];
  totalBytes: number;
  totalMiB: number;
  budgetBytes: number;
  budgetMiB: number;
  utilization: number;
  feasible: boolean;
  overBudgetBytes: number;
  priority: 'balanced' | 'colour' | 'normals' | 'size';
  solver: S6kPlannerSolver;
  optimalProved: boolean;
  summary: S6kPlannerSummary;
  savingsVsAllBest: S6kPlannerSavings;
}

export declare class S6kPlannerError extends Error {
  code: S6kPlannerErrorCode;
  budgetBytes?: number;
  minAchievableBytes?: number;
  materialId?: string;
  details?: unknown;
  constructor(
    message: string,
    opts?: {
      code?: S6kPlannerErrorCode;
      budgetBytes?: number | null;
      minAchievableBytes?: number | null;
      materialId?: string | null;
      details?: unknown;
    },
  );
}

export declare function candidatesFromBenchmarkJson(
  benchmarkJson: S6kBenchmarkJsonLike | readonly S6kPlannerMaterialInput[],
  tiers?: readonly string[] | null,
): S6kPlannerMaterial[];

export declare function estimateBudgetBounds(
  materials: S6kPlannerMaterialsInput,
  options?: S6kBudgetBoundsOptions,
): S6kBudgetBoundsResult;

export declare function optimiseMaterials(
  materials: S6kPlannerMaterialsInput,
  options: S6kOptimiseMaterialsOptions,
): S6kOptimiseMaterialsResult;

export declare const optimizeMaterials: typeof optimiseMaterials;
