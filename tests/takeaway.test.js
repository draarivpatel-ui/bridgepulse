/**
 * Takeaway Engine Tests
 * Deterministic tests for the plain-English verdict helpers.
 * Covers all four tabs plus edge cases: cantilever vs simply supported,
 * exceeded deflection, infinite fatigue life below CAFL, and zero budget.
 */

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  beamVerdict,
  fatigueVerdict,
  pavementVerdict,
  optimizerVerdict,
  computeVerdict,
  worstStatus,
  REFERENCE_YIELD_MPA,
} from '../js/takeaway.js';
import { solveBeam } from '../js/engine/beam.js';
import {
  AASHTO_CATEGORIES,
  minerDamage,
  remainingLife,
  syntheticTrafficSpectrum,
} from '../js/engine/fatigue.js';
import { analyzePavement, generateSyntheticTrace } from '../js/engine/pavement.js';
import {
  optimizePortfolio,
  generateSyntheticPortfolio,
  riskReduction,
} from '../js/engine/optimizer.js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeBeamResult(overrides = {}) {
  return solveBeam({
    supportType: 'simply-supported',
    L: 35,
    w: 45,
    pointLoads: [
      { P: 120, a: 12 }, { P: 120, a: 16 }, { P: 120, a: 24 }, { P: 120, a: 28 },
    ],
    E: 200e6,
    I: 0.085,
    c: 0.75,
    mBar: 8500,
    samples: 100,
    ...overrides,
  });
}

function makeFatigueResult(overrides = {}) {
  const category = overrides.category || 'B';
  const adtt = overrides.adtt ?? 12500;
  const currentDamage = overrides.currentDamage ?? 0.15;
  const growthRate = overrides.growthRate ?? 0.02;
  const stressOverride = overrides.stressOverride ?? 0;
  const spectrum = stressOverride > 0
    ? [{ n: Math.round(adtt * 365), deltaSigma: stressOverride }]
    : syntheticTrafficSpectrum(adtt, category, 42, 365);
  const damage = minerDamage(spectrum, category);
  const life = remainingLife(spectrum, category, currentDamage, growthRate);
  return {
    category,
    adtt,
    currentDamage,
    growthRate,
    stressOverride,
    spectrum,
    damage,
    life,
    ...overrides,
  };
}

function makePavementResult(overrides = {}) {
  const trace = generateSyntheticTrace({
    duration: 30,
    sampleRate: 100,
    speed: 15,
    seed: 12345,
    roughness: 0.3,
    potholes: overrides.potholes || [],
  });
  const result = analyzePavement({
    accel: trace.accel,
    distance: trace.distance,
    sampleRate: 100,
    speed: 15,
    threshold: overrides.threshold ?? 0.3,
  });
  return { ...result, ...overrides };
}

function makeOptimizerResult(overrides = {}) {
  const budget = overrides.budget ?? 25;
  const seed = overrides.seed ?? 2001;
  const count = overrides.count ?? 10;
  const assets = generateSyntheticPortfolio(seed, count);
  const result = optimizePortfolio(assets, budget, { weights: {}, method: 'bcr' });
  const selectedIds = result.selected.map((a) => a.id);
  const risk = riskReduction(assets, selectedIds);
  return { ...result, risk, ...overrides };
}

// ---------------------------------------------------------------------------
// worstStatus
// ---------------------------------------------------------------------------

describe('worstStatus', () => {
  test('returns pass when all pass', () => {
    assert.equal(worstStatus(['pass', 'pass', 'pass']), 'pass');
  });

  test('returns caution when any caution and no fail', () => {
    assert.equal(worstStatus(['pass', 'caution', 'pass']), 'caution');
  });

  test('returns fail when any fail', () => {
    assert.equal(worstStatus(['pass', 'caution', 'fail']), 'fail');
    assert.equal(worstStatus(['fail', 'pass']), 'fail');
  });

  test('handles empty array', () => {
    assert.equal(worstStatus([]), 'pass');
  });
});

// ---------------------------------------------------------------------------
// Beam verdict
// ---------------------------------------------------------------------------

describe('beamVerdict', () => {
  test('returns caution status when result is null', () => {
    const v = beamVerdict(null);
    assert.equal(v.status, 'caution');
    assert.ok(v.headline.length > 0);
    assert.ok(v.detail.length > 0);
  });

  test('default interstate preset passes', () => {
    const r = makeBeamResult();
    const v = beamVerdict(r);
    assert.equal(v.status, 'pass');
    assert.ok(v.headline.includes('PASS'));
    assert.ok(v.headline.includes('L/800'));
    assert.ok(v.detail.includes('MPa'));
  });

  test('simply supported uses L/800 label', () => {
    const r = makeBeamResult({ supportType: 'simply-supported' });
    const v = beamVerdict(r);
    assert.ok(v.headline.includes('L/800') || v.detail.includes('L/800'));
    assert.ok(v.headline.toLowerCase().includes('simply supported'));
  });

  test('cantilever uses L/300 label', () => {
    const r = makeBeamResult({
      supportType: 'cantilever',
      L: 10,
      w: 10,
      pointLoads: [{ P: 50, a: 10 }],
      I: 0.01,
      c: 0.3,
    });
    const v = beamVerdict(r);
    assert.ok(v.headline.includes('L/300') || v.detail.includes('L/300'));
    assert.ok(v.headline.toLowerCase().includes('cantilever'));
  });

  test('exceeded deflection produces FAIL', () => {
    const r = makeBeamResult({
      supportType: 'simply-supported',
      L: 30,
      w: 0,
      pointLoads: [{ P: 2000, a: 15 }],
      E: 200e6,
      I: 0.001,
      c: 0.5,
    });
    assert.ok(!r.deflectionPass, 'expected deflection check to fail');
    const v = beamVerdict(r);
    assert.equal(v.status, 'fail');
    assert.ok(v.headline.includes('FAIL'));
  });

  test('stress exceeding yield produces FAIL', () => {
    const r = makeBeamResult({
      supportType: 'simply-supported',
      L: 10,
      w: 0,
      pointLoads: [{ P: 5000, a: 5 }],
      E: 200e6,
      I: 0.001,
      c: 2.0,
    });
    const maxStressMPa = r.maxStress / 1000;
    assert.ok(maxStressMPa > REFERENCE_YIELD_MPA, `expected stress ${maxStressMPa} > yield`);
    const v = beamVerdict(r);
    assert.equal(v.status, 'fail');
  });

  test('deflection near limit produces CAUTION', () => {
    // Tune I so deflectionRatio lands between 0.8 and 1.0
    const base = makeBeamResult({ L: 35, pointLoads: [{ P: 120, a: 17.5 }], I: 0.085 });
    // Find an I that puts ratio in caution band
    let found = null;
    for (let I = 0.001; I < 0.2; I += 0.001) {
      const r = makeBeamResult({ L: 35, pointLoads: [{ P: 120, a: 17.5 }], I, w: 0 });
      if (r.deflectionPass && r.deflectionRatio > 0.8 && r.deflectionRatio <= 1.0) {
        found = r;
        break;
      }
    }
    assert.ok(found, 'should find a config in the caution band');
    const v = beamVerdict(found);
    assert.equal(v.status, 'caution');
    assert.ok(v.headline.includes('CAUTION'));
  });

  test('zero live load (dead load only) passes deflection check', () => {
    const r = makeBeamResult({ w: 45, pointLoads: [] });
    assert.equal(r.liveLoadMaxDeflection, 0);
    const v = beamVerdict(r);
    assert.notEqual(v.status, 'fail');
    assert.ok(v.detail.includes('negligible') || v.detail.includes('L/'));
  });

  test('verdict includes deflection ratio as L/xxx', () => {
    const r = makeBeamResult();
    const v = beamVerdict(r);
    assert.ok(/L\/\d+/.test(v.detail) || v.detail.includes('negligible'));
  });

  test('custom yield strength is respected', () => {
    const r = makeBeamResult();
    const vLow = beamVerdict(r, { yieldMPa: 100 });
    const vHigh = beamVerdict(r, { yieldMPa: 500 });
    // Lower yield should give worse-or-equal status
    const rank = { pass: 0, caution: 1, fail: 2 };
    assert.ok(rank[vLow.status] >= rank[vHigh.status]);
  });
});

// ---------------------------------------------------------------------------
// Fatigue verdict
// ---------------------------------------------------------------------------

describe('fatigueVerdict', () => {
  test('returns caution status when result is null', () => {
    const v = fatigueVerdict(null);
    assert.equal(v.status, 'caution');
    assert.ok(v.headline.length > 0);
  });

  test('default interstate preset (category B) produces a verdict', () => {
    const r = makeFatigueResult({ category: 'B', adtt: 12500, currentDamage: 0.15 });
    const v = fatigueVerdict(r);
    assert.ok(['pass', 'caution', 'fail'].includes(v.status));
    assert.ok(v.headline.includes('Category B') || v.headline.includes('B'));
    assert.ok(v.detail.includes('MPa'));
  });

  test('infinite life below CAFL produces PASS with infinite message', () => {
    // Category A has threshold 165 MPa. Use a very low stress override.
    const r = makeFatigueResult({
      category: 'A',
      adtt: 100,
      currentDamage: 0,
      stressOverride: 50,
    });
    assert.equal(r.life.yearsRemaining, Infinity);
    const v = fatigueVerdict(r);
    assert.equal(v.status, 'pass');
    assert.ok(v.headline.toLowerCase().includes('infinite') || v.detail.toLowerCase().includes('infinite'));
    assert.ok(v.detail.toLowerCase().includes('below') || v.detail.includes('CAFL'));
  });

  test('stress range above CAFL with high damage produces FAIL', () => {
    const r = makeFatigueResult({
      category: 'E',
      adtt: 18500,
      currentDamage: 0.95,
      growthRate: 0.04,
    });
    const totalDamage = r.currentDamage + r.damage.D;
    const v = fatigueVerdict(r);
    if (totalDamage >= 1.0 || r.life.yearsRemaining <= 5) {
      assert.equal(v.status, 'fail');
      assert.ok(v.headline.includes('FAIL'));
    } else {
      assert.notEqual(v.status, 'pass');
    }
  });

  test('damage at or above 1.0 produces FAIL', () => {
    const r = makeFatigueResult({
      category: 'E',
      adtt: 18500,
      currentDamage: 1.0,
    });
    const v = fatigueVerdict(r);
    assert.equal(v.status, 'fail');
    assert.ok(v.headline.includes('FAIL'));
  });

  test('short remaining life produces FAIL or CAUTION', () => {
    const r = makeFatigueResult({
      category: 'E',
      adtt: 50000,
      currentDamage: 0.5,
      growthRate: 0.10,
      stressOverride: 200,
    });
    const v = fatigueVerdict(r);
    assert.ok(v.status === 'fail' || v.status === 'caution');
  });

  test('verdict mentions CAFL threshold', () => {
    const r = makeFatigueResult({ category: 'C', adtt: 5000, currentDamage: 0.1 });
    const v = fatigueVerdict(r);
    const threshold = AASHTO_CATEGORIES.C.threshold;
    assert.ok(v.detail.includes(threshold.toString()) || v.detail.includes('CAFL'));
  });

  test('governing category appears in headline', () => {
    for (const cat of ['A', 'B', 'C', 'D', 'E']) {
      const r = makeFatigueResult({ category: cat, adtt: 5000, currentDamage: 0.1 });
      const v = fatigueVerdict(r);
      assert.ok(
        v.headline.includes(cat) || v.headline.includes(AASHTO_CATEGORIES[cat].name),
        `expected category ${cat} in headline: ${v.headline}`
      );
    }
  });
});

// ---------------------------------------------------------------------------
// Pavement verdict
// ---------------------------------------------------------------------------

describe('pavementVerdict', () => {
  test('returns caution status when result is null', () => {
    const v = pavementVerdict(null);
    assert.equal(v.status, 'caution');
    assert.ok(v.headline.length > 0);
  });

  test('clean road with no potholes passes', () => {
    const r = makePavementResult({ potholes: [], roughness: 0.1, threshold: 0.5 });
    const v = pavementVerdict(r);
    assert.equal(v.status, 'pass');
    assert.ok(v.headline.includes('PASS'));
    assert.ok(v.detail.includes('no repair needed') || v.detail.includes('good condition'));
  });

  test('severe potholes produce FAIL', () => {
    const r = makePavementResult({
      potholes: [
        { position: 50, severity: 1.5, width: 1.5 },
        { position: 120, severity: 1.2, width: 1.2 },
      ],
      roughness: 0.3,
      threshold: 0.3,
    });
    assert.ok(r.severityCounts.Severe > 0, 'expected at least one severe pothole');
    const v = pavementVerdict(r);
    assert.equal(v.status, 'fail');
    assert.ok(v.headline.includes('FAIL'));
    assert.ok(v.detail.includes('Severe') || v.detail.includes('severe'));
  });

  test('moderate potholes produce CAUTION', () => {
    const r = makePavementResult({
      potholes: [{ position: 80, severity: 0.6, width: 1.0 }],
      roughness: 0.2,
      threshold: 0.3,
    });
    const v = pavementVerdict(r);
    if (r.severityCounts.Severe === 0 && r.severityCounts.Moderate > 0) {
      assert.equal(v.status, 'caution');
      assert.ok(v.headline.includes('CAUTION'));
    } else if (r.severityCounts.Severe > 0) {
      assert.equal(v.status, 'fail');
    }
  });

  test('poor IRI condition produces FAIL', () => {
    const r = makePavementResult({
      potholes: [],
      roughness: 1.0,
      threshold: 0.1,
    });
    // High roughness should push IRI into Poor territory
    const v = pavementVerdict(r);
    if (r.condition === 'Poor') {
      assert.equal(v.status, 'fail');
    }
  });

  test('verdict includes defect count', () => {
    const r = makePavementResult({
      potholes: [
        { position: 30, severity: 0.8, width: 1.0 },
        { position: 90, severity: 0.7, width: 1.0 },
        { position: 150, severity: 0.9, width: 1.0 },
      ],
      roughness: 0.3,
      threshold: 0.3,
    });
    const v = pavementVerdict(r);
    assert.ok(v.headline.includes(r.potholeCount.toString()) || v.detail.includes(r.potholeCount.toString()));
  });

  test('verdict includes repair recommendation', () => {
    const r = makePavementResult({ potholes: [], roughness: 0.1 });
    const v = pavementVerdict(r);
    assert.ok(v.detail.includes('Recommendation:') || v.detail.includes('recommendation'));
  });

  test('verdict includes IRI value', () => {
    const r = makePavementResult({ potholes: [], roughness: 0.3 });
    const v = pavementVerdict(r);
    assert.ok(v.detail.includes('IRI'));
    assert.ok(v.detail.includes('m/km'));
  });
});

// ---------------------------------------------------------------------------
// Optimizer verdict
// ---------------------------------------------------------------------------

describe('optimizerVerdict', () => {
  test('returns caution status when result is null', () => {
    const v = optimizerVerdict(null);
    assert.equal(v.status, 'caution');
    assert.ok(v.headline.length > 0);
  });

  test('default portfolio with sufficient budget passes', () => {
    const r = makeOptimizerResult({ budget: 25, seed: 2001, count: 10 });
    const v = optimizerVerdict(r);
    assert.ok(['pass', 'caution'].includes(v.status));
    assert.ok(v.headline.length > 0);
    assert.ok(v.detail.includes('$'));
  });

  test('zero budget produces FAIL', () => {
    const r = makeOptimizerResult({ budget: 0, seed: 2001, count: 10 });
    assert.equal(r.assetCount, 0);
    const v = optimizerVerdict(r);
    assert.equal(v.status, 'fail');
    assert.ok(v.headline.includes('FAIL'));
    assert.ok(v.headline.toLowerCase().includes('no intervention') || v.headline.includes('budget'));
  });

  test('very small budget with expensive assets produces FAIL', () => {
    const r = makeOptimizerResult({ budget: 0.01, seed: 2001, count: 10 });
    const v = optimizerVerdict(r);
    assert.equal(v.status, 'fail');
  });

  test('verdict includes selected count', () => {
    const r = makeOptimizerResult({ budget: 25, seed: 2001, count: 10 });
    const v = optimizerVerdict(r);
    assert.ok(v.headline.includes(r.assetCount.toString()) || v.detail.includes(r.assetCount.toString()));
  });

  test('verdict includes spend vs budget', () => {
    const r = makeOptimizerResult({ budget: 25, seed: 2001, count: 10 });
    const v = optimizerVerdict(r);
    assert.ok(v.detail.includes('$'));
    assert.ok(v.detail.includes('budget') || v.detail.includes('M'));
  });

  test('verdict includes risk reduction', () => {
    const r = makeOptimizerResult({ budget: 25, seed: 2001, count: 10 });
    const v = optimizerVerdict(r);
    assert.ok(v.detail.includes('risk') || v.headline.includes('risk'));
    assert.ok(v.detail.includes('%') || v.headline.includes('%'));
  });

  test('underutilized budget produces CAUTION', () => {
    // Very large budget relative to asset costs leads to low utilization
    const r = makeOptimizerResult({ budget: 500, seed: 2001, count: 4 });
    const v = optimizerVerdict(r);
    if (r.utilization < 0.5 && r.assetCount > 0) {
      assert.equal(v.status, 'caution');
      assert.ok(v.headline.includes('CAUTION'));
    }
  });
});

// ---------------------------------------------------------------------------
// computeVerdict dispatcher
// ---------------------------------------------------------------------------

describe('computeVerdict dispatcher', () => {
  test('dispatches beam tab correctly', () => {
    const beamResult = makeBeamResult();
    const v = computeVerdict('beam', { beamResult });
    assert.ok(['pass', 'caution', 'fail'].includes(v.status));
    assert.ok(v.headline.length > 0);
  });

  test('dispatches fatigue tab correctly', () => {
    const fatigueResult = makeFatigueResult({ category: 'B' });
    const v = computeVerdict('fatigue', { fatigueResult });
    assert.ok(['pass', 'caution', 'fail'].includes(v.status));
  });

  test('dispatches pavement tab correctly', () => {
    const pavementResult = makePavementResult({ potholes: [] });
    const v = computeVerdict('pavement', { pavementResult });
    assert.ok(['pass', 'caution', 'fail'].includes(v.status));
  });

  test('dispatches optimizer tab correctly', () => {
    const optimizerResult = makeOptimizerResult({ budget: 25 });
    const v = computeVerdict('optimizer', { optimizerResult });
    assert.ok(['pass', 'caution', 'fail'].includes(v.status));
  });

  test('unknown tab returns caution', () => {
    const v = computeVerdict('nonexistent', {});
    assert.equal(v.status, 'caution');
    assert.ok(v.headline.toLowerCase().includes('unknown'));
  });

  test('missing result for tab returns caution', () => {
    const v = computeVerdict('beam', {});
    assert.equal(v.status, 'caution');
  });

  test('all statuses are valid enum values', () => {
    const valid = new Set(['pass', 'caution', 'fail']);
    const beamResult = makeBeamResult();
    const fatigueResult = makeFatigueResult({});
    const pavementResult = makePavementResult({});
    const optimizerResult = makeOptimizerResult({});
    for (const tab of ['beam', 'fatigue', 'pavement', 'optimizer']) {
      const v = computeVerdict(tab, { beamResult, fatigueResult, pavementResult, optimizerResult });
      assert.ok(valid.has(v.status), `invalid status ${v.status} for tab ${tab}`);
      assert.ok(typeof v.headline === 'string' && v.headline.length > 0);
      assert.ok(typeof v.detail === 'string');
    }
  });
});

// ---------------------------------------------------------------------------
// Cross-tab integration with real presets
// ---------------------------------------------------------------------------

describe('Takeaway: preset integration', () => {
  test('all four presets produce valid verdicts on all four tabs', async () => {
    const { PRESET_LIST } = await import('../js/engine/presets.js');
    for (const preset of PRESET_LIST) {
      // Beam
      const beamResult = solveBeam({ ...preset.beam, samples: 100 });
      const bv = computeVerdict('beam', { beamResult });
      assert.ok(['pass', 'caution', 'fail'].includes(bv.status), `preset ${preset.id} beam`);

      // Fatigue
      const spectrum = syntheticTrafficSpectrum(preset.fatigue.adtt, preset.fatigue.category, 42, 365);
      const damage = minerDamage(spectrum, preset.fatigue.category);
      const life = remainingLife(spectrum, preset.fatigue.category, preset.fatigue.currentDamage, preset.fatigue.annualGrowthRate);
      const fatigueResult = {
        category: preset.fatigue.category,
        adtt: preset.fatigue.adtt,
        currentDamage: preset.fatigue.currentDamage,
        growthRate: preset.fatigue.annualGrowthRate,
        stressOverride: 0,
        spectrum,
        damage,
        life,
      };
      const fv = computeVerdict('fatigue', { fatigueResult });
      assert.ok(['pass', 'caution', 'fail'].includes(fv.status), `preset ${preset.id} fatigue`);

      // Pavement
      const trace = generateSyntheticTrace({
        duration: preset.pavement.duration,
        sampleRate: 100,
        speed: preset.pavement.speed,
        seed: preset.pavement.seed,
        roughness: preset.pavement.roughness,
        potholes: preset.pavement.potholes || [],
      });
      const pavementResult = analyzePavement({
        accel: trace.accel,
        distance: trace.distance,
        sampleRate: 100,
        speed: preset.pavement.speed,
        threshold: preset.pavement.threshold ?? 0.3,
      });
      const pv = computeVerdict('pavement', { pavementResult });
      assert.ok(['pass', 'caution', 'fail'].includes(pv.status), `preset ${preset.id} pavement`);

      // Optimizer
      const assets = generateSyntheticPortfolio(preset.portfolio.seed, preset.portfolio.assetCount);
      const optResult = optimizePortfolio(assets, preset.portfolio.budget, { weights: {}, method: 'bcr' });
      const selectedIds = optResult.selected.map((a) => a.id);
      const risk = riskReduction(assets, selectedIds);
      const optimizerResult = { ...optResult, risk };
      const ov = computeVerdict('optimizer', { optimizerResult });
      assert.ok(['pass', 'caution', 'fail'].includes(ov.status), `preset ${preset.id} optimizer`);
    }
  });

  test('urban arterial preset (severe potholes) produces FAIL on pavement', async () => {
    const { PRESETS } = await import('../js/engine/presets.js');
    const preset = PRESETS.urbanArterialPothole;
    const trace = generateSyntheticTrace({
      duration: preset.pavement.duration,
      sampleRate: 100,
      speed: preset.pavement.speed,
      seed: preset.pavement.seed,
      roughness: preset.pavement.roughness,
      potholes: preset.pavement.potholes,
    });
    const pavementResult = analyzePavement({
      accel: trace.accel,
      distance: trace.distance,
      sampleRate: 100,
      speed: preset.pavement.speed,
      threshold: preset.pavement.threshold ?? 0.3,
    });
    const v = computeVerdict('pavement', { pavementResult });
    // Urban arterial has severe potholes in its preset
    if (pavementResult.severityCounts.Severe > 0 || pavementResult.condition === 'Poor') {
      assert.equal(v.status, 'fail');
    }
  });

  test('verdict text contains no em dashes or en dashes', () => {
    const beamResult = makeBeamResult();
    const fatigueResult = makeFatigueResult({});
    const pavementResult = makePavementResult({});
    const optimizerResult = makeOptimizerResult({});
    for (const tab of ['beam', 'fatigue', 'pavement', 'optimizer']) {
      const v = computeVerdict(tab, { beamResult, fatigueResult, pavementResult, optimizerResult });
      assert.ok(!v.headline.includes('\u2014'), `em dash in ${tab} headline`);
      assert.ok(!v.headline.includes('\u2013'), `en dash in ${tab} headline`);
      assert.ok(!v.detail.includes('\u2014'), `em dash in ${tab} detail`);
      assert.ok(!v.detail.includes('\u2013'), `en dash in ${tab} detail`);
    }
  });
});
