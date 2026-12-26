/**
 * BridgePulse Takeaway Engine
 * Pure helpers that distill live solver outputs into a concise plain-English
 * structural verdict for the active tab. No DOM access, no side effects.
 * Zero Math.random() - fully deterministic.
 */

import { AASHTO_CATEGORIES } from './engine/fatigue.js';

// Reference yield strength for structural steel (AASHTO M270 Grade 36).
// Used only for the plain-English stress comparison in the beam verdict.
export const REFERENCE_YIELD_MPA = 250;

// Deflection caution band: ratio above this triggers CAUTION even when passing.
const DEFLECTION_CAUTION_RATIO = 0.8;
// Stress caution band: fraction of yield above which triggers CAUTION.
const STRESS_CAUTION_RATIO = 0.6;

// ---------------------------------------------------------------------------
// Status helpers
// ---------------------------------------------------------------------------

/**
 * Pick the worst of several statuses.
 * Order: pass < caution < fail.
 */
export function worstStatus(statuses) {
  const rank = { pass: 0, caution: 1, fail: 2 };
  let worst = 'pass';
  for (const s of statuses) {
    if ((rank[s] ?? 0) > rank[worst]) worst = s;
  }
  return worst;
}

// ---------------------------------------------------------------------------
// Beam & Deflection verdict
// ---------------------------------------------------------------------------

/**
 * Compute the live structural verdict for the Beam & Deflection tab.
 *
 * @param {Object} r - result from solveBeam()
 * @param {Object} [options]
 * @param {number} [options.yieldMPa] - reference yield strength (default 250)
 * @returns {{ status:string, headline:string, detail:string }}
 */
export function beamVerdict(r, options = {}) {
  if (!r) {
    return { status: 'caution', headline: 'Beam not solved yet', detail: 'Run the solver to see the live verdict.' };
  }
  const yieldMPa = options.yieldMPa ?? REFERENCE_YIELD_MPA;

  const limitLabel = r.deflectionLimitLabel || (r.supportType === 'cantilever' ? 'L/300' : 'L/800');
  const supportLabel = r.supportType === 'cantilever' ? 'cantilever' : 'simply supported';

  // Live-load peak deflection expressed as L/xxx for plain-English reading.
  const liveDefl = r.liveLoadMaxDeflection ?? 0;
  const deflRatioDenominator = liveDefl > 0 && r.L > 0 ? Math.round(r.L / liveDefl) : Infinity;
  const deflRatioText = Number.isFinite(deflRatioDenominator)
    ? `L/${deflRatioDenominator}`
    : 'negligible';

  const deflectionPct = Math.round((r.deflectionRatio ?? 0) * 100);
  const maxStressMPa = (r.maxStress ?? 0) / 1000;
  const stressPctOfYield = yieldMPa > 0 ? (maxStressMPa / yieldMPa) * 100 : 0;

  const deflectionStatus = !r.deflectionPass
    ? 'fail'
    : (r.deflectionRatio ?? 0) > DEFLECTION_CAUTION_RATIO ? 'caution' : 'pass';
  const stressStatus = maxStressMPa >= yieldMPa
    ? 'fail'
    : maxStressMPa > yieldMPa * STRESS_CAUTION_RATIO ? 'caution' : 'pass';
  const status = worstStatus([deflectionStatus, stressStatus]);

  const headline = status === 'pass'
    ? `PASS: ${supportLabel} span meets AASHTO ${limitLabel}`
    : status === 'caution'
      ? `CAUTION: ${supportLabel} span near ${limitLabel} limit`
      : `FAIL: ${supportLabel} span exceeds AASHTO ${limitLabel}`;

  const detail = `Live-load deflection ${deflRatioText} (${deflectionPct}% of ${limitLabel} limit), peak bending stress ${maxStressMPa.toFixed(1)} MPa (${stressPctOfYield.toFixed(0)}% of ${yieldMPa} MPa yield).`;

  return { status, headline, detail };
}

// ---------------------------------------------------------------------------
// Fatigue Life verdict
// ---------------------------------------------------------------------------

/**
 * Compute the live verdict for the Fatigue Life tab.
 *
 * @param {Object} r - state.fatigueResult from app.js
 * @returns {{ status:string, headline:string, detail:string }}
 */
export function fatigueVerdict(r) {
  if (!r) {
    return { status: 'caution', headline: 'Fatigue not analyzed yet', detail: 'Run the analysis to see the live verdict.' };
  }

  const cat = AASHTO_CATEGORIES[r.category] || { name: `Category ${r.category}`, threshold: 0 };
  const years = r.life?.yearsRemaining;
  const totalDamage = (r.currentDamage ?? 0) + (r.damage?.D ?? 0);
  const infiniteLife = years === Infinity;

  // Effective operating stress range: override if set, else RMS-cube of spectrum.
  let effectiveStress = r.stressOverride > 0 ? r.stressOverride : null;
  if (effectiveStress === null && r.damage?.details?.length > 0) {
    const active = r.damage.details.filter((d) => d.n > 0);
    const totalN = active.reduce((s, d) => s + d.n, 0);
    if (totalN > 0) {
      const sumCube = active.reduce((s, d) => s + d.n * Math.pow(d.deltaSigma, 3), 0);
      effectiveStress = Math.cbrt(sumCube / totalN);
    }
  }
  const belowCAFL = effectiveStress !== null && cat.threshold > 0
    ? effectiveStress <= cat.threshold
    : infiniteLife;

  let status;
  if (totalDamage >= 1.0 || years === 0) {
    status = 'fail';
  } else if (infiniteLife) {
    status = 'pass';
  } else if (years <= 5 || totalDamage > 0.5) {
    status = 'fail';
  } else if (years <= 20 || totalDamage > 0.25) {
    status = 'caution';
  } else {
    status = 'pass';
  }

  const lifeText = infiniteLife
    ? 'infinite life (all stress ranges below CAFL)'
    : `${years.toFixed(1)} years remaining`;

  const headline = status === 'pass'
    ? infiniteLife
      ? `PASS: infinite fatigue life below CAFL (${cat.name})`
      : `PASS: ${lifeText} (${cat.name})`
    : status === 'caution'
      ? `CAUTION: ${lifeText} (${cat.name})`
      : `FAIL: ${infiniteLife ? 'damage exhausted' : lifeText} (${cat.name})`;

  const caflText = belowCAFL
    ? `stress range ${effectiveStress !== null ? effectiveStress.toFixed(1) : '0'} MPa sits below the ${cat.threshold} MPa CAFL threshold`
    : `stress range ${effectiveStress !== null ? effectiveStress.toFixed(1) : '?'} MPa exceeds the ${cat.threshold} MPa CAFL threshold`;
  const detail = `${lifeText}, cumulative damage D=${totalDamage.toExponential(2)}, ${caflText}.`;

  return { status, headline, detail };
}

// ---------------------------------------------------------------------------
// Pavement & Pothole Scan verdict
// ---------------------------------------------------------------------------

/**
 * Compute the live verdict for the Pavement & Pothole Scan tab.
 *
 * @param {Object} r - result from analyzePavement()
 * @returns {{ status:string, headline:string, detail:string }}
 */
export function pavementVerdict(r) {
  if (!r) {
    return { status: 'caution', headline: 'Pavement not scanned yet', detail: 'Run a scan to see the live verdict.' };
  }

  const count = r.potholeCount ?? 0;
  const severe = r.severityCounts?.Severe ?? 0;
  const moderate = r.severityCounts?.Moderate ?? 0;
  const iri = r.iri ?? 0;
  const condition = r.condition ?? 'Good';

  let status;
  if (severe > 0 || condition === 'Poor') {
    status = 'fail';
  } else if (moderate > 0 || condition === 'Fair' || count > 2) {
    status = 'caution';
  } else {
    status = 'pass';
  }

  // Worst severity drives the repair priority recommendation.
  let worstSeverity = 'none';
  if (severe > 0) worstSeverity = 'Severe';
  else if (moderate > 0) worstSeverity = 'Moderate';
  else if (count > 0) worstSeverity = 'Low';

  const recommendation = worstSeverity === 'Severe'
    ? 'priority repair required immediately'
    : worstSeverity === 'Moderate'
      ? 'schedule repair within the next maintenance cycle'
      : worstSeverity === 'Low'
        ? 'monitor and patch during routine maintenance'
        : 'no repair needed, roadway in good condition';

  const headline = status === 'pass'
    ? `PASS: ${count} defect${count === 1 ? '' : 's'} detected, roadway ${condition.toLowerCase()}`
    : status === 'caution'
      ? `CAUTION: ${count} defect${count === 1 ? '' : 's'} detected, worst severity ${worstSeverity}`
      : `FAIL: ${count} defect${count === 1 ? '' : 's'} detected, worst severity ${worstSeverity}`;

  const detail = `IRI ${iri.toFixed(2)} m/km (${condition}), ${severe} severe / ${moderate} moderate / ${(r.severityCounts?.Low ?? 0)} low. Recommendation: ${recommendation}.`;

  return { status, headline, detail };
}

// ---------------------------------------------------------------------------
// Budget Optimizer verdict
// ---------------------------------------------------------------------------

/**
 * Compute the live verdict for the Budget Optimizer tab.
 *
 * @param {Object} r - state.optimizerResult from app.js
 * @returns {{ status:string, headline:string, detail:string }}
 */
export function optimizerVerdict(r) {
  if (!r) {
    return { status: 'caution', headline: 'Portfolio not optimized yet', detail: 'Run the optimizer to see the live verdict.' };
  }

  const count = r.assetCount ?? 0;
  const totalCost = r.totalCost ?? 0;
  const budget = r.budget ?? 0;
  const utilization = r.utilization ?? 0;
  const riskReductionPct = r.risk?.reductionPercent ?? 0;
  const totalBenefit = r.totalBenefit ?? 0;

  let status;
  if (count === 0 || (budget > 0 && totalCost === 0)) {
    status = 'fail';
  } else if (utilization < 0.5) {
    status = 'caution';
  } else {
    status = 'pass';
  }

  const spendText = budget > 0
    ? `$${totalCost.toFixed(2)}M of $${budget.toFixed(1)}M budget (${(utilization * 100).toFixed(0)}% utilized)`
    : `$${totalCost.toFixed(2)}M spent with no budget cap`;

  const headline = status === 'pass'
    ? `PASS: ${count} intervention${count === 1 ? '' : 's'} funded, ${riskReductionPct.toFixed(1)}% risk reduction`
    : status === 'caution'
      ? `CAUTION: only ${count} intervention${count === 1 ? '' : 's'} funded, budget underutilized`
      : 'FAIL: no interventions fit within the budget';

  const detail = `${spendText}, total benefit ${totalBenefit.toFixed(1)}, portfolio risk reduced by ${riskReductionPct.toFixed(1)}%.`;

  return { status, headline, detail };
}

// ---------------------------------------------------------------------------
// Dispatcher
// ---------------------------------------------------------------------------

/**
 * Compute the verdict for the active tab from the current app state.
 *
 * @param {string} tab - 'beam' | 'fatigue' | 'pavement' | 'optimizer'
 * @param {Object} results - { beamResult, fatigueResult, pavementResult, optimizerResult }
 * @returns {{ status:string, headline:string, detail:string }}
 */
export function computeVerdict(tab, results = {}) {
  switch (tab) {
    case 'beam':
      return beamVerdict(results.beamResult);
    case 'fatigue':
      return fatigueVerdict(results.fatigueResult);
    case 'pavement':
      return pavementVerdict(results.pavementResult);
    case 'optimizer':
      return optimizerVerdict(results.optimizerResult);
    default:
      return { status: 'caution', headline: 'Unknown tab', detail: '' };
  }
}
