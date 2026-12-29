#!/usr/bin/env node
// Synth-6K v6.2 Adaptive Scene Pack Budget Optimizer CLI (tools/s6k-optimize-pack.mjs)
// Selects the optimal per-material Synth-6K tier (Blueprint / NTC / NTC-4K / Classic / Ultra)
// to maximize perceptual PBR quality within a hard scene byte/MiB budget.

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  S6kPlannerError,
  candidatesFromBenchmarkJson,
  estimateBudgetBounds,
  optimiseMaterials,
} from '../src/s6k-pack-planner.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_INPUT = path.join(ROOT, 'evidence', 'benchmark-vs-codecs.json');

const HELP_TEXT = `Usage: node tools/s6k-optimize-pack.mjs [options]

Options:
  --input <file.json>            Benchmark JSON or material manifest (default: evidence/benchmark-vs-codecs.json)
  --budget-mb <num>              Hard total budget in MiB (1 MiB = 1,048,576 B)
  --budget-bytes <num>           Hard total budget in exact bytes
  --priority <mode>              balanced | colour | color | normals | size (default: balanced)
  --min-psnr <num>               Hard per-material minimum Albedo PSNR (dB)
  --max-normal <deg>             Hard per-material maximum normal angular error (deg)
  --tiers <list>                 Comma-separated tiers (e.g. blueprint,ntc or blueprint,ntc,ntc-4k)
  --allow-stochastic             Permit Tier 1 stochastic synthesis (classic/ultra) on all non-typography materials
  --no-preserve-typography       Disable typography/borderClamp protection
  --best-effort                  Fall back to minimum-size allocation instead of failing if budget is infeasible
  --out <manifest.json>          Write a clean scene pack manifest JSON
  --json                         Print machine-readable JSON output to stdout
  -h, --help                     Show this help message
`;

export function parseCliArgs(argv) {
  const opts = {
    input: DEFAULT_INPUT,
    budgetMiB: null,
    budgetBytes: null,
    priority: 'balanced',
    minAlbedoPSNR: null,
    maxNormalError: null,
    tiers: null,
    allowStochastic: false,
    preserveTypography: true,
    infeasiblePolicy: 'error',
    out: null,
    json: false,
    help: false,
  };

  const parseNumFlag = (flag, raw) => {
    const trimmed = String(raw).trim();
    if (trimmed.length === 0) {
      throw new Error(`Invalid empty numeric value for ${flag}`);
    }
    const n = Number(trimmed);
    if (!Number.isFinite(n)) {
      throw new Error(`Invalid numeric value for ${flag}: "${raw}"`);
    }
    return n;
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const next = () => {
      if (i + 1 >= argv.length) throw new Error(`Missing value for flag ${arg}`);
      return argv[++i];
    };
    if (arg === '-h' || arg === '--help') {
      opts.help = true;
    } else if (arg === '--input' || arg === '-i') {
      opts.input = next();
    } else if (arg === '--budget-mb' || arg === '--budget-mib') {
      opts.budgetMiB = parseNumFlag(arg, next());
    } else if (arg === '--budget-bytes') {
      opts.budgetBytes = parseNumFlag(arg, next());
    } else if (arg === '--priority' || arg === '-p') {
      opts.priority = next();
    } else if (arg === '--min-psnr') {
      opts.minAlbedoPSNR = parseNumFlag(arg, next());
    } else if (arg === '--max-normal') {
      opts.maxNormalError = parseNumFlag(arg, next());
    } else if (arg === '--tiers') {
      opts.tiers = next().split(',').map((s) => s.trim()).filter(Boolean);
    } else if (arg === '--allow-stochastic') {
      opts.allowStochastic = true;
    } else if (arg === '--no-preserve-typography') {
      opts.preserveTypography = false;
    } else if (arg === '--best-effort') {
      opts.infeasiblePolicy = 'best-effort';
    } else if (arg === '--out' || arg === '-o') {
      opts.out = next();
    } else if (arg === '--json') {
      opts.json = true;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return opts;
}

function fmtOpt(v, digits, suffix = '') {
  return (typeof v === 'number' && Number.isFinite(v)) ? `${v.toFixed(digits)}${suffix}` : '-';
}

export function formatPlanTable(plan, inputLabel) {
  const lines = [];
  const header = `Synth-6K Adaptive Pack Plan (${plan.priority}, solver=${plan.solver})`;
  lines.push(header);
  lines.push(`Input: ${inputLabel}`);
  lines.push(
    `Budget: ${plan.budgetMiB.toFixed(2)} MiB (${plan.budgetBytes.toLocaleString('en-US')} B) | `
    + `Selected: ${plan.totalMiB.toFixed(2)} MiB (${plan.totalBytes.toLocaleString('en-US')} B, `
    + `${(plan.utilization * 100).toFixed(1)}% utilized)`,
  );
  lines.push('');

  const sum = plan.summary;
  const tierSummary = Object.entries(sum.tierCounts).map(([t, c]) => `${c} ${t}`).join(' + ');
  const matColW = Math.max(20, ...plan.selections.map((s) => s.id.length), `MEAN (${sum.materialCount} mats)`.length);
  const tierColW = Math.max(10, ...plan.selections.map((s) => s.tier.length), tierSummary.length);

  const cols = [
    ['Material', matColW, 'left'],
    ['Tier', tierColW, 'left'],
    ['Size (KiB)', 10, 'right'],
    ['PSNR (dB)', 10, 'right'],
    ['Normal', 9, 'right'],
    ['Rough MAE', 10, 'right'],
    ['MS-SSIM', 9, 'right'],
    ['LPIPS', 8, 'right'],
  ];
  const pad = (str, w, align) => (align === 'right' ? String(str).padStart(w) : String(str).padEnd(w));
  lines.push(cols.map(([h, w, a]) => pad(h, w, a)).join('  '));
  lines.push(cols.map(([, w]) => '-'.repeat(w)).join('  '));

  for (const s of plan.selections) {
    const row = [
      s.id,
      s.tier,
      (s.bytes / 1024).toFixed(1),
      fmtOpt(s.psnr, 2),
      fmtOpt(s.normalErrDeg, 2, '°'),
      fmtOpt(s.roughnessMae, 4),
      fmtOpt(s.msSsim, 4),
      fmtOpt(s.lpips, 4),
    ];
    lines.push(cols.map(([, w, a], idx) => pad(row[idx], w, a)).join('  '));
  }

  lines.push(cols.map(([, w]) => '-'.repeat(w)).join('  '));
  const meanRow = [
    `MEAN (${sum.materialCount} mats)`,
    tierSummary,
    (plan.totalBytes / 1024).toFixed(1),
    fmtOpt(sum.meanPsnr, 2),
    fmtOpt(sum.meanNormalErrDeg, 2, '°'),
    fmtOpt(sum.meanRoughnessMae, 4),
    fmtOpt(sum.meanMsSsim, 4),
    fmtOpt(sum.meanLpips, 4),
  ];
  lines.push(cols.map(([, w, a], idx) => pad(meanRow[idx], w, a)).join('  '));
  lines.push('');
  lines.push(
    `Savings vs all-best (${plan.savingsVsAllBest.allBestMiB.toFixed(2)} MiB): `
    + `${plan.savingsVsAllBest.savedMiB.toFixed(2)} MiB saved (${plan.savingsVsAllBest.savedPercent.toFixed(2)}%)`,
  );
  if (!plan.feasible) {
    lines.push(`WARNING: Best-effort plan exceeds budget by ${plan.overBudgetBytes.toLocaleString('en-US')} B.`);
  }
  return lines.join('\n');
}

export function runOptimizePackCli(argv, { writeStdout = (s) => process.stdout.write(`${s}\n`) } = {}) {
  const opts = parseCliArgs(argv);
  if (opts.help) {
    writeStdout(HELP_TEXT.trimEnd());
    return null;
  }

  const inputPath = path.resolve(opts.input);
  const rawJson = JSON.parse(readFileSync(inputPath, 'utf8'));
  const materials = candidatesFromBenchmarkJson(rawJson, opts.tiers);

  // If user explicitly asked for classic/ultra via --tiers, permit stochastic automatically
  const requestedStochastic = Array.isArray(opts.tiers)
    && opts.tiers.some((t) => /^(?:s6k_)?(?:classic|ultra)$/i.test(t));
  const allowStochastic = opts.allowStochastic || requestedStochastic;

  const plannerOpts = {
    priority: opts.priority,
    preserveTypography: opts.preserveTypography,
    allowStochastic,
    infeasiblePolicy: opts.infeasiblePolicy,
  };
  if (opts.budgetBytes !== null) plannerOpts.budgetBytes = opts.budgetBytes;
  else if (opts.budgetMiB !== null) plannerOpts.budgetMiB = opts.budgetMiB;
  if (opts.minAlbedoPSNR !== null) plannerOpts.minAlbedoPSNR = opts.minAlbedoPSNR;
  if (opts.maxNormalError !== null) plannerOpts.maxNormalError = opts.maxNormalError;

  if (plannerOpts.budgetBytes === undefined && plannerOpts.budgetMiB === undefined) {
    const bounds = estimateBudgetBounds(materials, plannerOpts);
    throw new S6kPlannerError(
      `Missing --budget-mb or --budget-bytes. Achievable range for ${bounds.materialCount} materials: `
      + `${bounds.minMiB.toFixed(2)} MiB (${bounds.minBytes} B) .. ${bounds.maxMiB.toFixed(2)} MiB (${bounds.maxBytes} B).`,
      { code: 'INVALID_BUDGET', minAchievableBytes: bounds.minBytes },
    );
  }

  const plan = optimiseMaterials(materials, plannerOpts);

  const manifest = {
    schema: 'synth-6k/pack-manifest@1',
    generatedAt: new Date().toISOString(),
    input: path.relative(process.cwd(), inputPath).replace(/\\/g, '/'),
    options: {
      budgetBytes: plan.budgetBytes,
      budgetMiB: plan.budgetMiB,
      priority: plan.priority,
      minAlbedoPSNR: opts.minAlbedoPSNR,
      maxNormalError: opts.maxNormalError,
      tiers: opts.tiers,
      preserveTypography: opts.preserveTypography,
      allowStochastic,
      infeasiblePolicy: opts.infeasiblePolicy,
    },
    totalBytes: plan.totalBytes,
    totalMiB: plan.totalMiB,
    budgetBytes: plan.budgetBytes,
    budgetMiB: plan.budgetMiB,
    utilization: plan.utilization,
    feasible: plan.feasible,
    overBudgetBytes: plan.overBudgetBytes,
    solver: plan.solver,
    summary: plan.summary,
    savingsVsAllBest: plan.savingsVsAllBest,
    selections: plan.selections.map(({ candidate: _c, ...rest }) => rest),
  };

  if (opts.out) {
    const outPath = path.resolve(opts.out);
    mkdirSync(path.dirname(outPath), { recursive: true });
    writeFileSync(outPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
  }

  if (opts.json) {
    writeStdout(JSON.stringify(manifest, null, 2));
  } else {
    writeStdout(formatPlanTable(plan, manifest.input));
    if (opts.out) {
      writeStdout(`\nManifest written to: ${opts.out}`);
    }
  }

  return manifest;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    runOptimizePackCli(process.argv.slice(2));
  } catch (err) {
    process.stderr.write(`s6k-optimize-pack error: ${err?.message || String(err)}\n`);
    process.exitCode = 1;
  }
}
