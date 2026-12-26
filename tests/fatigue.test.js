/**
 * Fatigue Engine Tests
 * Deterministic tests for S-N curve and Palmgren-Miner fatigue model.
 */

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  AASHTO_CATEGORIES,
  cyclesToFailure,
  stressRangeForCycles,
  generateSNcurve,
  minerDamage,
  remainingLife,
  constantAmplitudeLife,
  syntheticTrafficSpectrum,
  growthSensitivity,
} from '../js/engine/fatigue.js';

function approxEqual(actual, expected, tolerance = 1e-6) {
  const diff = Math.abs(actual - expected);
  const scale = Math.max(1, Math.abs(expected));
  assert.ok(
    diff <= tolerance * scale,
    `Expected ${actual} to be within ${tolerance * scale} of ${expected} (diff: ${diff})`
  );
}

// ---------------------------------------------------------------------------
// AASHTO Categories
// ---------------------------------------------------------------------------

describe('AASHTO Categories', () => {
  test('all five categories A-E exist', () => {
    for (const cat of ['A', 'B', 'C', 'D', 'E']) {
      assert.ok(AASHTO_CATEGORIES[cat], `Category ${cat} should exist`);
    }
  });

  test('each category has required properties', () => {
    for (const [key, cat] of Object.entries(AASHTO_CATEGORIES)) {
      assert.ok(cat.name, `${key} should have name`);
      assert.ok(cat.description, `${key} should have description`);
      assert.ok(cat.A > 0, `${key} should have positive A`);
      assert.ok(cat.m > 0, `${key} should have positive m`);
      assert.ok(cat.threshold > 0, `${key} should have positive threshold`);
    }
  });

  test('all categories have m=3.0 (AASHTO standard)', () => {
    for (const cat of Object.values(AASHTO_CATEGORIES)) {
      assert.equal(cat.m, 3.0);
    }
  });

  test('threshold decreases from A to E', () => {
    const thresholds = ['A', 'B', 'C', 'D', 'E'].map((c) => AASHTO_CATEGORIES[c].threshold);
    for (let i = 1; i < thresholds.length; i++) {
      assert.ok(thresholds[i] < thresholds[i - 1], `Threshold should decrease: ${thresholds}`);
    }
  });

  test('A value decreases from A to E', () => {
    const values = ['A', 'B', 'C', 'D', 'E'].map((c) => AASHTO_CATEGORIES[c].A);
    for (let i = 1; i < values.length; i++) {
      assert.ok(values[i] < values[i - 1], `A should decrease: ${values}`);
    }
  });

  test('exact AASHTO LRFD SI constants (Table 6.6.1.2.5-1, MPa^3)', () => {
    // Published AASHTO LRFD SI values. Regression guard against the previously
    // inflated constants (16x-31x too large) that overstated fatigue life.
    assert.equal(AASHTO_CATEGORIES.A.A, 8.20e12); // 820e10
    assert.equal(AASHTO_CATEGORIES.B.A, 3.93e12); // 393e10
    assert.equal(AASHTO_CATEGORIES.C.A, 1.44e12); // 144e10
    assert.equal(AASHTO_CATEGORIES.D.A, 7.20e11); // 72e10
    assert.equal(AASHTO_CATEGORIES.E.A, 3.60e11); // 36e10
  });
});

// ---------------------------------------------------------------------------
// cyclesToFailure (Basquin's Law)
// ---------------------------------------------------------------------------

describe('cyclesToFailure', () => {
  test('returns Infinity at or below threshold', () => {
    for (const [key, cat] of Object.entries(AASHTO_CATEGORIES)) {
      assert.equal(cyclesToFailure(cat.threshold, key), Infinity);
      assert.equal(cyclesToFailure(cat.threshold - 1, key), Infinity);
      assert.equal(cyclesToFailure(cat.threshold / 2, key), Infinity);
    }
  });

  test('returns Infinity for zero stress', () => {
    assert.equal(cyclesToFailure(0, 'A'), Infinity);
  });

  test('returns Infinity for negative stress', () => {
    assert.equal(cyclesToFailure(-10, 'A'), Infinity);
  });

  test('N = A / (Delta_sigma)^m above threshold', () => {
    const cat = AASHTO_CATEGORIES.C;
    const stress = 100; // Above threshold of 69
    const expected = cat.A / Math.pow(stress, cat.m);
    approxEqual(cyclesToFailure(stress, 'C'), expected, 1e-10);
  });

  test('higher stress gives fewer cycles', () => {
    const n1 = cyclesToFailure(80, 'C');
    const n2 = cyclesToFailure(120, 'C');
    assert.ok(n2 < n1, 'Higher stress should give fewer cycles');
  });

  test('doubling stress reduces N by factor of 8 (m=3)', () => {
    // Use stresses above category B threshold (110 MPa)
    const n1 = cyclesToFailure(120, 'B');
    const n2 = cyclesToFailure(240, 'B');
    approxEqual(n1 / n2, 8, 1e-10);
  });

  test('throws on unknown category', () => {
    assert.throws(() => cyclesToFailure(100, 'X'));
    assert.throws(() => cyclesToFailure(100, 'a'));
    assert.throws(() => cyclesToFailure(100, ''));
  });

  test('Category A has longest life at same stress', () => {
    const stress = 200; // Above all thresholds
    const lives = ['A', 'B', 'C', 'D', 'E'].map((c) => cyclesToFailure(stress, c));
    for (let i = 1; i < lives.length; i++) {
      assert.ok(lives[i] < lives[i - 1], `Category life should decrease A->E at ${stress} MPa`);
    }
  });

  test('specific known value: Category C at 100 MPa', () => {
    // AASHTO LRFD Table 6.6.1.2.5-1 (SI): Category C, A = 1.44e12 MPa^3
    // N = 1.44e12 / 100^3 = 1.44e12 / 1e6 = 1.44e6 cycles
    const N = cyclesToFailure(100, 'C');
    approxEqual(N, 1.44e6, 1e-6);
  });

  test('hand-worked N values for all categories at 200 MPa', () => {
    // N = A / sigma^3 with sigma = 200 MPa (above every category threshold)
    // A: 8.20e12 / 8e6 = 1.025e6
    // B: 3.93e12 / 8e6 = 4.9125e5
    // C: 1.44e12 / 8e6 = 1.80e5
    // D: 7.20e11 / 8e6 = 9.0e4
    // E: 3.60e11 / 8e6 = 4.5e4
    approxEqual(cyclesToFailure(200, 'A'), 1.025e6, 1e-10);
    approxEqual(cyclesToFailure(200, 'B'), 4.9125e5, 1e-10);
    approxEqual(cyclesToFailure(200, 'C'), 1.80e5, 1e-10);
    approxEqual(cyclesToFailure(200, 'D'), 9.0e4, 1e-10);
    approxEqual(cyclesToFailure(200, 'E'), 4.5e4, 1e-10);
  });
});

// ---------------------------------------------------------------------------
// stressRangeForCycles (inverse Basquin)
// ---------------------------------------------------------------------------

describe('stressRangeForCycles', () => {
  test('is inverse of cyclesToFailure', () => {
    for (const cat of ['A', 'B', 'C', 'D', 'E']) {
      const stress = 150;
      const N = cyclesToFailure(stress, cat);
      if (N !== Infinity) {
        const recovered = stressRangeForCycles(N, cat);
        approxEqual(recovered, stress, 1e-6);
      }
    }
  });

  test('returns Infinity for N=0', () => {
    assert.equal(stressRangeForCycles(0, 'A'), Infinity);
  });

  test('throws on unknown category', () => {
    assert.throws(() => stressRangeForCycles(1e6, 'Z'));
  });

  test('higher N gives lower stress', () => {
    const s1 = stressRangeForCycles(1e6, 'C');
    const s2 = stressRangeForCycles(1e8, 'C');
    assert.ok(s2 < s1);
  });
});

// ---------------------------------------------------------------------------
// generateSNcurve
// ---------------------------------------------------------------------------

describe('generateSNcurve', () => {
  test('returns requested number of points', () => {
    const curve = generateSNcurve('C', { points: 30 });
    assert.equal(curve.length, 30);
  });

  test('each point has deltaSigma and N', () => {
    const curve = generateSNcurve('B', { points: 20 });
    for (const pt of curve) {
      assert.ok('deltaSigma' in pt);
      assert.ok('N' in pt);
      assert.ok(pt.deltaSigma > 0);
    }
  });

  test('stress values are logarithmically spaced', () => {
    const curve = generateSNcurve('C', { minStress: 10, maxStress: 1000, points: 4 });
    // log10(10)=1, log10(1000)=3, so points at 10^1, 10^1.67, 10^2.33, 10^3
    const logs = curve.map((p) => Math.log10(p.deltaSigma));
    for (let i = 1; i < logs.length; i++) {
      approxEqual(logs[i] - logs[i - 1], logs[1] - logs[0], 1e-10);
    }
  });

  test('N is null (Infinity) below threshold', () => {
    const curve = generateSNcurve('E', { minStress: 1, maxStress: 100, points: 50 });
    const belowThreshold = curve.filter((p) => p.deltaSigma <= AASHTO_CATEGORIES.E.threshold);
    for (const pt of belowThreshold) {
      assert.equal(pt.N, null);
    }
  });

  test('throws on unknown category', () => {
    assert.throws(() => generateSNcurve('F'));
  });

  test('N decreases as stress increases', () => {
    const curve = generateSNcurve('C', { minStress: 70, maxStress: 500, points: 20 });
    const validPoints = curve.filter((p) => p.N !== null);
    for (let i = 1; i < validPoints.length; i++) {
      assert.ok(validPoints[i].N < validPoints[i - 1].N);
    }
  });
});

// ---------------------------------------------------------------------------
// minerDamage (Palmgren-Miner Rule)
// ---------------------------------------------------------------------------

describe('minerDamage', () => {
  test('D = sum(n_i / N_i)', () => {
    const spectrum = [
      { n: 1000, deltaSigma: 100 },
      { n: 500, deltaSigma: 150 },
    ];
    const result = minerDamage(spectrum, 'C');
    const N1 = cyclesToFailure(100, 'C');
    const N2 = cyclesToFailure(150, 'C');
    const expectedD = 1000 / N1 + 500 / N2;
    approxEqual(result.D, expectedD, 1e-10);
  });

  test('zero cycles gives zero damage', () => {
    const result = minerDamage([{ n: 0, deltaSigma: 100 }], 'C');
    assert.equal(result.D, 0);
    assert.ok(!result.failed);
  });

  test('below-threshold stress contributes zero damage', () => {
    const cat = AASHTO_CATEGORIES.C;
    const result = minerDamage([
      { n: 1e9, deltaSigma: cat.threshold - 10 },
    ], 'C');
    assert.equal(result.D, 0);
    assert.ok(!result.failed);
  });

  test('D >= 1 triggers failed flag', () => {
    // Create a spectrum that definitely exceeds D=1
    const cat = AASHTO_CATEGORIES.E;
    const N = cyclesToFailure(100, 'E');
    const result = minerDamage([
      { n: Math.ceil(N * 1.5), deltaSigma: 100 },
    ], 'E');
    assert.ok(result.D >= 1);
    assert.ok(result.failed);
  });

  test('D < 1 does not trigger failed flag', () => {
    const result = minerDamage([
      { n: 100, deltaSigma: 80 },
    ], 'A');
    assert.ok(result.D < 1);
    assert.ok(!result.failed);
  });

  test('Miner linearity: doubling all cycles doubles D', () => {
    const spectrum = [
      { n: 1000, deltaSigma: 90 },
      { n: 2000, deltaSigma: 120 },
    ];
    const d1 = minerDamage(spectrum, 'C').D;
    const doubled = spectrum.map((s) => ({ n: s.n * 2, deltaSigma: s.deltaSigma }));
    const d2 = minerDamage(doubled, 'C').D;
    approxEqual(d2 / d1, 2, 1e-10);
  });

  test('Miner linearity: splitting cycles preserves D', () => {
    const s1 = minerDamage([{ n: 5000, deltaSigma: 100 }], 'C').D;
    const s2 = minerDamage([
      { n: 2000, deltaSigma: 100 },
      { n: 3000, deltaSigma: 100 },
    ], 'C').D;
    approxEqual(s1, s2, 1e-10);
  });

  test('details array has correct structure', () => {
    const spectrum = [
      { n: 100, deltaSigma: 90 },
      { n: 200, deltaSigma: 110 },
    ];
    const result = minerDamage(spectrum, 'B');
    assert.equal(result.details.length, 2);
    for (const d of result.details) {
      assert.ok('n' in d);
      assert.ok('deltaSigma' in d);
      assert.ok('N' in d);
      assert.ok('damage' in d);
    }
  });

  test('empty spectrum gives zero damage', () => {
    const result = minerDamage([], 'C');
    assert.equal(result.D, 0);
    assert.ok(!result.failed);
  });

  test('throws on unknown category', () => {
    assert.throws(() => minerDamage([{ n: 100, deltaSigma: 100 }], 'Q'));
  });

  test('result includes category', () => {
    const result = minerDamage([{ n: 100, deltaSigma: 100 }], 'D');
    assert.equal(result.category, 'D');
  });

  test('failure threshold is exactly D >= 1', () => {
    // Construct spectrum where D is exactly 1
    const cat = AASHTO_CATEGORIES.C;
    const stress = 100;
    const N = cyclesToFailure(stress, 'C');
    // Use exactly N cycles
    const result = minerDamage([{ n: N, deltaSigma: stress }], 'C');
    approxEqual(result.D, 1.0, 1e-10);
    assert.ok(result.failed);
  });
});

// ---------------------------------------------------------------------------
// remainingLife
// ---------------------------------------------------------------------------

describe('remainingLife', () => {
  // Calibrated for the published AASHTO constants (Category C, A = 1.44e12) so
  // annual damage is ~0.19/year: the projection spans multiple years, which
  // makes growth rate and current damage measurably affect remaining life.
  // Annual damage per bin = n * sigma^3 / A:
  //   50000 * 120^3 / 1.44e12 = 0.060
  //   30000 * 150^3 / 1.44e12 = 0.070
  //   10000 * 200^3 / 1.44e12 = 0.056
  const spectrum = [
    { n: 50000, deltaSigma: 120 },
    { n: 30000, deltaSigma: 150 },
    { n: 10000, deltaSigma: 200 },
  ];

  test('returns Infinity when all stresses below threshold', () => {
    const lowStress = [{ n: 1e6, deltaSigma: 10 }];
    const result = remainingLife(lowStress, 'A', 0, 0);
    assert.equal(result.yearsRemaining, Infinity);
  });

  test('zero current damage with no growth', () => {
    const result = remainingLife(spectrum, 'C', 0, 0);
    assert.ok(result.yearsRemaining > 0);
    assert.ok(result.yearsRemaining < Infinity);
  });

  test('higher current damage reduces remaining life', () => {
    const r1 = remainingLife(spectrum, 'C', 0, 0);
    const r2 = remainingLife(spectrum, 'C', 0.5, 0);
    assert.ok(r2.yearsRemaining < r1.yearsRemaining);
  });

  test('positive growth rate reduces remaining life', () => {
    const r1 = remainingLife(spectrum, 'C', 0, 0);
    const r2 = remainingLife(spectrum, 'C', 0, 0.05);
    assert.ok(r2.yearsRemaining < r1.yearsRemaining);
  });

  test('zero annual damage gives infinite life', () => {
    const result = remainingLife([], 'C', 0, 0);
    assert.equal(result.yearsRemaining, Infinity);
    assert.equal(result.annualDamage, 0);
  });

  test('yearlyBreakdown has correct structure', () => {
    const result = remainingLife(spectrum, 'C', 0, 0.02, 50);
    if (result.yearlyBreakdown.length > 0) {
      for (const year of result.yearlyBreakdown) {
        assert.ok('year' in year);
        assert.ok('annualDamage' in year);
        assert.ok('cumulativeDamage' in year);
        assert.ok('growthFactor' in year);
      }
    }
  });

  test('cumulative damage increases monotonically', () => {
    const result = remainingLife(spectrum, 'C', 0, 0.02, 50);
    const breakdown = result.yearlyBreakdown;
    for (let i = 1; i < breakdown.length; i++) {
      assert.ok(breakdown[i].cumulativeDamage >= breakdown[i - 1].cumulativeDamage);
    }
  });

  test('growth factor compounds correctly', () => {
    const result = remainingLife(spectrum, 'C', 0, 0.03, 10);
    const breakdown = result.yearlyBreakdown;
    for (const year of breakdown) {
      const expected = Math.pow(1.03, year.year - 1);
      approxEqual(year.growthFactor, expected, 1e-10);
    }
  });

  test('already failed (D>=1) returns 0 years even when annual damage is 0', () => {
    const rActive = remainingLife(spectrum, 'C', 1.5, 0);
    assert.equal(rActive.yearsRemaining, 0);
    assert.equal(rActive.failed, true);
    assert.ok(rActive.projectedDamage >= 1);

    // Regression: below-threshold or empty spectrum must NOT return Infinity if D0 >= 1.0
    const rBelow = remainingLife([{ n: 1e6, deltaSigma: 10 }], 'A', 1.0, 0);
    assert.equal(rBelow.yearsRemaining, 0);
    assert.equal(rBelow.failed, true);
  });

  test('respects maxYears cap', () => {
    const veryLowDamage = [{ n: 1, deltaSigma: 70 }];
    const result = remainingLife(veryLowDamage, 'A', 0, 0, 5);
    assert.ok(result.yearlyBreakdown.length <= 5);
  });

  test('throws on unknown category', () => {
    assert.throws(() => remainingLife(spectrum, 'X', 0, 0));
  });
});

// ---------------------------------------------------------------------------
// constantAmplitudeLife
// ---------------------------------------------------------------------------

describe('constantAmplitudeLife', () => {
  test('life = N / cyclesPerYear', () => {
    const stress = 100;
    const cyclesPerYear = 1e6;
    const N = cyclesToFailure(stress, 'C');
    const expected = N / cyclesPerYear;
    approxEqual(constantAmplitudeLife(stress, cyclesPerYear, 'C'), expected, 1e-10);
  });

  test('returns Infinity below threshold', () => {
    const result = constantAmplitudeLife(10, 1e6, 'A');
    assert.equal(result, Infinity);
  });

  test('returns Infinity for zero cycles per year', () => {
    const result = constantAmplitudeLife(100, 0, 'C');
    assert.equal(result, Infinity);
  });

  test('higher stress gives shorter life', () => {
    const l1 = constantAmplitudeLife(80, 1e6, 'C');
    const l2 = constantAmplitudeLife(120, 1e6, 'C');
    assert.ok(l2 < l1);
  });

  test('doubling cycles per year halves life', () => {
    const l1 = constantAmplitudeLife(100, 1e6, 'C');
    const l2 = constantAmplitudeLife(100, 2e6, 'C');
    approxEqual(l2 / l1, 0.5, 1e-10);
  });
});

// ---------------------------------------------------------------------------
// syntheticTrafficSpectrum
// ---------------------------------------------------------------------------

describe('syntheticTrafficSpectrum', () => {
  test('is deterministic with same seed', () => {
    const s1 = syntheticTrafficSpectrum(1000, 'C', 42, 30);
    const s2 = syntheticTrafficSpectrum(1000, 'C', 42, 30);
    assert.deepEqual(s1, s2);
  });

  test('different seeds produce different spectra', () => {
    const s1 = syntheticTrafficSpectrum(1000, 'C', 1, 30);
    const s2 = syntheticTrafficSpectrum(1000, 'C', 2, 30);
    assert.notDeepEqual(s1, s2);
  });

  test('total cycles equals adtt * days', () => {
    const adtt = 500;
    const days = 10;
    const spectrum = syntheticTrafficSpectrum(adtt, 'C', 42, days);
    const total = spectrum.reduce((sum, s) => sum + s.n, 0);
    assert.equal(total, adtt * days);
  });

  test('all stress ranges are within category bounds', () => {
    const spectrum = syntheticTrafficSpectrum(1000, 'C', 42, 30);
    for (const s of spectrum) {
      assert.ok(s.deltaSigma >= 10, `Stress ${s.deltaSigma} below min`);
      assert.ok(s.deltaSigma <= 120, `Stress ${s.deltaSigma} above max`);
    }
  });

  test('higher ADTT produces more total cycles', () => {
    const s1 = syntheticTrafficSpectrum(100, 'C', 42, 10);
    const s2 = syntheticTrafficSpectrum(1000, 'C', 42, 10);
    const t1 = s1.reduce((sum, s) => sum + s.n, 0);
    const t2 = s2.reduce((sum, s) => sum + s.n, 0);
    assert.ok(t2 > t1);
  });

  test('returns non-empty spectrum for positive ADTT', () => {
    const spectrum = syntheticTrafficSpectrum(100, 'C', 42, 10);
    assert.ok(spectrum.length > 0);
  });

  test('each bin has positive cycle count', () => {
    const spectrum = syntheticTrafficSpectrum(1000, 'B', 42, 30);
    for (const s of spectrum) {
      assert.ok(s.n > 0);
    }
  });

  test('works for all categories', () => {
    for (const cat of ['A', 'B', 'C', 'D', 'E']) {
      const spectrum = syntheticTrafficSpectrum(500, cat, 42, 10);
      assert.ok(spectrum.length > 0, `Category ${cat} should produce spectrum`);
    }
  });

  test('zero ADTT gives empty spectrum', () => {
    const spectrum = syntheticTrafficSpectrum(0, 'C', 42, 10);
    assert.equal(spectrum.length, 0);
  });

  test('high ADTT annual spectrum scales exact total cycles without UI freeze', () => {
    const adtt = 18500;
    const days = 365;
    const expectedTotal = adtt * days;
    const t0 = performance.now();
    const spectrum = syntheticTrafficSpectrum(adtt, 'D', 42, days);
    const elapsed = performance.now() - t0;
    const total = spectrum.reduce((sum, s) => sum + s.n, 0);
    assert.equal(total, expectedTotal);
    assert.ok(elapsed < 50, `Expected bounded sampling < 50ms, took ${elapsed.toFixed(1)}ms`);
  });
});

// ---------------------------------------------------------------------------
// growthSensitivity
// ---------------------------------------------------------------------------

describe('growthSensitivity', () => {
  const spectrum = [
    { n: 5000, deltaSigma: 80 },
    { n: 3000, deltaSigma: 100 },
  ];

  test('returns result for each growth rate', () => {
    const rates = [0, 0.01, 0.02, 0.05];
    const result = growthSensitivity(spectrum, 'C', 0, rates);
    assert.equal(result.length, rates.length);
  });

  test('each result has required fields', () => {
    const result = growthSensitivity(spectrum, 'C', 0, [0, 0.02]);
    for (const r of result) {
      assert.ok('growthRate' in r);
      assert.ok('growthPercent' in r);
      assert.ok('yearsRemaining' in r);
      assert.ok('annualDamage' in r);
    }
  });

  test('higher growth rate gives shorter remaining life', () => {
    const result = growthSensitivity(spectrum, 'C', 0, [0, 0.02, 0.05]);
    for (let i = 1; i < result.length; i++) {
      if (result[i].yearsRemaining !== Infinity && result[i - 1].yearsRemaining !== Infinity) {
        assert.ok(result[i].yearsRemaining <= result[i - 1].yearsRemaining);
      }
    }
  });

  test('growthPercent is growthRate * 100', () => {
    const result = growthSensitivity(spectrum, 'C', 0, [0.03]);
    approxEqual(result[0].growthPercent, 3.0, 1e-10);
  });

  test('uses default growth rates when not specified', () => {
    const result = growthSensitivity(spectrum, 'C', 0);
    assert.equal(result.length, 5); // [0, 0.01, 0.02, 0.03, 0.05]
  });
});

// ---------------------------------------------------------------------------
// Fatigue: Determinism
// ---------------------------------------------------------------------------

describe('Fatigue: Determinism', () => {
  test('minerDamage is fully deterministic', () => {
    const spectrum = syntheticTrafficSpectrum(5000, 'D', 123, 365);
    const results = [];
    for (let i = 0; i < 5; i++) {
      results.push(minerDamage(spectrum, 'D'));
    }
    for (let i = 1; i < results.length; i++) {
      assert.equal(results[0].D, results[i].D);
    }
  });

  test('remainingLife is fully deterministic', () => {
    const spectrum = syntheticTrafficSpectrum(3000, 'C', 456, 365);
    const results = [];
    for (let i = 0; i < 5; i++) {
      results.push(remainingLife(spectrum, 'C', 0.2, 0.03));
    }
    for (let i = 1; i < results.length; i++) {
      assert.equal(results[0].yearsRemaining, results[i].yearsRemaining);
      assert.deepEqual(results[0].yearlyBreakdown, results[i].yearlyBreakdown);
    }
  });

  test('generateSNcurve is fully deterministic', () => {
    const c1 = generateSNcurve('B', { points: 50 });
    const c2 = generateSNcurve('B', { points: 50 });
    assert.deepEqual(c1, c2);
  });
});

// ---------------------------------------------------------------------------
// Fatigue: Category-specific behavior
// ---------------------------------------------------------------------------

describe('Fatigue: Category-specific behavior', () => {
  test('Category A has highest threshold (165 MPa)', () => {
    assert.equal(AASHTO_CATEGORIES.A.threshold, 165);
  });

  test('Category E has lowest threshold (31 MPa)', () => {
    assert.equal(AASHTO_CATEGORIES.E.threshold, 31);
  });

  test('same stress causes more damage in worse category', () => {
    const stress = 100;
    const n = 10000;
    const damages = ['A', 'B', 'C', 'D', 'E'].map(
      (cat) => minerDamage([{ n, deltaSigma: stress }], cat).D
    );
    // Filter out Infinity (below threshold for some categories)
    const validDamages = damages.filter((d) => d > 0);
    for (let i = 1; i < validDamages.length; i++) {
      assert.ok(validDamages[i] >= validDamages[i - 1],
        `Damage should increase or stay same from A to E: ${validDamages}`);
    }
  });

  test('Category E fails fastest under identical spectrum', () => {
    // Use high cycle count to ensure measurable damage within maxYears
    const spectrum = [{ n: 10000000, deltaSigma: 50 }];
    const lifeA = remainingLife(spectrum, 'A', 0, 0).yearsRemaining;
    const lifeE = remainingLife(spectrum, 'E', 0, 0).yearsRemaining;
    // At 50 MPa: A is below threshold (165), E is above (31)
    assert.equal(lifeA, Infinity);
    assert.ok(lifeE < Infinity);
  });
});
