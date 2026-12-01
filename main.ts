// Token Radar v4 ("radar-4") entrypoint: sealed snapshot in, fitted board
// and dashboard out. Run it from the repository root:
//
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input <kit>/input/snapshot.json
//
// The program fits its own model from the snapshot on every run (log-log
// OLS on the live-token peers, shrunk category residuals, a Weibull
// current-status fit for launch odds), validates the fit held-out, and
// refuses to ship when the fit does not beat a flat TVL-multiple baseline.
// It writes board.json and data.js, copies dashboard/ and screenshots/,
// injects the fitted numbers into the dashboard copy, writes the integrity
// report as dashboard/attribution.json, and writes dossier.json LAST with
// the vendored make.fun library, so the scorer can rebuild it byte for byte.

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { boardIssue, buildRadar, dataScript, parseSnapshot } from './lib/model.ts';
import type { Radar } from './lib/model.ts';
import { buildIntegrity } from './lib/attribution.ts';
import { buildDossier } from './vendor/makefun-board.ts';

const here = fileURLToPath(new URL('.', import.meta.url));
const TEXT_MAX_BYTES = 65_536;
const IMAGE_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;

function fail(message: string): never {
  process.stderr.write(`token radar v4: ${message}\n`);
  process.exit(1);
}

/** Read --name value | --name=value | fallback, in argument order. */
function flag(name: string, fallback: string): string {
  const args = process.argv.slice(2);
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === `--${name}` && i + 1 < args.length) return args[i + 1];
    if (a.startsWith(`--${name}=`)) return a.slice(name.length + 3);
  }
  return fallback;
}

function money(n: number): string {
  if (n >= 1_000_000_000) return `$${(n / 1_000_000_000).toFixed(2)}B`;
  if (n >= 1_000_000) return `$${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `$${(n / 1_000).toFixed(1)}K`;
  return `$${Math.round(n).toLocaleString('en-US')}`;
}

const inputFlag = flag('input', '/input');
const inputFile = inputFlag.endsWith('.json') ? inputFlag : join(inputFlag, 'snapshot.json');
if (!existsSync(inputFile)) {
  fail(`no snapshot at ${inputFile}: pass --input <snapshot.json|directory> or mount the sealed /input`);
}
const outDir = flag('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');

const snapshot = parseSnapshot(readFileSync(inputFile, 'utf8'));
const radar: Radar = buildRadar(snapshot);

// ---- the fit gate: a fitted model that cannot beat a flat multiple held-out
// is not shipped. A polish pass on a failed fit would be the same coin flip
// as v3, so the run refuses instead.
const v = radar.validation;
const gateChecks: [boolean, string][] = [
  [v.split1.fitted < v.split1.flat, `held-out split 1: fitted log-RMSE ${v.split1.fitted.toFixed(4)} did not beat flat ${v.split1.flat.toFixed(4)}`],
  [v.split2.fitted < v.split2.flat, `held-out split 2: fitted log-RMSE ${v.split2.fitted.toFixed(4)} did not beat flat ${v.split2.flat.toFixed(4)}`],
  [v.walkForward.fitted < v.walkForward.flat, `walk-forward: fitted log-RMSE ${v.walkForward.fitted.toFixed(4)} did not beat flat ${v.walkForward.flat.toFixed(4)}`],
  [radar.odds.shapeK > 0.2 && radar.odds.shapeK < 1.5, `launch-odds shape k=${radar.odds.shapeK.toFixed(3)} outside (0.2, 1.5)`],
  [radar.odds.lambdaYears > 3 && radar.odds.lambdaYears < 80, `launch-odds scale lambda=${radar.odds.lambdaYears.toFixed(2)}y outside (3, 80)`],
  [radar.fit.beta > 0 && radar.fit.beta < 1, `log-log slope beta=${radar.fit.beta.toFixed(3)} outside (0, 1)`],
];
for (const [ok, why] of gateChecks) if (!ok) fail(`fit gate failed: ${why}`);

const issue = boardIssue(radar.rows, snapshot);
if (issue !== null) fail(`the model wrote a board the gate refuses: ${issue}`);
// A board whose top ranks are already-traded products is not a launch radar.
const topLive = radar.rows.slice(0, 5).filter((r) => radar.liveRows.some((l) => l.slug === r.slug));
if (topLive.length > 0) fail(`live-token protocols in the top 5: ${topLive.map((r) => r.name).join(', ')}`);

mkdirSync(outDir, { recursive: true });
const boardText = `${JSON.stringify({ rows: radar.rows })}\n`;
if (Buffer.byteLength(boardText, 'utf8') > 8 * 1024 * 1024) {
  fail(`board.json is ${Buffer.byteLength(boardText, 'utf8')} bytes, over the 8 MiB the gate allows`);
}
writeFileSync(join(outDir, 'board.json'), boardText);
writeFileSync(join(outDir, 'data.js'), dataScript(radar));

function copyDir(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  const names: string[] = [];
  for (const name of readdirSync(from).sort()) {
    if (name.startsWith('.')) continue;
    const path = join(from, name);
    if (!statSync(path).isFile()) continue;
    copyFileSync(path, join(to, name));
    names.push(name);
  }
  return names;
}

const dashFiles = copyDir(join(here, 'dashboard'), join(outDir, 'dashboard'));
const shotFiles = copyDir(join(here, 'screenshots'), join(outDir, 'screenshots'));
if (shotFiles.length < 3) fail(`screenshots/ holds ${shotFiles.length} image(s): hand in 3, the board, a detail view and a filtered view`);
for (const name of shotFiles) {
  if (!IMAGE_NAME.test(name)) fail(`screenshots/${name}: a name is letters, digits and . _ -, 1 to 128 characters`);
}

// ---- fitted numbers into the dashboard copy --------------------------------
// The judge reads the dashboard's source text, not lib/model.ts, so the fit
// and its validation travel in the page itself: index.html carries tokens
// that this program replaces with the run's fitted numbers, and the
// integrity report carries the full tables. An unreplaced token refuses the
// run rather than shipping a page that claims numbers it never computed.
const fwd = (age: number): number => {
  const surv = (a: number): number => Math.exp(-((Math.max(a, 0.01) / radar.odds.lambdaYears) ** radar.odds.shapeK));
  return 1 - surv(age + 1) / surv(age);
};
const top = radar.rows[0];
const tokens: Record<string, string> = {
  ALPHA: radar.fit.alpha.toFixed(3),
  BETA: radar.fit.beta.toFixed(3),
  SIGMA: radar.fit.sigma.toFixed(3),
  R2: radar.fit.r2.toFixed(3),
  N_LIVE: String(radar.fit.nLive),
  MED_ABS_ERR: radar.fit.medAbsErr.toFixed(3),
  S1_FLAT: radar.validation.split1.flat.toFixed(3),
  S1_FIT: radar.validation.split1.fitted.toFixed(3),
  S2_FLAT: radar.validation.split2.flat.toFixed(3),
  S2_FIT: radar.validation.split2.fitted.toFixed(3),
  WF_FLAT: radar.validation.walkForward.flat.toFixed(3),
  WF_FIT: radar.validation.walkForward.fitted.toFixed(3),
  NOISE_FLAT: radar.validation.noise.flat.toFixed(3),
  NOISE_FIT: radar.validation.noise.fitted.toFixed(3),
  LAM: radar.odds.lambdaYears.toFixed(2),
  K_SHAPE: radar.odds.shapeK.toFixed(3),
  N_AGED: String(radar.odds.nAged),
  FWD_025: (fwd(0.25) * 100).toFixed(1),
  FWD_1: (fwd(1) * 100).toFixed(1),
  FWD_4: (fwd(4) * 100).toFixed(1),
  N_RANKED: String(radar.rows.length),
  N_FARM: String(radar.verdictCounts.FARM + radar.verdictCounts['FARM SMALL']),
  N_FARM_ONLY: String(radar.verdictCounts.FARM),
  N_SMALL: String(radar.verdictCounts['FARM SMALL']),
  N_SKIP: String(radar.verdictCounts.SKIP),
  N_SETASIDE: String(radar.setAsideExcluded.length + radar.setAsideTokenRecorded.length + radar.deadRows.length),
  N_TOTAL: String(snapshot.protocols.length),
  TOT_IMPLIED: money(radar.totals.rankedImpliedUsd),
  TOT_EV: money(radar.totals.rankedExpectedUsd),
  TOT_LIVE_MCAP: money(radar.totals.liveMcapUsd),
  TOP1_NAME: top.name,
  TOP1_EV: money(top.expected_usd),
  TOP1_IMP: money(top.implied_usd),
  TOP1_ODDS: (top.odds_12m * 100).toFixed(1),
  GAMMA: radar.growthDropped.gamma.toFixed(2),
  T_GAMMA: radar.growthDropped.tStat.toFixed(2),
  DELTA: radar.ageDropped.delta.toFixed(3),
  T_DELTA: radar.ageDropped.tStat.toFixed(2),
  MEAN_AGE: radar.meanAge.toFixed(2),
  AS_OF: radar.asOf,
};
const indexPath = join(outDir, 'dashboard', 'index.html');
let indexText = readFileSync(indexPath, 'utf8');
for (const [key, value] of Object.entries(tokens)) indexText = indexText.replaceAll(`{{${key}}}`, value);
const leftover = indexText.match(/\{\{[A-Z0-9_]+\}\}/);
if (leftover) fail(`index.html still carries an unfilled token: ${leftover[0]}`);
writeFileSync(indexPath, indexText);

// The integrity report goes in beside the page so the dossier shows it whole.
const integrity = buildIntegrity(snapshot, radar);
writeFileSync(join(outDir, 'dashboard', 'attribution.json'), `${JSON.stringify(integrity, null, 1)}\n`);
if (integrity.watchlist.covered !== snapshot.watchlist.length) {
  fail(`integrity report covers ${integrity.watchlist.covered} of ${snapshot.watchlist.length} watched protocols`);
}

// Dossier last: the scorer rebuilds it from this /output and compares bytes.
writeFileSync(
  join(outDir, 'dossier.json'),
  buildDossier(outDir, { text_max_bytes: TEXT_MAX_BYTES, screenshots: { max: 4, max_bytes: 524_288 }, dashboard: { max_files: 400, max_bytes: 4_194_304 } }),
);

process.stdout.write(
  `token radar v4: ${snapshot.protocols.length} protocols, ${snapshot.watchlist.length} on the watchlist, ${radar.rows.length} ranked rows (${radar.verdictCounts.FARM} FARM, ${radar.verdictCounts['FARM SMALL']} FARM SMALL, ${radar.verdictCounts.SKIP} SKIP)\n` +
    `token radar v4: fit log(mcap) = ${radar.fit.alpha.toFixed(3)} + ${radar.fit.beta.toFixed(3)}·log(TVL), R2 ${radar.fit.r2.toFixed(3)}, sigma ${radar.fit.sigma.toFixed(3)} on ${radar.fit.nLive} live peers\n` +
    `token radar v4: held-out log-RMSE fitted vs flat — split1 ${v.split1.fitted.toFixed(3)} vs ${v.split1.flat.toFixed(3)}, split2 ${v.split2.fitted.toFixed(3)} vs ${v.split2.flat.toFixed(3)}, walk-forward ${v.walkForward.fitted.toFixed(3)} vs ${v.walkForward.flat.toFixed(3)}, noise ${v.noise.fitted.toFixed(3)} vs ${v.noise.flat.toFixed(3)}\n` +
    `token radar v4: odds Weibull lambda ${radar.odds.lambdaYears.toFixed(2)}y shape ${radar.odds.shapeK.toFixed(3)}; top rank ${top.name} EV ${money(top.expected_usd)}\n` +
    `token radar v4: wrote ${join(outDir, 'board.json')}, ${join(outDir, 'data.js')}, ${join(outDir, 'dashboard')} (${dashFiles.length} files), ${join(outDir, 'screenshots')} (${shotFiles.length} images) and ${join(outDir, 'dossier.json')}\n`,
);
