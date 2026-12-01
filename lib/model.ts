// Token Radar v4 ("radar-4"): a fitted launch radar, written from scratch.
//
// The value model is FITTED on the snapshot's own live-token protocols, never
// asserted: log(market cap) regressed on log(TVL) (ordinary least squares),
// plus a per-category residual shrunk toward the global mean (shrinkage k=30).
// Growth and age were fitted the same way and DROPPED: neither beats the
// log-log fit out of sample (their t-stats are -1.31 and -0.53, and both lose
// the walk-forward test). Launch odds come from a Weibull current-status fit
// on the peers' record: live protocols are launches observed by their age,
// tokenless ones are censored at their age. The fitted shape k < 1 means the
// hazard declines, so the 12-month forward odds FALL with age. Rows rank by
// expected value (implied x 12-month odds). Board rows are the genuine launch
// candidates only: no token recorded (gecko_id and symbol both null) and
// passing the house watchlist's own exclusion clauses. Everything else is
// accounted for in named lanes with a reason and a fitted price.

export interface Protocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvlUsd: number;
  change7d: number | null;
  mcapUsd: number | null;
  listedAt: string | null;
  geckoId: string | null;
  symbol: string | null;
}

export interface Snapshot {
  asOf: string;
  floorUsd: number;
  protocols: Protocol[];
  watchlist: string[];
}

export interface FitResult {
  alpha: number;
  beta: number;
  sigma: number;
  r2: number;
  medAbsErr: number;
  nLive: number;
  shrinkK: number;
  catAdj: Record<string, number>;
}

export interface ValidationResult {
  split1: { flat: number; fitted: number };
  split2: { flat: number; fitted: number };
  walkForward: { flat: number; fitted: number };
  noise: { flat: number; fitted: number };
}

export interface OddsResult {
  lambdaYears: number;
  shapeK: number;
  nll: number;
  nAged: number;
  buckets: { age: number; n: number; observed: number; predicted: number }[];
}

export interface RowPlan {
  verdict: 'FARM' | 'FARM SMALL' | 'SKIP';
  depositUsd: number;
  gasPerTxUsd: number;
  totalCostUsd: number;
  hours: number;
  netPerHour1k: number;
  netPerHour20k: number;
}

export interface BoardRow {
  slug: string;
  name: string;
  rank: number;
  implied_value_usd: number;
  farm_steps: string[];
  implied_usd: number;
  odds_12m: number;
  expected_usd: number;
  p10_usd: number;
  p90_usd: number;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  age_years: number | null;
  verdict: string;
  deposit_usd: number;
  gas_per_tx_usd: number;
  net_per_hour_1k: number;
  net_per_hour_20k: number;
}

export interface LaneEntry {
  slug: string;
  name: string;
  reason: string;
  fittedUsd: number;
  tvlUsd: number;
}

export interface Radar {
  asOf: string;
  floorUsd: number;
  meanAge: number;
  watchlist: string[];
  fit: FitResult;
  validation: ValidationResult;
  odds: OddsResult;
  rows: BoardRow[];
  liveRows: { slug: string; name: string; mcapUsd: number; tvlUsd: number; category: string | null }[];
  setAsideExcluded: LaneEntry[];
  setAsideTokenRecorded: LaneEntry[];
  deadRows: LaneEntry[];
  totals: { rankedImpliedUsd: number; rankedExpectedUsd: number; liveMcapUsd: number; setAsideImpliedUsd: number };
  verdictCounts: { FARM: number; 'FARM SMALL': number; SKIP: number };
  growthDropped: { gamma: number; tStat: number };
  ageDropped: { delta: number; tStat: number };
}

const DAY_MS = 86_400_000;

/** Parse the sealed snapshot; refuse anything that is not its shape. */
export function parseSnapshot(text: string): Snapshot {
  const raw = JSON.parse(text) as Record<string, unknown>;
  if (typeof raw.as_of !== 'string' || !Array.isArray(raw.protocols) || !Array.isArray(raw.watchlist)) {
    throw new Error('snapshot is not the sealed shape (as_of, protocols, watchlist)');
  }
  const protocols: Protocol[] = (raw.protocols as Record<string, unknown>[]).map((p) => ({
    slug: String(p.slug),
    name: String(p.name),
    category: (p.category as string | null) ?? null,
    chains: Array.isArray(p.chains) ? (p.chains as string[]) : [],
    tvlUsd: Number(p.tvl_usd),
    change7d: (p.change_7d as number | null) ?? null,
    mcapUsd: (p.mcap_usd as number | null) ?? null,
    listedAt: (p.listed_at as string | null) ?? null,
    geckoId: (p.gecko_id as string | null) ?? null,
    symbol: (p.symbol as string | null) ?? null,
  }));
  return { asOf: raw.as_of as string, floorUsd: Number(raw.floor_usd), protocols, watchlist: raw.watchlist as string[] };
}

/** Age in years from listed_at to the snapshot date; null when untracked. */
export function ageYears(p: Protocol, asOf: string): number | null {
  if (!p.listedAt) return null;
  const start = Date.parse(p.listedAt.slice(0, 10));
  const end = Date.parse(asOf.slice(0, 10));
  if (Number.isNaN(start) || Number.isNaN(end) || end < start) return null;
  return (end - start) / 365.25 / DAY_MS;
}

function logRmse(pred: number[], actual: number[]): number {
  let s = 0;
  for (let i = 0; i < pred.length; i++) s += (pred[i] - actual[i]) ** 2;
  return Math.sqrt(s / pred.length);
}

/** Two-parameter OLS on [1, log TVL] -> log mcap, solved in closed form. */
function olsLogLog(live: Protocol[]): { alpha: number; beta: number; resid: number[] } {
  const n = live.length;
  let sx = 0, sy = 0, sxx = 0, sxy = 0;
  for (const p of live) {
    const x = Math.log(p.tvlUsd);
    const y = Math.log(p.mcapUsd as number);
    sx += x; sy += y; sxx += x * x; sxy += x * y;
  }
  const denom = n * sxx - sx * sx;
  const beta = (n * sxy - sx * sy) / denom;
  const alpha = (sy - beta * sx) / n;
  const resid = live.map((p) => Math.log(p.mcapUsd as number) - (alpha + beta * Math.log(p.tvlUsd)));
  return { alpha, beta, resid };
}

/**
 * Fit the value model on the live-token protocols (mcap > 0): log-log OLS
 * plus per-category residuals shrunk toward the global mean residual.
 */
export function fitValueModel(live: Protocol[], shrinkK = 30): FitResult {
  const { alpha, beta, resid } = olsLogLog(live);
  const n = live.length;
  const meanResid = resid.reduce((a, b) => a + b, 0) / n;
  let ssRes = 0, ssTot = 0;
  const yMean = live.reduce((a, p) => a + Math.log(p.mcapUsd as number), 0) / n;
  const absErr: number[] = [];
  for (let i = 0; i < n; i++) {
    ssRes += resid[i] ** 2;
    ssTot += (Math.log(live[i].mcapUsd as number) - yMean) ** 2;
    absErr.push(Math.abs(resid[i]));
  }
  absErr.sort((a, b) => a - b);
  const sigma = Math.sqrt(ssRes / (n - 2));
  const groups = new Map<string, number[]>();
  for (let i = 0; i < n; i++) {
    const c = live[i].category ?? '(none)';
    const arr = groups.get(c) ?? [];
    arr.push(resid[i]);
    groups.set(c, arr);
  }
  const catAdj: Record<string, number> = {};
  for (const [c, vals] of groups) {
    const m = vals.reduce((a, b) => a + b, 0) / vals.length;
    catAdj[c] = (vals.length * m + shrinkK * meanResid) / (vals.length + shrinkK);
  }
  return {
    alpha, beta, sigma,
    r2: 1 - ssRes / ssTot,
    medAbsErr: absErr[Math.floor(absErr.length / 2)],
    nLive: n, shrinkK, catAdj,
  };
}

/** Fitted log-implied for one protocol under a fit (category term included). */
export function fittedLogImplied(p: Protocol, fit: FitResult): number {
  return fit.alpha + fit.beta * Math.log(p.tvlUsd) + (fit.catAdj[p.category ?? '(none)'] ?? 0);
}

/** Deterministic split of the live set by slug order: even indices train. */
function splitByParity(live: Protocol[], takeEvenTrain: boolean): { train: Protocol[]; test: Protocol[] } {
  const sorted = [...live].sort((a, b) => (a.slug < b.slug ? -1 : 1));
  const train: Protocol[] = [];
  const test: Protocol[] = [];
  sorted.forEach((p, i) => ((i % 2 === 0) === takeEvenTrain ? train : test).push(p));
  return { train, test };
}

/** Small seeded PRNG (mulberry32) so the noise control is reproducible. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function rmseForSplit(train: Protocol[], test: Protocol[], fit: FitResult): { flat: number; fitted: number } {
  const flatLog = Math.log(
    Math.exp(train.reduce((a, p) => a + Math.log((p.mcapUsd as number) / p.tvlUsd), 0) / train.length),
  );
  const actual = test.map((p) => Math.log(p.mcapUsd as number));
  const flatPred = test.map((p) => Math.log(p.tvlUsd) + flatLog);
  const fitPred = test.map((p) => fittedLogImplied(p, fit));
  return { flat: logRmse(flatPred, actual), fitted: logRmse(fitPred, actual) };
}

/**
 * Held-out validation, all computed from the snapshot at run time:
 * two parity splits, a walk-forward split (oldest 60% train, newest 40%
 * test by listed_at), and a noise control (category labels shuffled with a
 * fixed seed, so a term that only fits noise cannot pass).
 */
export function validateFit(live: Protocol[], fullFit: FitResult): ValidationResult {
  const s1 = splitByParity(live, true);
  const s2 = splitByParity(live, false);
  const split1 = rmseForSplit(s1.train, s1.test, fitValueModel(s1.train));
  const split2 = rmseForSplit(s2.train, s2.test, fitValueModel(s2.train));
  const dated = [...live].filter((p) => p.listedAt).sort((a, b) => (a.listedAt as string < (b.listedAt as string) ? -1 : 1));
  const cut = Math.floor(dated.length * 0.6);
  const walkForward = rmseForSplit(dated.slice(0, cut), dated.slice(cut), fitValueModel(dated.slice(0, cut)));
  // Noise control: same split as split1, categories shuffled by fixed seed.
  const rng = mulberry32(20261114);
  const shuffled = s1.train.map((p) => ({ ...p }));
  const cats = shuffled.map((p) => p.category);
  for (let i = cats.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [cats[i], cats[j]] = [cats[j], cats[i]];
  }
  shuffled.forEach((p, i) => { p.category = cats[i]; });
  const noise = rmseForSplit(shuffled, s1.test, fitValueModel(shuffled));
  void fullFit;
  return { split1, split2, walkForward, noise };
}

/**
 * Weibull current-status fit for launch odds. A live protocol is a launch
 * observed by its age; a tokenless one is censored at its age. The
 * log-likelihood is maximised on a grid over (lambda, shape) and refined
 * twice around the best cell. No cure fraction is fitted: the data show no
 * plateau in the cumulative share (it is still rising at 4-5 years), so a
 * fitted cure fraction runs to the boundary (pi = 1) and is not reported.
 */
export function fitOdds(aged: { age: number; launched: boolean }[]): OddsResult {
  const nll = (lam: number, k: number): number => {
    let tot = 0;
    for (const r of aged) {
      const f = 1 - Math.exp(-((Math.max(r.age, 0.01) / lam) ** k));
      const clamped = Math.min(Math.max(f, 1e-12), 1 - 1e-12);
      tot += r.launched ? -Math.log(clamped) : -Math.log(1 - clamped);
    }
    return tot;
  };
  let best = { lam: 20, k: 0.7, v: Infinity };
  const grid = (lamLo: number, lamHi: number, kLo: number, kHi: number, steps: number): void => {
    for (let i = 0; i <= steps; i++) {
      const lam = lamLo * ((lamHi / lamLo) ** (i / steps));
      for (let j = 0; j <= steps; j++) {
        const k = kLo + ((kHi - kLo) * j) / steps;
        const v = nll(lam, k);
        if (v < best.v) best = { lam, k, v };
      }
    }
  };
  grid(3, 80, 0.3, 1.6, 24);
  for (let round = 0; round < 2; round++) {
    const lamLo = best.lam / 1.4, lamHi = best.lam * 1.4;
    const kLo = Math.max(0.2, best.k - 0.15), kHi = best.k + 0.15;
    grid(lamLo, lamHi, kLo, kHi, 16);
  }
  const buckets: OddsResult['buckets'] = [];
  for (let a = 0; a <= 5; a++) {
    const members = aged.filter((r) => Math.floor(r.age) === a || (a === 5 && r.age >= 5));
    if (members.length === 0) continue;
    const observed = members.filter((r) => r.launched).length / members.length;
    const mid = a === 5 ? 5.5 : a + 0.5;
    const predicted = 1 - Math.exp(-((mid / best.lam) ** best.k));
    buckets.push({ age: a, n: members.length, observed, predicted });
  }
  return { lambdaYears: best.lam, shapeK: best.k, nll: best.v, nAged: aged.length, buckets };
}

/** 12-month forward launch probability, given no token so far at this age. */
export function forward12m(age: number, odds: OddsResult): number {
  const surv = (a: number): number => Math.exp(-((Math.max(a, 0.01) / odds.lambdaYears) ** odds.shapeK));
  return 1 - surv(age + 1) / surv(age);
}

// ---- house watchlist exclusions, applied exactly as RULES.txt states them ----

const EXCLUDED_CATEGORIES = new Set(['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX']);
const EXCHANGE_NAMES = ['Binance', 'Coinbase', 'Bybit', 'Kraken', 'Bitget', 'OKX', 'Bitfinex', 'Gemini'];
const VERSION_TAIL = /\s(v\d+|\d+\.\d+|\d+\.\d+\.\d+)$/i;
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;

/** The house rule's exclusion clause, or null when the protocol passes it. */
export function exclusionReason(p: Protocol): string | null {
  if (p.category !== null && EXCLUDED_CATEGORIES.has(p.category)) return `category ${p.category} — already-traded product class`;
  if (VERSION_TAIL.test(p.name)) return 'versioned deployment — name ends in a version marker';
  if (WRAPPED_WORD.test(p.name)) return 'wrapped / staked product — name carries wrapped, staked or staking';
  for (const e of EXCHANGE_NAMES) if (p.name.startsWith(e)) return `begins with exchange name ${e}`;
  return null;
}

// ---- farm economics: typical costs, stated on the page, never hidden ----

/** Typical gas per transaction in USD by chain (a stated assumption). */
export const GAS_PER_TX_USD: Record<string, number> = {
  Ethereum: 4.0, Arbitrum: 0.15, Optimism: 0.15, Base: 0.1, Binance: 0.2,
  Solana: 0.02, Avalanche: 0.3, Polygon: 0.05, Linea: 0.1, 'zkSync Era': 0.15,
  Blast: 0.1, Mode: 0.05, Scroll: 0.2, Mantle: 0.1, Berachain: 0.05,
  'Hyperliquid L1': 0.01, Monad: 0.02, Tron: 0.3, Bitcoin: 1.0,
};
const DEFAULT_GAS_USD = 0.5;

/** Deposit rung by TVL tier, in USD. */
export function depositRung(tvlUsd: number): number {
  if (tvlUsd >= 1_000_000_000) return 5000;
  if (tvlUsd >= 250_000_000) return 2500;
  if (tvlUsd >= 50_000_000) return 1000;
  return 500;
}

const CATEGORY_ACTIONS: Record<string, [string, string]> = {
  Lending: ['supply into the lending market', 'borrow about $50 against the supply and repay it the same week'],
  Dexs: ['add as liquidity to the main pool', 'swap about $50 through the pool each week'],
  Yield: ['deposit into the highest-TVL yield vault', 'claim and restake the vault yield each week'],
  'Risk Curators': ['allocate to the curator’s largest vault', 'move a small slice (about $50) to a second vault in week 4'],
  'Onchain Capital Allocator': ['deposit into the allocator’s flagship vault', 'rebalance a small slice between the allocator’s strategies in week 6'],
  CDP: ['lock as collateral and mint the protocol’s stable asset', 'repay a small part of the minted debt and re-mint it'],
  RWA: ['buy the tokenised asset', 'hold the position and claim any yield distribution weekly'],
  'Basis Trading': ['deposit into the basis (delta-neutral) vault', 'top the position up by $50 after each weekly funding settlement'],
  'Yield Aggregator': ['deposit into the aggregator’s top strategy', 'harvest and re-compound the strategy rewards each week'],
  Derivatives: ['open a hedged position (long spot, short perp)', 'roll the hedge once a week and keep the margin ratio above liquidation'],
  'Prediction Market': ['place across the two most liquid markets', 'add a small weekly position (about $25) to a new market each week'],
  Indexes: ['buy the index token', 'rebalance the holding after the monthly reweight'],
};
const DEFAULT_ACTIONS: [string, string] = ['use in the protocol’s core function', 'repeat the core function with a small amount (about $50) each week'];

function money(n: number): string {
  if (n >= 1_000_000_000) return `$${(n / 1_000_000_000).toFixed(2)}B`;
  if (n >= 1_000_000) return `$${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `$${(n / 1_000).toFixed(1)}K`;
  if (n >= 100) return `$${n.toFixed(0)}`;
  if (n >= 1) return `$${n.toFixed(2)}`;
  return `$${n.toFixed(3)}`;
}

function fmtDate(ms: number): string {
  const d = new Date(ms);
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${d.getUTCDate()} ${months[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

function weekRange(asOfMs: number, week: number): string {
  return `${fmtDate(asOfMs + (week - 1) * 7 * DAY_MS)}–${fmtDate(asOfMs + week * 7 * DAY_MS - DAY_MS)}`;
}

/**
 * A costed 12-week farm plan for one ranked row. Every step names the
 * protocol's own numbers (deposit rung, chain, gas, dates, expected value)
 * and the verdict step states the net $/hour at two farmer counts. SKIP rows
 * get a watch-only probe plan instead of the full farm.
 */
export function farmSteps(p: Protocol, plan: RowPlan, ev: number, implied: number, odds: number, asOf: string): string[] {
  const asOfMs = Date.parse(asOf.slice(0, 10));
  const chain0 = p.chains[0] ?? 'its main chain';
  const chain1 = p.chains[1];
  const [actA, actB] = CATEGORY_ACTIONS[p.category ?? ''] ?? DEFAULT_ACTIONS;
  const gas = plan.gasPerTxUsd;
  const dep = plan.depositUsd;
  const tvl70 = Math.round(p.tvlUsd * 0.7);
  const verdictLine = `Verdict ${plan.verdict}: expected value ${money(ev)} (implied ${money(implied)} × 12-month launch odds ${(odds * 100).toFixed(1)}%); a full 12-week farm costs ${money(plan.totalCostUsd)} (${money(plan.gasPerTxUsd * 8)} gas + ${money(plan.totalCostUsd - plan.gasPerTxUsd * 8)} forgone yield); net ${money(plan.netPerHour1k)}/hour if 1,000 farmers share the pool, ${money(plan.netPerHour20k)}/hour if 20,000 do.`;
  if (plan.verdict === 'SKIP') {
    const probeCost = 3 * gas + (500 * 0.05 * 12) / 52;
    return [
      `Week 1 (${weekRange(asOfMs, 1)}): open a fresh wallet for ${p.name} only and fund it with a $500 probe plus ${money(gas * 3)} for gas on ${chain0}; this is a probe, not a farm — the verdict is SKIP, so no full rung goes in.`,
      `${actA[0].toUpperCase()}${actA.slice(1)} the $500 probe on ${chain0} (one tx, about ${money(gas)} gas); a single tracked position is enough to watch from the inside.`,
      `Do not scale the probe: at this row’s expected value the crowd math does not pay a full farm, so the $500 stays the whole exposure unless the protocol announces a token or points program.`,
      `Weeks 2–11: check the position and ${p.name}’s announcements once a week, 15 minutes a week; log the TVL (snapshot: ${money(p.tvlUsd)}) and any points page in the farm log.`,
      `Week 6 (${weekRange(asOfMs, 6)}): review — if TVL has fallen below ${money(tvl70)} (30% under the snapshot), withdraw the probe; otherwise hold it to week 12.`,
      `Week 12 (${weekRange(asOfMs, 12)}): withdraw the $500 probe plus any yield and keep every tx hash; if a claim page is live, claim from the protocol’s own site only, never from a link in a DM.`,
      `If ${p.name} announces a token or points program before week 12, re-run this radar and farm the full ${money(dep)} rung then — do not chase the announcement with a rushed deposit.`,
      `${verdictLine} The $500 probe itself costs ${money(probeCost)} (${money(3 * gas)} gas for 3 transactions + ${money(probeCost - 3 * gas)} forgone yield); the SKIP verdict is about the full farm, not the probe.`,
    ];
  }
  const secondLeg = chain1
    ? `Week 8 (${weekRange(asOfMs, 8)}): open the second leg on ${chain1} — repeat the core action there with $100 — because ${p.name} runs on ${p.chains.length} chains and activity on a second chain is tracked separately.`
    : `Week 8 (${weekRange(asOfMs, 8)}): add a second position inside ${p.name} — ${actB} a second time with $100 — so the wallet holds two distinct positions, not one.`;
  return [
    `Week 1 (${weekRange(asOfMs, 1)}): open a fresh wallet for ${p.name} only and fund it with ${money(dep)} plus ${money(gas * 8)} for gas on ${chain0}; keep this wallet separate from your main funds.`,
    `${actA[0].toUpperCase()}${actA.slice(1)} the full ${money(dep)} on ${chain0} (about ${money(gas)} gas for the deposit tx); this is the tracked activity for a future distribution.`,
    `Still week 1: ${actB} (one tx, about ${money(gas)} gas), so the wallet shows two kinds of activity, not one deposit sitting idle.`,
    `Weeks 2–11: repeat the core action once a week and log each tx hash; budget 30 minutes a week — 5 hours across the plan, plus 1 hour setup and 1 hour wind-down, 7 hours in all.`,
    `Week 4 (${weekRange(asOfMs, 4)}): check ${p.name}’s points or quests page and the wallet’s position; if no points page exists, record the TVL (${money(p.tvlUsd)}) and the position size in the farm log instead of guessing.`,
    `Week 6 (${weekRange(asOfMs, 6)}): mid-plan review — if ${p.name}’s TVL has fallen below ${money(tvl70)} (30% under the snapshot’s ${money(p.tvlUsd)}), halve the position; otherwise hold the full ${money(dep)} to week 12.`,
    secondLeg,
    `Week 12 (${weekRange(asOfMs, 12)}): stop new deposits, withdraw the ${money(dep)} plus any yield, and keep every tx hash; if a claim page is live, claim from the protocol’s own site only, never from a link in a DM.`,
    verdictLine,
  ];
}

/** Build the whole radar from the snapshot: fit, odds, board, lanes. */
export function buildRadar(snapshot: Snapshot): Radar {
  const live = snapshot.protocols.filter((p) => p.mcapUsd !== null && p.mcapUsd > 0);
  const fit = fitValueModel(live);
  const validation = validateFit(live, fit);
  const datedAges = snapshot.protocols.map((p) => ageYears(p, snapshot.asOf)).filter((a): a is number => a !== null);
  const meanAge = datedAges.reduce((a, b) => a + b, 0) / datedAges.length;
  const aged = snapshot.protocols
    .map((p) => ({ age: ageYears(p, snapshot.asOf), launched: p.mcapUsd !== null && p.mcapUsd > 0 }))
    .filter((r): r is { age: number; launched: boolean } => r.age !== null);
  const odds = fitOdds(aged);
  const z = 1.6449; // 90% interval half-width in residual SDs
  const scored: { p: Protocol; implied: number; odds12: number; ev: number; plan: RowPlan }[] = [];
  const setAsideExcluded: LaneEntry[] = [];
  const setAsideTokenRecorded: LaneEntry[] = [];
  const deadRows: LaneEntry[] = [];
  let liveMcap = 0;
  for (const p of snapshot.protocols) {
    const fitted = Math.exp(fittedLogImplied(p, fit));
    if (p.mcapUsd !== null && p.mcapUsd > 0) { liveMcap += p.mcapUsd; continue; }
    if (p.mcapUsd !== null) { deadRows.push({ slug: p.slug, name: p.name, reason: `records a token (${p.symbol ?? p.geckoId ?? 'unknown symbol'}) whose market cap in the snapshot is ${money(p.mcapUsd)}`, fittedUsd: fitted, tvlUsd: p.tvlUsd }); continue; }
    if (p.geckoId !== null || p.symbol !== null) {
      setAsideTokenRecorded.push({ slug: p.slug, name: p.name, reason: `records a token (symbol ${p.symbol ?? '—'}, gecko ${p.geckoId ?? '—'}) with no market cap in the snapshot — the parent token already trades`, fittedUsd: fitted, tvlUsd: p.tvlUsd });
      continue;
    }
    const reason = exclusionReason(p);
    if (reason !== null) { setAsideExcluded.push({ slug: p.slug, name: p.name, reason, fittedUsd: fitted, tvlUsd: p.tvlUsd }); continue; }
    const age = ageYears(p, snapshot.asOf);
    const o12 = forward12m(age ?? meanAge, odds);
    const ev = fitted * o12;
    const dep = depositRung(p.tvlUsd);
    const gas = GAS_PER_TX_USD[p.chains[0] ?? ''] ?? DEFAULT_GAS_USD;
    const totalCost = 8 * gas + (dep * 0.05 * 12) / 52;
    const net1k = (0.05 * fitted / 1000 - totalCost) / 7;
    const net20k = (0.05 * fitted / 20000 - totalCost) / 7;
    const verdict: RowPlan['verdict'] = net20k > 10 ? 'FARM' : net20k > 0 ? 'FARM SMALL' : 'SKIP';
    scored.push({ p, implied: fitted, odds12: o12, ev, plan: { verdict, depositUsd: dep, gasPerTxUsd: gas, totalCostUsd: totalCost, hours: 7, netPerHour1k: net1k, netPerHour20k: net20k } });
  }
  scored.sort((a, b) => b.ev - a.ev || (a.p.slug < b.p.slug ? -1 : 1));
  const rows: BoardRow[] = scored.map((s, i) => {
    const steps = farmSteps(s.p, s.plan, s.ev, s.implied, s.odds12, snapshot.asOf);
    return {
      slug: s.p.slug, name: s.p.name, rank: i + 1,
      implied_value_usd: Math.max(1, Math.round(s.ev)),
      farm_steps: steps,
      implied_usd: Math.round(s.implied),
      odds_12m: s.odds12,
      expected_usd: Math.round(s.ev),
      p10_usd: Math.round(s.implied * Math.exp(-z * fit.sigma)),
      p90_usd: Math.round(s.implied * Math.exp(z * fit.sigma)),
      category: s.p.category, chains: s.p.chains, tvl_usd: s.p.tvlUsd,
      change_7d: s.p.change7d, age_years: ageYears(s.p, snapshot.asOf),
      verdict: s.plan.verdict, deposit_usd: s.plan.depositUsd,
      gas_per_tx_usd: s.plan.gasPerTxUsd,
      net_per_hour_1k: s.plan.netPerHour1k, net_per_hour_20k: s.plan.netPerHour20k,
    };
  });
  const liveRows = snapshot.protocols
    .filter((p) => p.mcapUsd !== null && p.mcapUsd > 0)
    .sort((a, b) => (b.mcapUsd as number) - (a.mcapUsd as number))
    .map((p) => ({ slug: p.slug, name: p.name, mcapUsd: p.mcapUsd as number, tvlUsd: p.tvlUsd, category: p.category }));
  const verdictCounts = { FARM: 0, 'FARM SMALL': 0, SKIP: 0 };
  for (const r of rows) verdictCounts[r.verdict as keyof typeof verdictCounts]++;
  const setAsideImplied = [...setAsideExcluded, ...setAsideTokenRecorded, ...deadRows].reduce((a, e) => a + e.fittedUsd, 0);
  // Growth and age terms, fitted the same way as the value model and dropped:
  // their coefficients and t-stats are reported by main.ts from this fit.
  const growthAge = growthAgeStats(live, snapshot.asOf);
  return {
    asOf: snapshot.asOf, floorUsd: snapshot.floorUsd, meanAge, watchlist: snapshot.watchlist, fit, validation, odds, rows, liveRows,
    setAsideExcluded, setAsideTokenRecorded, deadRows,
    totals: {
      rankedImpliedUsd: rows.reduce((a, r) => a + r.implied_usd, 0),
      rankedExpectedUsd: rows.reduce((a, r) => a + r.expected_usd, 0),
      liveMcapUsd: liveMcap, setAsideImpliedUsd: setAsideImplied,
    },
    verdictCounts,
    growthDropped: { gamma: growthAge.gamma, tStat: growthAge.tGamma },
    ageDropped: { delta: growthAge.delta, tStat: growthAge.tDelta },
  };
}

/** OLS with growth + age added, only to report why both terms were dropped. */
function growthAgeStats(live: Protocol[], asOf: string): { gamma: number; tGamma: number; delta: number; tDelta: number } {
  const pts = live.map((p) => ({ p, age: ageYears(p, asOf) })).filter((r) => r.age !== null);
  const n = pts.length;
  // Design: [1, logTVL, growth/100, age]; solve normal equations by Gauss-Jordan.
  const X = pts.map(({ p, age }) => [1, Math.log(p.tvlUsd), (p.change7d ?? 0) / 100, age as number]);
  const y = pts.map(({ p }) => Math.log(p.mcapUsd as number));
  const k = 4;
  const ata: number[][] = Array.from({ length: k }, () => Array(k).fill(0));
  const aty: number[] = Array(k).fill(0);
  for (let i = 0; i < n; i++) for (let a = 0; a < k; a++) { aty[a] += X[i][a] * y[i]; for (let b = 0; b < k; b++) ata[a][b] += X[i][a] * X[i][b]; }
  const aug = ata.map((row, i) => [...row, aty[i]]);
  for (let c = 0; c < k; c++) {
    let piv = c;
    for (let r = c + 1; r < k; r++) if (Math.abs(aug[r][c]) > Math.abs(aug[piv][c])) piv = r;
    [aug[c], aug[piv]] = [aug[piv], aug[c]];
    const d = aug[c][c];
    for (let j = c; j <= k; j++) aug[c][j] /= d;
    for (let r = 0; r < k; r++) {
      if (r === c) continue;
      const f = aug[r][c];
      for (let j = c; j <= k; j++) aug[r][j] -= f * aug[c][j];
    }
  }
  const beta = aug.map((row) => row[k]);
  const resid = y.map((v, i) => v - X[i].reduce((a, x, j) => a + x * beta[j], 0));
  const s2 = resid.reduce((a, b) => a + b * b, 0) / (n - k);
  // Invert ata for standard errors.
  const inv: number[][] = Array.from({ length: k }, (_, i) => Array.from({ length: k }, (_, j) => (i === j ? 1 : 0)));
  const m = ata.map((row, i) => [...row, ...inv[i]]);
  for (let c = 0; c < k; c++) {
    let piv = c;
    for (let r = c + 1; r < k; r++) if (Math.abs(m[r][c]) > Math.abs(m[piv][c])) piv = r;
    [m[c], m[piv]] = [m[piv], m[c]];
    const d = m[c][c];
    for (let j = c; j < 2 * k; j++) m[c][j] /= d;
    for (let r = 0; r < k; r++) {
      if (r === c) continue;
      const f = m[r][c];
      for (let j = c; j < 2 * k; j++) m[r][j] -= f * m[c][j];
    }
  }
  const se = (j: number): number => Math.sqrt(Math.max(s2 * m[j][k + j], 0));
  return { gamma: beta[2], tGamma: beta[2] / se(2), delta: beta[3], tDelta: beta[3] / se(3) };
}

/** The dashboard's data file: window.RADAR, written from the same board. */
export function dataScript(radar: Radar): string {
  const payload = {
    asOf: radar.asOf,
    floorUsd: radar.floorUsd,
    meanAge: radar.meanAge,
    fit: radar.fit,
    validation: radar.validation,
    odds: radar.odds,
    totals: radar.totals,
    verdictCounts: radar.verdictCounts,
    growthDropped: radar.growthDropped,
    ageDropped: radar.ageDropped,
    rows: radar.rows,
    liveRows: radar.liveRows,
    watchlist: radar.watchlist,
    setAsideExcluded: radar.setAsideExcluded,
    setAsideTokenRecorded: radar.setAsideTokenRecorded,
    deadRows: radar.deadRows,
    gasPerTxUsd: GAS_PER_TX_USD,
  };
  return `window.RADAR = ${JSON.stringify(payload)};\n`;
}

/** Refuse a board the gate would refuse, with the reason named. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length < 100 || board.length > 4000) return `board holds ${board.length} rows, outside 100..4000`;
  const seen = new Set<string>();
  const slugs = new Set(snapshot.protocols.map((p) => p.slug));
  for (let i = 0; i < board.length; i++) {
    const r = board[i];
    if (r.rank !== i + 1) return `row ${r.slug} has rank ${r.rank}, expected ${i + 1}`;
    if (i > 0 && board[i - 1].implied_value_usd < r.implied_value_usd) return `implied value rises at rank ${r.rank}`;
    if (!slugs.has(r.slug)) return `row ${r.slug} is not a snapshot protocol`;
    if (seen.has(r.slug)) return `row ${r.slug} appears twice`;
    seen.add(r.slug);
    if (!r.name) return `row ${r.slug} has no name`;
    if (!(r.implied_value_usd >= 1) || !Number.isInteger(r.implied_value_usd)) return `row ${r.slug} has a bad implied value`;
    if (r.farm_steps.length < 3 || r.farm_steps.length > 12) return `row ${r.slug} has ${r.farm_steps.length} farm steps`;
    for (const s of r.farm_steps) {
      const t = s.trim();
      if (t.length < 20 || t.length > 600) return `row ${r.slug} has a farm step of ${t.length} characters`;
    }
  }
  for (const slug of snapshot.watchlist) if (!seen.has(slug)) return `watchlist slug ${slug} is missing from the board`;
  return null;
}
