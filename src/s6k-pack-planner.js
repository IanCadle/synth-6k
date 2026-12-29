// Synth-6K v7.1 Intelligent Adaptive Compression Budget Optimizer (src/s6k-pack-planner.js)
// - 100% browser-safe & Node-safe ES module (zero Node built-ins, zero CommonJS, zero Node globals).
// - Solves the Multiple-Choice Knapsack Problem (MCKP) across PBR material tier candidates
//   (Classic / Ultra / Blueprint / NTC / NTC-4K) for a target byte/MiB budget:
//     * Exact LP-pruned Branch-and-Bound + exact Pareto Meet-in-the-Middle fallback for small/medium
//       scenes (provably exact to 1-byte granularity when optimalProved === true).
//     * Scalable quantized-byte Dynamic Programming + exact-byte greedy/swap refinement compared
//       against the Branch-and-Bound incumbent for large scenes (labeled 'best found' when unproved).

const BYTES_PER_MIB = 1048576;

const TIER_ALIASES = Object.freeze({
  s6k_classic: 'classic',
  classic: 'classic',
  s6k_ultra: 'ultra',
  ultra: 'ultra',
  s6k_blueprint: 'blueprint',
  blueprint: 'blueprint',
  bp: 'blueprint',
  s6k_ntc: 'ntc',
  s6k_ntc_1k: 'ntc',
  ntc_1k: 'ntc',
  'ntc-1k': 'ntc',
  ntc: 'ntc',
  s6k_ntc_4k: 'ntc-4k',
  s6k_ntc4k: 'ntc-4k',
  ntc_4k: 'ntc-4k',
  ntc4k: 'ntc-4k',
  'ntc-4k': 'ntc-4k',
});

const BENCHMARK_DEFAULT_TIERS = ['classic', 'ultra', 'blueprint', 'ntc', 'ntc-4k'];

const TIER_FALLBACK_QUALITY = Object.freeze({
  classic: 15,
  ultra: 20,
  blueprint: 30,
  ntc: 40,
  'ntc-4k': 46,
});

const STOCHASTIC_TIERS = new Set(['classic', 'ultra']);
const HIGH_PRECISION_TIERS = new Set(['ntc', 'ntc-4k']);

export class S6kPlannerError extends Error {
  constructor(message, {
    code = 'PLANNER_ERROR',
    budgetBytes = null,
    minAchievableBytes = null,
    materialId = null,
    details = null,
  } = {}) {
    super(message);
    this.name = 'S6kPlannerError';
    this.code = code;
    if (budgetBytes !== null) this.budgetBytes = budgetBytes;
    if (minAchievableBytes !== null) this.minAchievableBytes = minAchievableBytes;
    if (materialId !== null) this.materialId = materialId;
    if (details !== null) this.details = details;
  }
}

function normalizeTier(raw) {
  if (typeof raw !== 'string') return '';
  const key = raw.trim().toLowerCase();
  return TIER_ALIASES[key] ?? key;
}

function finiteOrNull(v) {
  return (typeof v === 'number' && Number.isFinite(v)) ? v : null;
}

function parseOptionalConstraint(val, name, { min = -Infinity, max = Infinity } = {}) {
  if (val === undefined || val === null) return null;
  if (typeof val !== 'number' || !Number.isFinite(val)) {
    throw new S6kPlannerError(`Invalid ${name} (${val}): expected a finite number`, {
      code: 'INVALID_INPUT',
    });
  }
  if (val < min || val > max) {
    throw new S6kPlannerError(
      `Invalid ${name} (${val}): must be within [${min}, ${max}]`,
      { code: 'INVALID_INPUT' },
    );
  }
  return val;
}

function roundTo(v, digits) {
  const f = 10 ** digits;
  return Math.round(v * f) / f;
}

function fmtMiB(bytes) {
  return `${(bytes / BYTES_PER_MIB).toFixed(2)} MiB`;
}

function normalizeCandidate(raw, fallbackTier = null) {
  if (!raw || typeof raw !== 'object') {
    throw new S6kPlannerError('Each candidate must be an object with tier and bytes', {
      code: 'INVALID_INPUT',
    });
  }
  const tier = normalizeTier(raw.tier ?? fallbackTier);
  if (!tier) {
    throw new S6kPlannerError('Candidate is missing a valid tier name', {
      code: 'INVALID_INPUT',
    });
  }
  const bytesRaw = raw.bytes ?? raw.totalBytes;
  if (typeof bytesRaw !== 'number' || !Number.isFinite(bytesRaw) || bytesRaw < 0) {
    throw new S6kPlannerError(`Candidate "${tier}" has invalid bytes: ${bytesRaw}`, {
      code: 'INVALID_INPUT',
    });
  }
  const m = raw.bc7Metrics ?? raw.metrics ?? raw.rgba8Metrics ?? raw;
  const psnr = finiteOrNull(raw.psnr ?? m.albedoPsnrDb ?? m.psnr);
  const normalErrDeg = finiteOrNull(raw.normalErrDeg ?? m.normalAngMeanDeg ?? m.normalErrDeg);
  const roughnessMae = finiteOrNull(raw.roughnessMae ?? m.roughnessMae);
  const msSsim = finiteOrNull(raw.msSsim ?? m.msSsim);
  const lpips = finiteOrNull(raw.lpips ?? m.vggLpips ?? m.lpips);

  return {
    tier,
    bytes: Math.round(bytesRaw),
    psnr,
    normalErrDeg,
    roughnessMae,
    msSsim,
    lpips,
    isSynthesis: raw.isSynthesis === true || STOCHASTIC_TIERS.has(tier),
    path: typeof raw.path === 'string' ? raw.path : null,
    url: typeof raw.url === 'string' ? raw.url : null,
    meta: (raw.meta && typeof raw.meta === 'object') ? raw.meta : null,
  };
}

function normalizeCandidateList(rawCandidates, allowedTierSet = null) {
  const out = [];
  if (Array.isArray(rawCandidates)) {
    for (const c of rawCandidates) {
      const nc = normalizeCandidate(c);
      if (!allowedTierSet || allowedTierSet.has(nc.tier)) out.push(nc);
    }
  } else if (rawCandidates && typeof rawCandidates === 'object') {
    for (const [k, v] of Object.entries(rawCandidates)) {
      if (!v || typeof v !== 'object') continue;
      const tier = normalizeTier(v.tier ?? k);
      if (allowedTierSet && !allowedTierSet.has(tier)) continue;
      if ((v.bytes ?? v.totalBytes) === undefined) continue;
      out.push(normalizeCandidate(v, tier));
    }
  }
  return out;
}

/**
 * Convert raw `evidence/benchmark-vs-codecs.json` (or an array of benchmark material entries)
 * into normalized material descriptors ready for `optimiseMaterials()` / `estimateBudgetBounds()`.
 */
export function candidatesFromBenchmarkJson(benchmarkJson, tiers = null) {
  const list = Array.isArray(benchmarkJson)
    ? benchmarkJson
    : (benchmarkJson && Array.isArray(benchmarkJson.materials) ? benchmarkJson.materials : null);

  if (!list) {
    throw new S6kPlannerError(
      'candidatesFromBenchmarkJson expects a benchmark JSON object with a "materials" array or a material array',
      { code: 'INVALID_INPUT' },
    );
  }

  const tierList = (Array.isArray(tiers) && tiers.length > 0)
    ? tiers.map(normalizeTier).filter(Boolean)
    : BENCHMARK_DEFAULT_TIERS;
  const allowed = new Set(tierList);

  const out = [];
  for (let i = 0; i < list.length; i++) {
    const entry = list[i];
    if (!entry || typeof entry !== 'object') continue;
    const id = String(entry.id ?? entry.slug ?? entry.name ?? `material_${i}`);
    const sourceMap = entry.candidates ?? entry.codecs ?? entry.tiers;
    const candidates = normalizeCandidateList(sourceMap, allowed);
    const mat = {
      id,
      candidates,
    };
    if (entry.typography !== undefined) mat.typography = Boolean(entry.typography);
    if (entry.borderClamp !== undefined || entry.borderMode !== undefined) {
      mat.borderClamp = Boolean(entry.borderClamp || entry.borderMode === 'clamp');
    }
    if (typeof entry.suitability === 'string') mat.suitability = entry.suitability;
    if (typeof entry.label === 'string') mat.label = entry.label;
    if (typeof entry.category === 'string') mat.category = entry.category;
    out.push(mat);
  }
  return out;
}

function normalizeMaterialsInput(input) {
  let out;
  if (input && !Array.isArray(input) && typeof input === 'object') {
    if (Array.isArray(input.materials)) {
      out = candidatesFromBenchmarkJson(input);
    } else {
      // Accept map/object: { [materialId]: { candidates } | { [tier]: metrics } }
      const entries = Object.entries(input);
      if (entries.length === 0) {
        throw new S6kPlannerError('materials input must contain at least one material', {
          code: 'INVALID_INPUT',
        });
      }
      out = entries.map(([id, val]) => {
        if (!val || typeof val !== 'object') {
          throw new S6kPlannerError(`Material "${id}" descriptor must be an object`, {
            code: 'INVALID_INPUT',
            materialId: id,
          });
        }
        const rawCands = val.candidates ?? val.codecs ?? val.tiers ?? val;
        const candidates = normalizeCandidateList(rawCands);
        return {
          id: String(val.id ?? id),
          typography: Boolean(val.typography),
          borderClamp: Boolean(val.borderClamp || val.borderMode === 'clamp'),
          suitability: typeof val.suitability === 'string' ? val.suitability : null,
          candidates,
        };
      });
    }
  } else if (Array.isArray(input) && input.length > 0) {
    out = input.map((m, idx) => {
      if (!m || typeof m !== 'object') {
        throw new S6kPlannerError(`Material at index ${idx} must be an object`, {
          code: 'INVALID_INPUT',
        });
      }
      const id = String(m.id ?? m.slug ?? m.name ?? `material_${idx}`);
      const rawCands = m.candidates ?? m.codecs ?? m.tiers;
      const candidates = normalizeCandidateList(rawCands);
      return {
        id,
        typography: Boolean(m.typography),
        borderClamp: Boolean(m.borderClamp || m.borderMode === 'clamp'),
        suitability: typeof m.suitability === 'string' ? m.suitability : null,
        candidates,
      };
    });
  } else {
    throw new S6kPlannerError('materials must be a non-empty array or material map', {
      code: 'INVALID_INPUT',
    });
  }

  if (!Array.isArray(out) || out.length === 0) {
    throw new S6kPlannerError('materials must contain at least one material', {
      code: 'INVALID_INPUT',
    });
  }
  for (const m of out) {
    if (!Array.isArray(m.candidates) || m.candidates.length === 0) {
      throw new S6kPlannerError(`Material "${m.id}" has no valid tier candidates`, {
        code: 'INVALID_INPUT',
        materialId: m.id,
      });
    }
  }
  return out;
}

function normalizePriority(rawPriority) {
  if (rawPriority === undefined || rawPriority === null) return 'balanced';
  const p = String(rawPriority).trim().toLowerCase();
  if (p === 'color' || p === 'colour') return 'colour';
  if (p === 'balanced' || p === 'normals' || p === 'size') return p;
  throw new S6kPlannerError(
    `Invalid priority "${rawPriority}": expected 'balanced' | 'colour' | 'color' | 'normals' | 'size'`,
    { code: 'INVALID_INPUT' },
  );
}

function resolveBudgetBytes(options) {
  if (!options || typeof options !== 'object') {
    throw new S6kPlannerError('options with budgetMiB or budgetBytes is required', {
      code: 'INVALID_BUDGET',
    });
  }
  const hasBytes = options.budgetBytes !== undefined && options.budgetBytes !== null;
  const hasMiB = options.budgetMiB !== undefined && options.budgetMiB !== null;
  if (!hasBytes && !hasMiB) {
    throw new S6kPlannerError('Either budgetBytes or budgetMiB must be specified', {
      code: 'INVALID_BUDGET',
    });
  }
  if (hasBytes) {
    const b = options.budgetBytes;
    if (typeof b !== 'number' || !Number.isFinite(b)) {
      throw new S6kPlannerError(`Invalid budgetBytes (${b}): must be a positive finite number`, {
        code: 'INVALID_BUDGET',
      });
    }
    const floored = Math.floor(b);
    if (!Number.isSafeInteger(floored) || floored < 1) {
      throw new S6kPlannerError(`Invalid budgetBytes (${b}): must floor to at least 1 byte`, {
        code: 'INVALID_BUDGET',
      });
    }
    return floored;
  }
  const mib = options.budgetMiB;
  if (typeof mib !== 'number' || !Number.isFinite(mib)) {
    throw new S6kPlannerError(`Invalid budgetMiB (${mib}): must be a positive finite number`, {
      code: 'INVALID_BUDGET',
    });
  }
  const floored = Math.floor(mib * BYTES_PER_MIB + 1e-6);
  if (!Number.isSafeInteger(floored) || floored < 1) {
    throw new S6kPlannerError(`Invalid budgetMiB (${mib}): must resolve to at least 1 byte`, {
      code: 'INVALID_BUDGET',
    });
  }
  return floored;
}

function isTypographyMaterial(mat) {
  return Boolean(mat.typography || mat.borderClamp);
}

function balancedQualityScore(c) {
  let score = 0;
  let hasMetric = false;
  if (c.psnr !== null) {
    score += c.psnr;
    hasMetric = true;
  }
  if (c.normalErrDeg !== null) {
    score -= 1.5 * c.normalErrDeg;
    hasMetric = true;
  }
  if (c.roughnessMae !== null) {
    score -= 80.0 * c.roughnessMae;
    hasMetric = true;
  }
  if (c.msSsim !== null) {
    score += 20.0 * c.msSsim;
    hasMetric = true;
  }
  if (c.lpips !== null) {
    score -= 15.0 * c.lpips;
    hasMetric = true;
  }
  if (!hasMetric) {
    score = TIER_FALLBACK_QUALITY[c.tier] ?? 25;
  }
  return score;
}

function candidateObjectiveScore(c, priority, typoBonus = 0) {
  const bal = balancedQualityScore(c);
  if (priority === 'colour') {
    const primary = c.psnr !== null
      ? c.psnr
      : (-1000 + 1e-3 * (TIER_FALLBACK_QUALITY[c.tier] ?? 25));
    const tieNrm = c.normalErrDeg !== null ? -c.normalErrDeg : -181;
    return primary + typoBonus + 1e-6 * tieNrm + 1e-9 * bal - 1e-12 * c.bytes;
  }
  if (priority === 'normals') {
    const primary = c.normalErrDeg !== null
      ? -c.normalErrDeg
      : (-181 + 1e-3 * (TIER_FALLBACK_QUALITY[c.tier] ?? 25));
    const tiePsnr = c.psnr !== null ? c.psnr : -1000;
    return primary + typoBonus + 1e-6 * tiePsnr + 1e-9 * bal - 1e-12 * c.bytes;
  }
  if (priority === 'size') {
    return -c.bytes + typoBonus * 1e6 + 1e-6 * bal;
  }
  // 'balanced'
  return bal + typoBonus - 1e-12 * c.bytes;
}

function filterMaterialCandidates(mat, {
  allowStochastic = false,
  preserveTypography = true,
  minAlbedoPSNR = null,
  maxNormalError = null,
}) {
  const typo = isTypographyMaterial(mat);
  const tierEligible = mat.candidates.filter((c) => {
    const stochastic = c.isSynthesis || STOCHASTIC_TIERS.has(c.tier);
    if (preserveTypography && typo && stochastic) return false;
    if (stochastic && !allowStochastic && mat.suitability !== 'good') return false;
    return true;
  });

  const metricEligible = tierEligible.filter((c) => {
    if (minAlbedoPSNR !== null && (c.psnr === null || c.psnr < minAlbedoPSNR)) return false;
    if (maxNormalError !== null && (c.normalErrDeg === null || c.normalErrDeg > maxNormalError)) return false;
    return true;
  });

  return { typo, tierEligible, metricEligible };
}

function metricConstraintViolation(c, minAlbedoPSNR, maxNormalError) {
  let viol = 0;
  if (minAlbedoPSNR !== null) {
    viol += c.psnr === null ? 1000 : Math.max(0, minAlbedoPSNR - c.psnr);
  }
  if (maxNormalError !== null) {
    viol += c.normalErrDeg === null ? 1000 : Math.max(0, c.normalErrDeg - maxNormalError) * 2;
  }
  return viol;
}

/**
 * Compute exact achievable byte/MiB bounds across a material set under the given eligibility
 * and quality floor/ceiling constraints.
 */
export function estimateBudgetBounds(materialsInput, options = {}) {
  const materials = normalizeMaterialsInput(materialsInput);
  const allowStochastic = Boolean(options?.allowStochastic ?? false);
  const preserveTypography = options?.preserveTypography !== undefined ? Boolean(options.preserveTypography) : true;
  const minAlbedoPSNR = parseOptionalConstraint(options?.minAlbedoPSNR, 'minAlbedoPSNR', { min: 0 });
  const maxNormalError = parseOptionalConstraint(options?.maxNormalError, 'maxNormalError', { min: 0, max: 180 });

  let minBytes = 0;
  let maxBytes = 0;
  let feasible = true;
  const perMaterial = [];

  for (const mat of materials) {
    const { tierEligible, metricEligible } = filterMaterialCandidates(mat, {
      allowStochastic,
      preserveTypography,
      minAlbedoPSNR,
      maxNormalError,
    });
    const pool = metricEligible.length > 0 ? metricEligible : tierEligible;
    if (metricEligible.length === 0) feasible = false;
    if (pool.length === 0) {
      perMaterial.push({ id: mat.id, minBytes: null, maxBytes: null, eligibleCount: 0 });
      continue;
    }
    let lo = Infinity;
    let hi = -Infinity;
    for (const c of pool) {
      if (c.bytes < lo) lo = c.bytes;
      if (c.bytes > hi) hi = c.bytes;
    }
    minBytes += lo;
    maxBytes += hi;
    perMaterial.push({ id: mat.id, minBytes: lo, maxBytes: hi, eligibleCount: metricEligible.length });
  }

  return {
    materialCount: materials.length,
    feasible,
    minBytes,
    maxBytes,
    minMiB: roundTo(minBytes / BYTES_PER_MIB, 4),
    maxMiB: roundTo(maxBytes / BYTES_PER_MIB, 4),
    perMaterial,
  };
}

// -----------------------------------------------------------------------------
// Exact Multiple-Choice Knapsack Solver (LP-pruned Branch-and-Bound + Scalable DP)
// -----------------------------------------------------------------------------

// Prune strictly dominated candidates per material -> strictly increasing (bytes, score).
function pruneDominatedOptions(scoredOptions) {
  const sorted = [...scoredOptions].sort((a, b) => (a.bytes - b.bytes) || (b.score - a.score));
  const kept = [];
  for (const opt of sorted) {
    if (kept.length > 0 && opt.score <= kept[kept.length - 1].score) continue;
    kept.push(opt);
  }
  return kept;
}

// Build upper-convex-hull LP increments (Sinha-Zoltners 1979) for an active group's options
// (where options[0] has deltaBytes=0, deltaScore=0 and options are strictly increasing).
function buildLpIncrements(groupIdx, opts) {
  // Upper concave envelope of (deltaBytes, deltaScore)
  const hull = [0];
  for (let j = 1; j < opts.length; j++) {
    while (hull.length >= 2) {
      const a = hull[hull.length - 2];
      const b = hull[hull.length - 1];
      const slopeAB = (opts[b].deltaScore - opts[a].deltaScore) / (opts[b].deltaBytes - opts[a].deltaBytes);
      const slopeBC = (opts[j].deltaScore - opts[b].deltaScore) / (opts[j].deltaBytes - opts[b].deltaBytes);
      if (slopeBC >= slopeAB) hull.pop();
      else break;
    }
    hull.push(j);
  }
  const incs = [];
  for (let h = 1; h < hull.length; h++) {
    const prev = opts[hull[h - 1]];
    const curr = opts[hull[h]];
    const db = curr.deltaBytes - prev.deltaBytes;
    const ds = curr.deltaScore - prev.deltaScore;
    incs.push({ groupIdx, fromOpt: hull[h - 1], toOpt: hull[h], db, ds, slope: ds / db });
  }
  return incs;
}

// Fast exact-byte greedy + 1-opt / 2-opt local refinement for any feasible choice vector
function greedyAndRefine(activeGroups, residualBudget, seedChoice = null) {
  const M = activeGroups.length;
  const choice = seedChoice ? Int32Array.from(seedChoice) : new Int32Array(M);
  let usedBytes = 0;
  let totalScore = 0;
  for (let i = 0; i < M; i++) {
    const o = activeGroups[i].opts[choice[i]];
    usedBytes += o.deltaBytes;
    totalScore += o.deltaScore;
  }

  // Greedy incremental slope pass from current choice
  if (!seedChoice) {
    const allIncs = [];
    for (let i = 0; i < M; i++) {
      allIncs.push(...buildLpIncrements(i, activeGroups[i].opts));
    }
    allIncs.sort((a, b) => b.slope - a.slope);
    for (const inc of allIncs) {
      if (choice[inc.groupIdx] !== inc.fromOpt) continue;
      if (usedBytes + inc.db <= residualBudget) {
        choice[inc.groupIdx] = inc.toOpt;
        usedBytes += inc.db;
        totalScore += inc.ds;
      }
    }
  }

  // Greedy exact-byte fill: upgrade any remaining single item that fits
  let improved = true;
  while (improved) {
    improved = false;
    let bestI = -1;
    let bestJ = -1;
    let bestGainPerByte = -1;
    let bestGain = 0;
    const slack = residualBudget - usedBytes;
    for (let i = 0; i < M; i++) {
      const opts = activeGroups[i].opts;
      const cur = opts[choice[i]];
      for (let j = choice[i] + 1; j < opts.length; j++) {
        const db = opts[j].deltaBytes - cur.deltaBytes;
        const ds = opts[j].deltaScore - cur.deltaScore;
        if (db <= slack && ds > 1e-12) {
          const gpb = ds / Math.max(1, db);
          if (gpb > bestGainPerByte || (gpb === bestGainPerByte && ds > bestGain)) {
            bestGainPerByte = gpb;
            bestGain = ds;
            bestI = i;
            bestJ = j;
          }
        }
      }
    }
    if (bestI >= 0) {
      const opts = activeGroups[bestI].opts;
      usedBytes += opts[bestJ].deltaBytes - opts[choice[bestI]].deltaBytes;
      totalScore += opts[bestJ].deltaScore - opts[choice[bestI]].deltaScore;
      choice[bestI] = bestJ;
      improved = true;
    }
  }

  // 1-down / 1-up exact-byte swap refinement (bounded passes)
  for (let pass = 0; pass < 4; pass++) {
    let swapped = false;
    for (let i = 0; i < M; i++) {
      const optsI = activeGroups[i].opts;
      const curI = choice[i];
      if (curI === 0) continue;
      for (let downI = curI - 1; downI >= 0; downI--) {
        const freed = optsI[curI].deltaBytes - optsI[downI].deltaBytes;
        const lost = optsI[curI].deltaScore - optsI[downI].deltaScore;
        const avail = residualBudget - usedBytes + freed;
        let bestK = -1;
        let bestUpK = -1;
        let bestNet = 1e-9;
        for (let k = 0; k < M; k++) {
          if (k === i) continue;
          const optsK = activeGroups[k].opts;
          const curK = choice[k];
          for (let upK = curK + 1; upK < optsK.length; upK++) {
            const need = optsK[upK].deltaBytes - optsK[curK].deltaBytes;
            if (need <= avail) {
              const gain = optsK[upK].deltaScore - optsK[curK].deltaScore;
              const net = gain - lost;
              if (net > bestNet) {
                bestNet = net;
                bestK = k;
                bestUpK = upK;
              }
            }
          }
        }
        if (bestK >= 0) {
          const optsK = activeGroups[bestK].opts;
          usedBytes = usedBytes - freed + (optsK[bestUpK].deltaBytes - optsK[choice[bestK]].deltaBytes);
          totalScore += bestNet;
          choice[i] = downI;
          choice[bestK] = bestUpK;
          swapped = true;
          break;
        }
      }
    }
    if (!swapped) break;
  }

  return { choice, usedBytes, totalScore };
}

function solveExactBranchAndBound(activeGroups, residualBudget, maxNodes = 250_000) {
  const M = activeGroups.length;
  // Order groups by descending best marginal slope so LP upper bound prunes aggressively
  const order = activeGroups.map((g, origIdx) => {
    let maxSlope = 0;
    for (let j = 1; j < g.opts.length; j++) {
      const s = g.opts[j].deltaScore / Math.max(1, g.opts[j].deltaBytes);
      if (s > maxSlope) maxSlope = s;
    }
    return { g, origIdx, maxSlope };
  });
  order.sort((a, b) => b.maxSlope - a.maxSlope);
  const orderedGroups = order.map((o) => o.g);

  // Pre-build global LP increments sorted by descending slope for fast O(K) fractional UB
  const allLpIncs = [];
  for (let i = 0; i < M; i++) {
    allLpIncs.push(...buildLpIncrements(i, orderedGroups[i].opts));
  }
  allLpIncs.sort((a, b) => b.slope - a.slope);

  // Warm-start lower bound with exact greedy+refine
  const warm = greedyAndRefine(orderedGroups, residualBudget);
  let bestScore = warm.totalScore;
  const bestChoice = Int32Array.from(warm.choice);
  const curChoice = new Int32Array(M);

  const lpUpperBound = (startIdx, remBudget, curScore) => {
    let ub = curScore;
    let rem = remBudget;
    for (let k = 0; k < allLpIncs.length; k++) {
      const inc = allLpIncs[k];
      if (inc.groupIdx < startIdx) continue;
      if (inc.db <= rem) {
        ub += inc.ds;
        rem -= inc.db;
        if (rem === 0) break;
      } else {
        ub += inc.slope * rem;
        break;
      }
    }
    return ub;
  };

  let nodes = 0;
  let aborted = false;

  const dfs = (idx, remBudget, curScore) => {
    if (aborted) return;
    if (++nodes > maxNodes) {
      aborted = true;
      return;
    }
    if (idx === M) {
      if (curScore > bestScore) {
        bestScore = curScore;
        bestChoice.set(curChoice);
      }
      return;
    }
    if (lpUpperBound(idx, remBudget, curScore) <= bestScore - 1e-11) {
      return;
    }

    const opts = orderedGroups[idx].opts;
    // Try highest-value feasible options first to tighten lower bound rapidly
    for (let j = opts.length - 1; j >= 0; j--) {
      const o = opts[j];
      if (o.deltaBytes > remBudget) continue;
      curChoice[idx] = j;
      dfs(idx + 1, remBudget - o.deltaBytes, curScore + o.deltaScore);
    }
  };

  dfs(0, residualBudget, 0);

  // Map best incumbent choice back to activeGroups' original indices (never discard incumbent!)
  const mapped = new Int32Array(M);
  for (let i = 0; i < M; i++) {
    mapped[order[i].origIdx] = bestChoice[i];
  }
  return { choice: mapped, totalScore: bestScore, provedOptimal: !aborted };
}

function buildParetoFrontier(groups, residualBudget, maxStates) {
  let frontier = [{ bytes: 0, score: 0, code: 0 }];
  let mult = 1;

  for (let gIdx = 0; gIdx < groups.length; gIdx++) {
    const opts = groups[gIdx].opts;
    const next = [];
    for (let s = 0; s < frontier.length; s++) {
      const base = frontier[s];
      for (let j = 0; j < opts.length; j++) {
        const nb = base.bytes + opts[j].deltaBytes;
        if (nb > residualBudget) break;
        next.push({
          bytes: nb,
          score: base.score + opts[j].deltaScore,
          code: base.code + j * mult,
        });
      }
    }
    mult *= opts.length;
    if (next.length > maxStates * 4) return null;
    next.sort((a, b) => (a.bytes - b.bytes) || (b.score - a.score));
    const pruned = [];
    for (let k = 0; k < next.length; k++) {
      const st = next[k];
      if (pruned.length > 0 && st.score <= pruned[pruned.length - 1].score) continue;
      pruned.push(st);
    }
    if (pruned.length > maxStates) return null;
    frontier = pruned;
  }
  return frontier;
}

function decodeMixedRadixChoice(code, groups, outChoice, startIdx) {
  let rem = code;
  for (let i = 0; i < groups.length; i++) {
    const base = groups[i].opts.length;
    outChoice[startIdx + i] = rem % base;
    rem = Math.floor(rem / base);
  }
}

function solveExactMeetInTheMiddle(activeGroups, residualBudget, maxHalfStates = 65_536) {
  const M = activeGroups.length;
  if (M < 2 || M > 22) return null;

  // Choose balanced split minimizing max(prodL, prodR) while ensuring mixed-radix code stays exact
  let bestSplit = Math.floor(M / 2);
  let bestMaxProd = Infinity;
  for (let split = 1; split < M; split++) {
    let pL = 1;
    let pR = 1;
    for (let i = 0; i < split; i++) pL *= activeGroups[i].opts.length;
    for (let i = split; i < M; i++) pR *= activeGroups[i].opts.length;
    const mp = Math.max(pL, pR);
    if (mp < bestMaxProd) {
      bestMaxProd = mp;
      bestSplit = split;
    }
  }
  if (bestMaxProd > Number.MAX_SAFE_INTEGER) return null;

  const leftGroups = activeGroups.slice(0, bestSplit);
  const rightGroups = activeGroups.slice(bestSplit);
  const leftF = buildParetoFrontier(leftGroups, residualBudget, maxHalfStates);
  if (!leftF) return null;
  const rightF = buildParetoFrontier(rightGroups, residualBudget, maxHalfStates);
  if (!rightF) return null;

  let bestScore = -Infinity;
  let bestBytes = Infinity;
  let bestL = 0;
  let bestR = 0;
  let j = rightF.length - 1;

  for (let i = 0; i < leftF.length; i++) {
    const l = leftF[i];
    while (j >= 0 && l.bytes + rightF[j].bytes > residualBudget) j--;
    if (j < 0) break;
    const r = rightF[j];
    const sc = l.score + r.score;
    const tb = l.bytes + r.bytes;
    if (sc > bestScore || (sc === bestScore && tb < bestBytes)) {
      bestScore = sc;
      bestBytes = tb;
      bestL = i;
      bestR = j;
    }
  }

  const choice = new Int32Array(M);
  decodeMixedRadixChoice(leftF[bestL].code, leftGroups, choice, 0);
  decodeMixedRadixChoice(rightF[bestR].code, rightGroups, choice, bestSplit);
  return { choice, totalScore: bestScore, provedOptimal: true };
}

function solveQuantizedDp(activeGroups, residualBudget) {
  const M = activeGroups.length;
  const maxStateBudget = 160_000;
  const maxBuckets = Math.max(64, Math.min(4000, Math.floor(maxStateBudget / Math.max(1, M))));
  const bucketBytes = Math.max(1, Math.ceil(residualBudget / maxBuckets));
  const W = Math.floor(residualBudget / bucketBytes);
  const stride = W + 1;

  let prev = new Float64Array(stride);
  let next = new Float64Array(stride);
  const backChoice = new Uint16Array(M * stride);
  const backWeight = new Int32Array(M * stride);
  prev.fill(-Infinity);
  prev[0] = 0;

  for (let i = 0; i < M; i++) {
    next.fill(-Infinity);
    const opts = activeGroups[i].opts;
    const rowOff = i * stride;

    // Precompute quantized upward weights (ceil guarantees sum(exactBytes) <= residualBudget!)
    const qWeights = new Int32Array(opts.length);
    for (let j = 0; j < opts.length; j++) {
      qWeights[j] = opts[j].deltaBytes === 0 ? 0 : Math.ceil(opts[j].deltaBytes / bucketBytes);
    }

    for (let w = 0; w <= W; w++) {
      const base = prev[w];
      if (base === -Infinity) continue;
      for (let j = 0; j < opts.length; j++) {
        const nw = w + qWeights[j];
        if (nw > W) break;
        const cand = base + opts[j].deltaScore;
        if (cand > next[nw]) {
          next[nw] = cand;
          backChoice[rowOff + nw] = j;
          backWeight[rowOff + nw] = w;
        }
      }
    }
    const tmp = prev;
    prev = next;
    next = tmp;
  }

  let bestW = 0;
  let bestVal = prev[0];
  for (let w = 1; w <= W; w++) {
    if (prev[w] > bestVal) {
      bestVal = prev[w];
      bestW = w;
    }
  }

  const dpChoice = new Int32Array(M);
  let curW = bestW;
  for (let i = M - 1; i >= 0; i--) {
    const idx = i * stride + curW;
    dpChoice[i] = backChoice[idx];
    curW = backWeight[idx];
  }

  // Refine DP solution using exact bytes and compare against pure greedy+refine
  const refinedDp = greedyAndRefine(activeGroups, residualBudget, dpChoice);
  const refinedGreedy = greedyAndRefine(activeGroups, residualBudget, null);
  return refinedDp.totalScore >= refinedGreedy.totalScore ? refinedDp : refinedGreedy;
}

function buildPlanResult({
  materials,
  chosenCandidates,
  reasons,
  allBestBytes,
  budgetBytes,
  priority,
  solver,
  optimalProved,
  feasible,
}) {
  let totalBytes = 0;
  let sumPsnr = 0;
  let cntPsnr = 0;
  let sumNrm = 0;
  let cntNrm = 0;
  let sumRgh = 0;
  let cntRgh = 0;
  let sumSsim = 0;
  let cntSsim = 0;
  let sumLpips = 0;
  let cntLpips = 0;
  const tierCounts = {};

  const selections = materials.map((mat, i) => {
    const c = chosenCandidates[i];
    totalBytes += c.bytes;
    tierCounts[c.tier] = (tierCounts[c.tier] || 0) + 1;
    if (c.psnr !== null) { sumPsnr += c.psnr; cntPsnr++; }
    if (c.normalErrDeg !== null) { sumNrm += c.normalErrDeg; cntNrm++; }
    if (c.roughnessMae !== null) { sumRgh += c.roughnessMae; cntRgh++; }
    if (c.msSsim !== null) { sumSsim += c.msSsim; cntSsim++; }
    if (c.lpips !== null) { sumLpips += c.lpips; cntLpips++; }
    return {
      id: mat.id,
      tier: c.tier,
      bytes: c.bytes,
      psnr: c.psnr,
      normalErrDeg: c.normalErrDeg,
      roughnessMae: c.roughnessMae,
      msSsim: c.msSsim,
      lpips: c.lpips,
      path: c.path,
      url: c.url,
      candidate: c,
      reason: reasons[i],
    };
  });

  const savedBytes = Math.max(0, allBestBytes - totalBytes);
  const savedPercent = allBestBytes > 0 ? roundTo((savedBytes / allBestBytes) * 100, 2) : 0;

  return {
    selections,
    totalBytes,
    totalMiB: roundTo(totalBytes / BYTES_PER_MIB, 4),
    budgetBytes,
    budgetMiB: roundTo(budgetBytes / BYTES_PER_MIB, 4),
    utilization: roundTo(totalBytes / budgetBytes, 6),
    feasible: feasible && totalBytes <= budgetBytes,
    overBudgetBytes: Math.max(0, totalBytes - budgetBytes),
    priority,
    solver,
    optimalProved: Boolean(optimalProved),
    summary: {
      materialCount: materials.length,
      meanPsnr: cntPsnr > 0 ? roundTo(sumPsnr / cntPsnr, 4) : null,
      meanNormalErrDeg: cntNrm > 0 ? roundTo(sumNrm / cntNrm, 4) : null,
      meanRoughnessMae: cntRgh > 0 ? roundTo(sumRgh / cntRgh, 6) : null,
      meanMsSsim: cntSsim > 0 ? roundTo(sumSsim / cntSsim, 6) : null,
      meanLpips: cntLpips > 0 ? roundTo(sumLpips / cntLpips, 6) : null,
      tierCounts,
    },
    savingsVsAllBest: {
      allBestBytes,
      allBestMiB: roundTo(allBestBytes / BYTES_PER_MIB, 4),
      savedBytes,
      savedMiB: roundTo(savedBytes / BYTES_PER_MIB, 4),
      savedPercent,
    },
  };
}

/**
 * Solve the optimal per-material Synth-6K tier allocation under a hard scene byte/MiB budget.
 */
export function optimiseMaterials(materialsInput, options) {
  const materials = normalizeMaterialsInput(materialsInput);
  const budgetBytes = resolveBudgetBytes(options);
  const priority = normalizePriority(options?.priority);
  const minAlbedoPSNR = parseOptionalConstraint(options?.minAlbedoPSNR, 'minAlbedoPSNR', { min: 0 });
  const maxNormalError = parseOptionalConstraint(options?.maxNormalError, 'maxNormalError', { min: 0, max: 180 });
  const preserveTypography = options?.preserveTypography !== undefined ? Boolean(options.preserveTypography) : true;
  const allowStochastic = Boolean(options?.allowStochastic ?? false);
  const infeasiblePolicy = options?.infeasiblePolicy ?? 'error';
  if (infeasiblePolicy !== 'error' && infeasiblePolicy !== 'best-effort') {
    throw new S6kPlannerError(
      `Invalid infeasiblePolicy "${infeasiblePolicy}": expected 'error' | 'best-effort'`,
      { code: 'INVALID_INPUT' },
    );
  }

  // 1. Filter eligible candidates per material & track baseline "all-best" bytes
  let allBestBytes = 0;
  let constraintsViolated = false;
  const perMatState = [];

  for (const mat of materials) {
    const { typo, tierEligible, metricEligible } = filterMaterialCandidates(mat, {
      allowStochastic,
      preserveTypography,
      minAlbedoPSNR,
      maxNormalError,
    });

    if (tierEligible.length === 0) {
      throw new S6kPlannerError(
        `Material "${mat.id}" has no eligible tier candidates under preserveTypography=${preserveTypography}, allowStochastic=${allowStochastic}`,
        { code: 'NO_ELIGIBLE_CANDIDATES', materialId: mat.id },
      );
    }

    // All-best reference = highest-quality tier-eligible candidate (ties broken by larger bytes)
    let bestRef = tierEligible[0];
    let bestRefQ = balancedQualityScore(bestRef);
    for (let j = 1; j < tierEligible.length; j++) {
      const q = balancedQualityScore(tierEligible[j]);
      if (q > bestRefQ || (q === bestRefQ && tierEligible[j].bytes > bestRef.bytes)) {
        bestRef = tierEligible[j];
        bestRefQ = q;
      }
    }
    allBestBytes += bestRef.bytes;

    let pool = metricEligible;
    if (pool.length === 0) {
      if (infeasiblePolicy === 'error') {
        throw new S6kPlannerError(
          `Material "${mat.id}" has no candidates meeting constraints (minAlbedoPSNR=${minAlbedoPSNR}, maxNormalError=${maxNormalError})`,
          { code: 'NO_ELIGIBLE_CANDIDATES', materialId: mat.id },
        );
      }
      // Best-effort fallback: pick candidates with minimum constraint violation
      constraintsViolated = true;
      let minViol = Infinity;
      for (const c of tierEligible) {
        const v = metricConstraintViolation(c, minAlbedoPSNR, maxNormalError);
        if (v < minViol) minViol = v;
      }
      pool = tierEligible.filter((c) => Math.abs(metricConstraintViolation(c, minAlbedoPSNR, maxNormalError) - minViol) <= 1e-9);
    }

    perMatState.push({ mat, typo, pool });
  }

  // 2. Apply preserveTypography preference on typography / borderClamp materials:
  //    If pinning all typography materials to ntc / ntc-4k is feasible within budget, pin them;
  //    otherwise keep blueprint as fallback with a strong bonus for ntc / ntc-4k.
  let minBytesWithTypoPinned = 0;
  let hasTypoPin = false;
  for (const st of perMatState) {
    const hiPrec = (preserveTypography && st.typo)
      ? st.pool.filter((c) => HIGH_PRECISION_TIERS.has(c.tier))
      : [];
    st.hiPrecPool = hiPrec;
    const usePool = hiPrec.length > 0 ? hiPrec : st.pool;
    if (hiPrec.length > 0) hasTypoPin = true;
    let lo = Infinity;
    for (const c of usePool) if (c.bytes < lo) lo = c.bytes;
    minBytesWithTypoPinned += lo;
  }

  const pinTypography = hasTypoPin && minBytesWithTypoPinned <= budgetBytes;
  for (const st of perMatState) {
    st.activePool = (pinTypography && st.hiPrecPool.length > 0) ? st.hiPrecPool : st.pool;
    st.typoSoftBonus = (!pinTypography && preserveTypography && st.typo && st.hiPrecPool.length > 0);
  }

  // 3. Check exact budget feasibility
  let minAchievableBytes = 0;
  for (const st of perMatState) {
    let lo = Infinity;
    for (const c of st.activePool) if (c.bytes < lo) lo = c.bytes;
    minAchievableBytes += lo;
  }

  if (minAchievableBytes > budgetBytes) {
    if (infeasiblePolicy === 'error') {
      throw new S6kPlannerError(
        `Budget ${fmtMiB(budgetBytes)} (${budgetBytes} B) is infeasible: minimum achievable size is ${fmtMiB(minAchievableBytes)} (${minAchievableBytes} B) across ${materials.length} materials.`,
        { code: 'INFEASIBLE_BUDGET', budgetBytes, minAchievableBytes },
      );
    }
    // Best-effort: choose minimum-byte eligible candidate for each material (tie-break by best quality)
    const chosen = perMatState.map((st) => {
      let pick = st.activePool[0];
      let pickQ = balancedQualityScore(pick);
      for (let j = 1; j < st.activePool.length; j++) {
        const c = st.activePool[j];
        const q = balancedQualityScore(c);
        if (c.bytes < pick.bytes || (c.bytes === pick.bytes && q > pickQ)) {
          pick = c;
          pickQ = q;
        }
      }
      return pick;
    });
    const reasons = perMatState.map((st, i) => `best-effort minimum size (${chosen[i].tier})`);
    return buildPlanResult({
      materials,
      chosenCandidates: chosen,
      reasons,
      allBestBytes,
      budgetBytes,
      priority,
      solver: 'best-effort',
      optimalProved: false,
      feasible: false,
    });
  }

  // 4. Priority 'size': exact O(N) minimum-byte selection (tie-breaking by balanced quality)
  if (priority === 'size') {
    const chosen = perMatState.map((st) => {
      let pick = st.activePool[0];
      let pickQ = balancedQualityScore(pick);
      for (let j = 1; j < st.activePool.length; j++) {
        const c = st.activePool[j];
        const q = balancedQualityScore(c);
        if (c.bytes < pick.bytes || (c.bytes === pick.bytes && q > pickQ)) {
          pick = c;
          pickQ = q;
        }
      }
      return pick;
    });
    const reasons = perMatState.map((st, i) => (
      pinTypography && st.hiPrecPool.length > 0
        ? `typography-preferred (${chosen[i].tier})`
        : `minimum size (${chosen[i].tier})`
    ));
    return buildPlanResult({
      materials,
      chosenCandidates: chosen,
      reasons,
      allBestBytes,
      budgetBytes,
      priority,
      solver: 'size-min',
      optimalProved: true,
      feasible: !constraintsViolated,
    });
  }

  // 5. Build scored, dominance-pruned MCKP groups
  const chosenCandidates = new Array(materials.length);
  const reasons = new Array(materials.length);
  const activeGroups = [];
  let baseBytesSum = 0;

  for (let i = 0; i < materials.length; i++) {
    const st = perMatState[i];
    const scored = st.activePool.map((c) => {
      const bonus = (st.typoSoftBonus && HIGH_PRECISION_TIERS.has(c.tier)) ? 1000 : 0;
      return { candidate: c, bytes: c.bytes, score: candidateObjectiveScore(c, priority, bonus) };
    });
    const pruned = pruneDominatedOptions(scored);
    const base = pruned[0];
    baseBytesSum += base.bytes;

    if (pruned.length === 1) {
      chosenCandidates[i] = base.candidate;
      reasons[i] = (pinTypography && st.hiPrecPool.length > 0)
        ? `typography-preferred (${base.candidate.tier})`
        : `only eligible non-dominated tier (${base.candidate.tier})`;
    } else {
      const opts = pruned.map((o) => ({
        candidate: o.candidate,
        deltaBytes: o.bytes - base.bytes,
        deltaScore: o.score - base.score,
      }));
      activeGroups.push({ matIdx: i, st, opts });
    }
  }

  const residualBudget = budgetBytes - baseBytesSum;

  // Filter out options in activeGroups that exceed total residualBudget on their own
  const prunedActive = [];
  for (const g of activeGroups) {
    const feasibleOpts = g.opts.filter((o) => o.deltaBytes <= residualBudget);
    if (feasibleOpts.length === 1) {
      const c = feasibleOpts[0].candidate;
      chosenCandidates[g.matIdx] = c;
      reasons[g.matIdx] = `budget-constrained (${c.tier})`;
    } else {
      prunedActive.push({ matIdx: g.matIdx, st: g.st, opts: feasibleOpts });
    }
  }

  // Trivial check: if taking the highest-score option for EVERY active group fits in residualBudget
  let maxDeltaSum = 0;
  for (const g of prunedActive) {
    maxDeltaSum += g.opts[g.opts.length - 1].deltaBytes;
  }

  let solverName = 'trivial';
  let optimalProved = true;
  if (prunedActive.length === 0) {
    solverName = 'trivial';
    optimalProved = true;
  } else if (maxDeltaSum <= residualBudget) {
    solverName = 'trivial';
    optimalProved = true;
    for (const g of prunedActive) {
      const c = g.opts[g.opts.length - 1].candidate;
      chosenCandidates[g.matIdx] = c;
      reasons[g.matIdx] = (pinTypography && g.st.hiPrecPool.length > 0)
        ? `typography-preferred (${c.tier})`
        : `unconstrained optimal (${priority})`;
    }
  } else {
    let solved = null;
    let bnbIncumbent = null;
    if (prunedActive.length <= 24) {
      bnbIncumbent = solveExactBranchAndBound(prunedActive, residualBudget);
      if (bnbIncumbent.provedOptimal) {
        solved = bnbIncumbent;
        solverName = 'exact-bnb';
        optimalProved = true;
      }
    }
    if (!solved && prunedActive.length <= 22) {
      const mitm = solveExactMeetInTheMiddle(prunedActive, residualBudget);
      if (mitm) {
        solved = mitm;
        solverName = 'exact-mitm';
        optimalProved = true;
      }
    }
    if (!solved) {
      const dp = solveQuantizedDp(prunedActive, residualBudget);
      solved = (bnbIncumbent && bnbIncumbent.totalScore > dp.totalScore) ? bnbIncumbent : dp;
      solverName = 'dp-refined';
      optimalProved = false;
    }
    const reasonLabel = optimalProved ? `optimal (${priority})` : `best found (${priority})`;
    for (let i = 0; i < prunedActive.length; i++) {
      const g = prunedActive[i];
      const c = g.opts[solved.choice[i]].candidate;
      chosenCandidates[g.matIdx] = c;
      reasons[g.matIdx] = (pinTypography && g.st.hiPrecPool.length > 0)
        ? `typography-preferred (${c.tier})`
        : reasonLabel;
    }
  }

  return buildPlanResult({
    materials,
    chosenCandidates,
    reasons,
    allBestBytes,
    budgetBytes,
    priority,
    solver: solverName,
    optimalProved,
    feasible: !constraintsViolated,
  });
}

export const optimizeMaterials = optimiseMaterials;
