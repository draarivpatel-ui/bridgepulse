/**
 * Beam Engine Tests
 * Deterministic tests for Euler-Bernoulli beam solver.
 * Uses node:test built-in test runner.
 */

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  solveBeam,
  mulberry32,
  midspanMomentSimple,
  midspanDeflectionSimple,
  shearAt,
  momentAt,
  deflectionAt,
} from '../js/engine/beam.js';

// ---------------------------------------------------------------------------
// Helper: floating point comparison
// ---------------------------------------------------------------------------
function approxEqual(actual, expected, tolerance = 1e-6) {
  const diff = Math.abs(actual - expected);
  const scale = Math.max(1, Math.abs(expected));
  assert.ok(
    diff <= tolerance * scale,
    `Expected ${actual} to be within ${tolerance * scale} of ${expected} (diff: ${diff})`
  );
}

// ---------------------------------------------------------------------------
// mulberry32 PRNG Tests
// ---------------------------------------------------------------------------

describe('mulberry32 PRNG', () => {
  test('returns values in [0, 1)', () => {
    const rand = mulberry32(42);
    for (let i = 0; i < 1000; i++) {
      const v = rand();
      assert.ok(v >= 0 && v < 1, `Value ${v} out of range [0,1)`);
    }
  });

  test('is deterministic with same seed', () => {
    const r1 = mulberry32(12345);
    const r2 = mulberry32(12345);
    for (let i = 0; i < 100; i++) {
      assert.equal(r1(), r2());
    }
  });

  test('produces different sequences for different seeds', () => {
    const r1 = mulberry32(1);
    const r2 = mulberry32(2);
    const seq1 = Array.from({ length: 10 }, () => r1());
    const seq2 = Array.from({ length: 10 }, () => r2());
    assert.notDeepEqual(seq1, seq2);
  });

  test('seed 0 works correctly', () => {
    const rand = mulberry32(0);
    const v = rand();
    assert.ok(v >= 0 && v < 1);
  });

  test('large seed values work', () => {
    const rand = mulberry32(0xffffffff);
    const v = rand();
    assert.ok(v >= 0 && v < 1);
  });

  test('distribution is roughly uniform', () => {
    const rand = mulberry32(99);
    const buckets = new Array(10).fill(0);
    for (let i = 0; i < 10000; i++) {
      const v = rand();
      buckets[Math.floor(v * 10)]++;
    }
    // Each bucket should have roughly 1000 entries (within 20%)
    for (const count of buckets) {
      assert.ok(count > 800 && count < 1200, `Bucket count ${count} outside expected range`);
    }
  });
});

// ---------------------------------------------------------------------------
// Beam Solver: Simply Supported with UDL only
// ---------------------------------------------------------------------------

describe('Beam: Simply Supported with UDL only', () => {
  const config = {
    supportType: 'simply-supported',
    L: 10,
    w: 20,
    pointLoads: [],
    E: 200e6,
    I: 0.005,
    c: 0.25,
    mBar: 1000,
    samples: 100,
  };

  const result = solveBeam(config);

  test('reactions are equal for symmetric UDL', () => {
    const expectedR = (config.w * config.L) / 2;
    approxEqual(result.reactions.R_A, expectedR, 1e-10);
    approxEqual(result.reactions.R_B, expectedR, 1e-10);
  });

  test('sum of reactions equals total load', () => {
    const totalLoad = config.w * config.L;
    approxEqual(result.reactions.R_A + result.reactions.R_B, totalLoad, 1e-10);
  });

  test('midspan moment equals wL^2/8', () => {
    const expected = (config.w * config.L * config.L) / 8;
    const midIdx = Math.floor(result.xs.length / 2);
    approxEqual(result.moment[midIdx], expected, 1e-6);
  });

  test('moment at supports is zero', () => {
    approxEqual(result.moment[0], 0, 1e-10);
    approxEqual(result.moment[result.moment.length - 1], 0, 1e-10);
  });

  test('shear at left support equals R_A', () => {
    approxEqual(result.shear[0], result.reactions.R_A, 1e-10);
  });

  test('shear at right support equals -R_B', () => {
    const lastIdx = result.shear.length - 1;
    approxEqual(result.shear[lastIdx], -result.reactions.R_B, 1e-6);
  });

  test('shear at midspan is zero for symmetric UDL', () => {
    const midIdx = Math.floor(result.shear.length / 2);
    approxEqual(result.shear[midIdx], 0, 1e-6);
  });

  test('max moment occurs at midspan', () => {
    const midIdx = Math.floor(result.moment.length / 2);
    approxEqual(result.maxMoment, result.moment[midIdx], 1e-6);
  });

  test('deflection at supports is zero', () => {
    approxEqual(result.deflection[0], 0, 1e-10);
    approxEqual(result.deflection[result.deflection.length - 1], 0, 1e-6);
  });

  test('midspan deflection matches 5wL^4/(384EI)', () => {
    const EI = config.E * config.I;
    const expected = (5 * config.w * Math.pow(config.L, 4)) / (384 * EI);
    const midIdx = Math.floor(result.deflection.length / 2);
    approxEqual(Math.abs(result.deflection[midIdx]), expected, 1e-4);
  });

  test('deflection is symmetric about midspan', () => {
    const n = result.deflection.length;
    for (let i = 0; i < n / 2; i++) {
      approxEqual(result.deflection[i], result.deflection[n - 1 - i], 1e-6);
    }
  });

  test('max deflection is at midspan', () => {
    const midIdx = Math.floor(result.deflection.length / 2);
    approxEqual(result.maxDeflection, Math.abs(result.deflection[midIdx]), 1e-6);
  });

  test('stress is proportional to moment', () => {
    for (let i = 0; i < result.moment.length; i++) {
      const expectedStress = (result.moment[i] * config.c) / config.I;
      approxEqual(result.stress[i], expectedStress, 1e-10);
    }
  });

  test('natural frequency f1 is computed when mBar > 0', () => {
    assert.ok(result.f1 !== null);
    assert.ok(result.f1 > 0);
    // Verify formula: f1 = (pi / (2*L^2)) * sqrt(E*I/mBar)
    // E is provided in kN/m^2 and converted to N/m^2 (Pa) internally (x1000)
    // so units are consistent with mBar in kg/m.
    const expected = (Math.PI / (2 * config.L * config.L)) * Math.sqrt((config.E * 1000 * config.I) / config.mBar);
    approxEqual(result.f1, expected, 1e-10);
  });

  test('deflection limit is L/800', () => {
    approxEqual(result.deflectionLimit, config.L / 800, 1e-10);
  });
});

// ---------------------------------------------------------------------------
// Beam Solver: Simply Supported with center point load
// ---------------------------------------------------------------------------

describe('Beam: Simply Supported with center point load', () => {
  const config = {
    supportType: 'simply-supported',
    L: 12,
    w: 0,
    pointLoads: [{ P: 100, a: 6 }],
    E: 200e6,
    I: 0.008,
    c: 0.3,
    samples: 200,
  };

  const result = solveBeam(config);

  test('reactions are equal for center point load', () => {
    approxEqual(result.reactions.R_A, 50, 1e-10);
    approxEqual(result.reactions.R_B, 50, 1e-10);
  });

  test('midspan moment equals PL/4', () => {
    const expected = (100 * 12) / 4; // 300 kN-m
    const midIdx = Math.floor(result.moment.length / 2);
    approxEqual(result.moment[midIdx], expected, 1e-6);
  });

  test('midspan deflection matches PL^3/(48EI)', () => {
    const EI = config.E * config.I;
    const expected = (100 * Math.pow(12, 3)) / (48 * EI);
    const midIdx = Math.floor(result.deflection.length / 2);
    approxEqual(Math.abs(result.deflection[midIdx]), expected, 1e-4);
  });

  test('moment diagram is triangular', () => {
    // Moment should increase linearly from 0 to midspan, then decrease
    const midIdx = Math.floor(result.moment.length / 2);
    for (let i = 1; i < midIdx; i++) {
      assert.ok(result.moment[i] >= result.moment[i - 1] - 1e-10, 'Moment should increase to midspan');
    }
    for (let i = midIdx + 1; i < result.moment.length; i++) {
      assert.ok(result.moment[i] <= result.moment[i - 1] + 1e-10, 'Moment should decrease after midspan');
    }
  });

  test('shear is constant on each side of point load', () => {
    // Left of load: V = R_A = 50
    // Right of load: V = -R_B = -50
    const loadIdx = result.xs.findIndex((x) => x >= 6);
    for (let i = 0; i < loadIdx - 1; i++) {
      approxEqual(result.shear[i], 50, 1e-6);
    }
    for (let i = loadIdx + 1; i < result.shear.length; i++) {
      approxEqual(result.shear[i], -50, 1e-6);
    }
  });

  test('deflection at supports is zero', () => {
    approxEqual(result.deflection[0], 0, 1e-10);
    approxEqual(result.deflection[result.deflection.length - 1], 0, 1e-6);
  });
});

// ---------------------------------------------------------------------------
// Beam Solver: Combined UDL + point loads
// ---------------------------------------------------------------------------

describe('Beam: Combined UDL + point loads', () => {
  const config = {
    supportType: 'simply-supported',
    L: 20,
    w: 15,
    pointLoads: [
      { P: 80, a: 5 },
      { P: 120, a: 10 },
      { P: 80, a: 15 },
    ],
    E: 200e6,
    I: 0.01,
    c: 0.4,
    samples: 200,
  };

  const result = solveBeam(config);

  test('equilibrium: R_A + R_B = total load', () => {
    const totalLoad = config.w * config.L + 80 + 120 + 80;
    approxEqual(result.reactions.R_A + result.reactions.R_B, totalLoad, 1e-10);
  });

  test('moment equilibrium about A', () => {
    // Sum of moments about A = 0
    // R_B * L = w*L*(L/2) + sum(P_i * a_i)
    const momentFromUDL = config.w * config.L * (config.L / 2);
    const momentFromPoints = 80 * 5 + 120 * 10 + 80 * 15;
    const expectedRB = (momentFromUDL + momentFromPoints) / config.L;
    approxEqual(result.reactions.R_B, expectedRB, 1e-10);
  });

  test('moment at supports is zero', () => {
    approxEqual(result.moment[0], 0, 1e-10);
    approxEqual(result.moment[result.moment.length - 1], 0, 1e-6);
  });

  test('deflection at supports is zero', () => {
    approxEqual(result.deflection[0], 0, 1e-10);
    approxEqual(result.deflection[result.deflection.length - 1], 0, 1e-6);
  });

  test('superposition: combined midspan moment matches formula', () => {
    // For symmetric loading (80@5, 120@10, 80@15 on L=20), midspan is at x=10
    // M_mid from UDL = wL^2/8 = 15*400/8 = 750
    // M_mid from center point load = PL/4 = 120*20/4 = 600
    // M_mid from point load P at position a (x=L/2):
    //   If a <= L/2: M = P*a*(L-L/2)/L = P*a/2
    //   If a > L/2:  M = P*(L-a)*(L/2)/L = P*(L-a)/2
    // For a=5:  M = 80*5/2 = 200
    // For a=15: M = 80*(20-15)/2 = 200
    const wTerm = (config.w * config.L * config.L) / 8; // 750
    const centerTerm = (120 * config.L) / 4; // 600
    const sideTerm = (80 * 5) / 2 + (80 * (20 - 15)) / 2; // 200 + 200 = 400
    const expected = wTerm + centerTerm + sideTerm; // 1750
    const midIdx = result.xs.findIndex((x) => Math.abs(x - 10) < 0.01);
    approxEqual(result.moment[midIdx], expected, 1e-4);
  });

  test('max stress occurs where max moment occurs', () => {
    const maxMomentIdx = result.moment.indexOf(Math.max(...result.moment));
    const maxStressIdx = result.stress.indexOf(Math.max(...result.stress));
    assert.equal(maxMomentIdx, maxStressIdx);
  });
});

// ---------------------------------------------------------------------------
// Beam Solver: Cantilever
// ---------------------------------------------------------------------------

describe('Beam: Cantilever with UDL', () => {
  const config = {
    supportType: 'cantilever',
    L: 8,
    w: 10,
    pointLoads: [],
    E: 200e6,
    I: 0.003,
    c: 0.2,
    samples: 100,
  };

  const result = solveBeam(config);

  test('reaction R_A equals total load', () => {
    approxEqual(result.reactions.R_A, config.w * config.L, 1e-10);
  });

  test('R_B is zero for cantilever', () => {
    approxEqual(result.reactions.R_B, 0, 1e-10);
  });

  test('fixed-end moment M_A equals wL^2/2', () => {
    const expected = (config.w * config.L * config.L) / 2;
    approxEqual(result.reactions.M_A, expected, 1e-10);
  });

  test('moment at fixed end equals -M_A', () => {
    approxEqual(result.moment[0], -result.reactions.M_A, 1e-6);
  });

  test('moment at free end is zero', () => {
    const lastIdx = result.moment.length - 1;
    approxEqual(result.moment[lastIdx], 0, 1e-6);
  });

  test('shear at fixed end equals -total load', () => {
    approxEqual(result.shear[0], -config.w * config.L, 1e-6);
  });

  test('shear at free end is zero', () => {
    const lastIdx = result.shear.length - 1;
    approxEqual(result.shear[lastIdx], 0, 1e-6);
  });

  test('deflection at fixed end is zero', () => {
    approxEqual(result.deflection[0], 0, 1e-10);
  });

  test('max deflection at free end matches wL^4/(8EI)', () => {
    const EI = config.E * config.I;
    const expected = (config.w * Math.pow(config.L, 4)) / (8 * EI);
    const lastIdx = result.deflection.length - 1;
    approxEqual(Math.abs(result.deflection[lastIdx]), expected, 1e-4);
  });

  test('max moment at fixed end matches wL^2/2', () => {
    const expected = (config.w * config.L * config.L) / 2;
    approxEqual(result.maxMoment, expected, 1e-6);
  });

  test('cantilever deflection is downward-negative for x > 0 (matches simply-supported sign)', () => {
    assert.equal(result.deflection[0], 0);
    for (let i = 1; i < result.deflection.length; i++) {
      assert.ok(result.deflection[i] < 0, `Expected negative deflection at i=${i}, got ${result.deflection[i]}`);
    }
  });

  test('cantilever uses AASHTO L/300 live-load deflection limit', () => {
    approxEqual(result.deflectionLimit, config.L / 300, 1e-10);
    assert.equal(result.deflectionLimitLabel, 'L/300');
  });
});

// ---------------------------------------------------------------------------
// Beam Solver: Cantilever with point load at free end
// ---------------------------------------------------------------------------

describe('Beam: Cantilever with point load at free end', () => {
  const config = {
    supportType: 'cantilever',
    L: 5,
    w: 0,
    pointLoads: [{ P: 50, a: 5 }],
    E: 200e6,
    I: 0.002,
    c: 0.15,
    samples: 100,
  };

  const result = solveBeam(config);

  test('reaction R_A equals point load', () => {
    approxEqual(result.reactions.R_A, 50, 1e-10);
  });

  test('fixed-end moment equals P*L', () => {
    approxEqual(result.reactions.M_A, 50 * 5, 1e-10);
  });

  test('moment at fixed end equals -P*L', () => {
    approxEqual(result.moment[0], -250, 1e-6);
  });

  test('moment varies linearly from -PL to 0', () => {
    // M(x) = -P*(L-x)
    for (let i = 0; i < result.xs.length; i++) {
      const x = result.xs[i];
      const expected = -50 * (5 - x);
      approxEqual(result.moment[i], expected, 1e-6);
    }
  });

  test('deflection at free end matches PL^3/(3EI)', () => {
    const EI = config.E * config.I;
    const expected = (50 * Math.pow(5, 3)) / (3 * EI);
    const lastIdx = result.deflection.length - 1;
    approxEqual(Math.abs(result.deflection[lastIdx]), expected, 1e-4);
  });

  test('shear is constant at -P along entire beam', () => {
    for (let i = 0; i < result.shear.length - 1; i++) {
      approxEqual(result.shear[i], -50, 1e-6);
    }
  });

  test('cantilever point-load deflection is downward-negative for x > 0', () => {
    assert.equal(result.deflection[0], 0);
    for (let i = 1; i < result.deflection.length; i++) {
      assert.ok(result.deflection[i] < 0, `Expected negative deflection at i=${i}, got ${result.deflection[i]}`);
    }
  });
});

// ---------------------------------------------------------------------------
// Beam Solver: Validation
// ---------------------------------------------------------------------------

describe('Beam: Input validation', () => {
  test('throws on invalid supportType', () => {
    assert.throws(() =>
      solveBeam({ supportType: 'invalid', L: 10, w: 5, E: 1e6, I: 0.01, c: 0.1 })
    );
  });

  test('throws on negative L', () => {
    assert.throws(() =>
      solveBeam({ supportType: 'simply-supported', L: -5, w: 5, E: 1e6, I: 0.01, c: 0.1 })
    );
  });

  test('throws on zero L', () => {
    assert.throws(() =>
      solveBeam({ supportType: 'simply-supported', L: 0, w: 5, E: 1e6, I: 0.01, c: 0.1 })
    );
  });

  test('throws on negative w', () => {
    assert.throws(() =>
      solveBeam({ supportType: 'simply-supported', L: 10, w: -5, E: 1e6, I: 0.01, c: 0.1 })
    );
  });

  test('throws on zero E', () => {
    assert.throws(() =>
      solveBeam({ supportType: 'simply-supported', L: 10, w: 5, E: 0, I: 0.01, c: 0.1 })
    );
  });

  test('throws on zero I', () => {
    assert.throws(() =>
      solveBeam({ supportType: 'simply-supported', L: 10, w: 5, E: 1e6, I: 0, c: 0.1 })
    );
  });

  test('throws on point load outside span', () => {
    assert.throws(() =>
      solveBeam({
        supportType: 'simply-supported', L: 10, w: 5, E: 1e6, I: 0.01, c: 0.1,
        pointLoads: [{ P: 100, a: 15 }],
      })
    );
  });

  test('throws on negative point load position', () => {
    assert.throws(() =>
      solveBeam({
        supportType: 'simply-supported', L: 10, w: 5, E: 1e6, I: 0.01, c: 0.1,
        pointLoads: [{ P: 100, a: -2 }],
      })
    );
  });
});

// ---------------------------------------------------------------------------
// Closed-form helper functions
// ---------------------------------------------------------------------------

describe('Beam: Closed-form helper functions', () => {
  test('midspanMomentSimple: P*L/4 + wL^2/8', () => {
    const result = midspanMomentSimple(100, 20, 10);
    const expected = (100 * 10) / 4 + (20 * 100) / 8;
    approxEqual(result, expected, 1e-10);
  });

  test('midspanMomentSimple: zero inputs give zero', () => {
    assert.equal(midspanMomentSimple(0, 0, 10), 0);
  });

  test('midspanDeflectionSimple: PL^3/(48EI) + 5wL^4/(384EI)', () => {
    const EI = 200e6 * 0.005;
    const result = midspanDeflectionSimple(100, 20, 10, EI);
    const expected = (100 * 1000) / (48 * EI) + (5 * 20 * 10000) / (384 * EI);
    approxEqual(result, expected, 1e-10);
  });

  test('midspanDeflectionSimple: zero inputs give zero', () => {
    assert.equal(midspanDeflectionSimple(0, 0, 10, 1e6), 0);
  });

  test('shearAt matches solveBeam shear', () => {
    const config = {
      supportType: 'simply-supported', L: 10, w: 20,
      pointLoads: [{ P: 50, a: 3 }], E: 200e6, I: 0.005, c: 0.25,
    };
    const result = solveBeam({ ...config, samples: 100 });
    const x = 4.0;
    const directShear = shearAt(config.supportType, x, config.L, config.w, config.pointLoads);
    // Find closest sample
    const idx = result.xs.findIndex((xs) => Math.abs(xs - x) < 0.06);
    approxEqual(directShear, result.shear[idx], 0.1);
  });

  test('momentAt matches solveBeam moment', () => {
    const config = {
      supportType: 'simply-supported', L: 10, w: 20,
      pointLoads: [], E: 200e6, I: 0.005, c: 0.25,
    };
    const x = 5.0;
    const directMoment = momentAt(config.supportType, x, config.L, config.w, config.pointLoads);
    const expected = (config.w * config.L * config.L) / 8; // midspan
    approxEqual(directMoment, expected, 1e-6);
  });

  test('deflectionAt matches solveBeam deflection', () => {
    const config = {
      supportType: 'simply-supported', L: 10, w: 20,
      pointLoads: [], E: 200e6, I: 0.005, c: 0.25,
    };
    const EI = config.E * config.I;
    const x = 5.0;
    const directDefl = deflectionAt(config.supportType, x, config.L, config.w, config.pointLoads, EI);
    const expected = (5 * config.w * Math.pow(config.L, 4)) / (384 * EI);
    approxEqual(Math.abs(directDefl), expected, 1e-6);
  });
});

// ---------------------------------------------------------------------------
// Beam Solver: AASHTO Deflection Check
// ---------------------------------------------------------------------------

describe('Beam: AASHTO L/800 deflection check', () => {
  test('stiff beam passes deflection check', () => {
    const result = solveBeam({
      supportType: 'simply-supported', L: 10, w: 5,
      pointLoads: [], E: 200e6, I: 0.1, c: 0.5, samples: 50,
    });
    assert.ok(result.deflectionPass);
    assert.ok(result.deflectionRatio < 1);
  });

  test('flexible beam fails deflection check', () => {
    const result = solveBeam({
      supportType: 'simply-supported', L: 30, w: 50,
      pointLoads: [{ P: 200, a: 15 }], E: 200e6, I: 0.001, c: 0.5, samples: 50,
    });
    assert.ok(!result.deflectionPass);
    assert.ok(result.deflectionRatio > 1);
  });

  test('deflectionRatio is liveLoadMaxDeflection / (L/800)', () => {
    const result = solveBeam({
      supportType: 'simply-supported', L: 15, w: 30,
      pointLoads: [{ P: 100, a: 7.5 }], E: 200e6, I: 0.01, c: 0.3, samples: 50,
    });
    approxEqual(result.deflectionRatio, result.liveLoadMaxDeflection / (15 / 800), 1e-10);
  });

  test('dead load alone does not fail the AASHTO L/800 live-load check', () => {
    // Heavy dead load with no live (point) loads: total deflection exceeds
    // L/800, but the AASHTO LRFD deflection criterion applies to live load only.
    const result = solveBeam({
      supportType: 'simply-supported', L: 15, w: 500,
      pointLoads: [], E: 200e6, I: 0.01, c: 0.3, samples: 50,
    });
    assert.ok(result.maxDeflection > result.deflectionLimit, 'total deflection exceeds L/800');
    assert.equal(result.liveLoadMaxDeflection, 0);
    assert.ok(result.deflectionPass);
    assert.equal(result.deflectionRatio, 0);
  });

  test('excessive live load fails the AASHTO L/800 check', () => {
    const result = solveBeam({
      supportType: 'simply-supported', L: 30, w: 0,
      pointLoads: [{ P: 2000, a: 15 }], E: 200e6, I: 0.001, c: 0.5, samples: 50,
    });
    assert.ok(!result.deflectionPass);
    assert.ok(result.deflectionRatio > 1);
  });
});

// ---------------------------------------------------------------------------
// Beam Solver: Natural Frequency
// ---------------------------------------------------------------------------

describe('Beam: Natural frequency', () => {
  test('f1 is null when mBar is 0', () => {
    const result = solveBeam({
      supportType: 'simply-supported', L: 10, w: 5,
      pointLoads: [], E: 200e6, I: 0.01, c: 0.3, mBar: 0, samples: 50,
    });
    assert.equal(result.f1, null);
  });

  test('f1 increases with EI', () => {
    const base = { supportType: 'simply-supported', L: 10, w: 5, pointLoads: [], c: 0.3, mBar: 1000, samples: 10 };
    const r1 = solveBeam({ ...base, E: 200e6, I: 0.01 });
    const r2 = solveBeam({ ...base, E: 200e6, I: 0.04 });
    assert.ok(r2.f1 > r1.f1);
  });

  test('f1 decreases with L^2', () => {
    const base = { supportType: 'simply-supported', w: 5, pointLoads: [], E: 200e6, I: 0.01, c: 0.3, mBar: 1000, samples: 10 };
    const r1 = solveBeam({ ...base, L: 10 });
    const r2 = solveBeam({ ...base, L: 20 });
    // f1 ~ 1/L^2, so doubling L should quarter f1
    approxEqual(r2.f1 / r1.f1, 0.25, 1e-6);
  });

  test('f1 decreases with sqrt(mBar)', () => {
    const base = { supportType: 'simply-supported', L: 10, w: 5, pointLoads: [], E: 200e6, I: 0.01, c: 0.3, samples: 10 };
    const r1 = solveBeam({ ...base, mBar: 1000 });
    const r2 = solveBeam({ ...base, mBar: 4000 });
    // f1 ~ 1/sqrt(mBar), so 4x mBar should halve f1
    approxEqual(r2.f1 / r1.f1, 0.5, 1e-6);
  });

  test('hand-worked regression: default Interstate preset yields ~1.81 Hz', () => {
    // Interstate Steel Girder preset beam: L=35 m, E=200e6 kN/m^2, I=0.085 m^4, mBar=8500 kg/m
    // Hand calculation:
    //   E = 200e6 kN/m^2 = 2e11 N/m^2 (Pa) after the kN -> N conversion
    //   E*I/mBar = 2e11 * 0.085 / 8500 = 2e6
    //   sqrt(E*I/mBar) = 1414.2136
    //   f1 = (pi / (2 * 35^2)) * 1414.2136 = (pi / 2450) * 1414.2136 = 1.8134 Hz
    // Regression guard: without the kN->N conversion f1 comes out ~32x too low (0.057 Hz).
    const result = solveBeam({
      supportType: 'simply-supported', L: 35, w: 45,
      pointLoads: [
        { P: 120, a: 12 }, { P: 120, a: 16 }, { P: 120, a: 24 }, { P: 120, a: 28 },
      ],
      E: 200e6, I: 0.085, c: 0.75, mBar: 8500, samples: 50,
    });
    approxEqual(result.f1, 1.8134, 1e-3);
    assert.ok(result.f1 > 1.7 && result.f1 < 1.9,
      `f1 ${result.f1} Hz outside expected 1.7-1.9 Hz band for the default bridge`);
  });

  test('cantilever first mode f1 uses beta1*L = 1.87510407 (~2.81x lower than simply-supported)', () => {
    const common = {
      L: 10, w: 10, pointLoads: [], E: 200e6, I: 0.01, c: 0.3, mBar: 2000, samples: 20,
    };
    const ss = solveBeam({ ...common, supportType: 'simply-supported' });
    const cant = solveBeam({ ...common, supportType: 'cantilever' });
    const beta1L = 1.87510407;
    const expectedCant = ((beta1L * beta1L) / (2 * Math.PI * common.L * common.L)) *
      Math.sqrt((common.E * 1000 * common.I) / common.mBar);
    approxEqual(cant.f1, expectedCant, 1e-8);
    // Ratio of simply-supported to cantilever mode-1 frequency is pi^2 / 1.87510407^2 ~ 2.8067
    approxEqual(ss.f1 / cant.f1, (Math.PI * Math.PI) / (beta1L * beta1L), 1e-6);
  });
});

// ---------------------------------------------------------------------------
// Beam Solver: Determinism
// ---------------------------------------------------------------------------

describe('Beam: Determinism', () => {
  test('same config produces identical results', () => {
    const config = {
      supportType: 'simply-supported', L: 25, w: 35,
      pointLoads: [{ P: 100, a: 8 }, { P: 150, a: 17 }],
      E: 200e6, I: 0.012, c: 0.4, mBar: 7000, samples: 150,
    };
    const r1 = solveBeam(config);
    const r2 = solveBeam(config);
    assert.deepEqual(r1.xs, r2.xs);
    assert.deepEqual(r1.shear, r2.shear);
    assert.deepEqual(r1.moment, r2.moment);
    assert.deepEqual(r1.deflection, r2.deflection);
    assert.deepEqual(r1.stress, r2.stress);
  });

  test('no Math.random in results across multiple runs', () => {
    const config = {
      supportType: 'cantilever', L: 12, w: 18,
      pointLoads: [{ P: 60, a: 12 }],
      E: 200e6, I: 0.006, c: 0.25, samples: 80,
    };
    const results = [];
    for (let i = 0; i < 5; i++) {
      results.push(solveBeam(config));
    }
    for (let i = 1; i < results.length; i++) {
      assert.deepEqual(results[0].moment, results[i].moment);
      assert.deepEqual(results[0].deflection, results[i].deflection);
    }
  });
});

// ---------------------------------------------------------------------------
// Beam Solver: Stress calculation
// ---------------------------------------------------------------------------

describe('Beam: Flexural stress sigma = M*c/I', () => {
  test('stress is zero where moment is zero', () => {
    const result = solveBeam({
      supportType: 'simply-supported', L: 10, w: 20,
      pointLoads: [], E: 200e6, I: 0.005, c: 0.25, samples: 100,
    });
    approxEqual(result.stress[0], 0, 1e-10);
    approxEqual(result.stress[result.stress.length - 1], 0, 1e-6);
  });

  test('max stress equals maxMoment * c / I', () => {
    const config = {
      supportType: 'simply-supported', L: 15, w: 25,
      pointLoads: [{ P: 80, a: 7.5 }], E: 200e6, I: 0.008, c: 0.35, samples: 100,
    };
    const result = solveBeam(config);
    const expectedMaxStress = (result.maxMoment * config.c) / config.I;
    approxEqual(result.maxStress, expectedMaxStress, 1e-10);
  });

  test('doubling c doubles stress', () => {
    const base = {
      supportType: 'simply-supported', L: 10, w: 20,
      pointLoads: [], E: 200e6, I: 0.005, samples: 50,
    };
    const r1 = solveBeam({ ...base, c: 0.2 });
    const r2 = solveBeam({ ...base, c: 0.4 });
    approxEqual(r2.maxStress / r1.maxStress, 2, 1e-10);
  });

  test('doubling I halves stress', () => {
    const base = {
      supportType: 'simply-supported', L: 10, w: 20,
      pointLoads: [], E: 200e6, c: 0.25, samples: 50,
    };
    const r1 = solveBeam({ ...base, I: 0.005 });
    const r2 = solveBeam({ ...base, I: 0.01 });
    approxEqual(r2.maxStress / r1.maxStress, 0.5, 1e-10);
  });

  test('liveLoadMaxStress excludes dead load w for cyclic fatigue handoff', () => {
    const deadOnly = solveBeam({
      supportType: 'simply-supported', L: 20, w: 40,
      pointLoads: [], E: 200e6, I: 0.05, c: 0.5, samples: 100,
    });
    assert.equal(deadOnly.liveLoadMaxStress, 0);
    assert.ok(deadOnly.maxStress > 0);

    const combined = solveBeam({
      supportType: 'simply-supported', L: 20, w: 40,
      pointLoads: [{ P: 100, a: 10 }], E: 200e6, I: 0.05, c: 0.5, samples: 100,
    });
    const expectedLiveStress = ((100 * 20) / 4) * (0.5 / 0.05);
    approxEqual(combined.liveLoadMaxStress, expectedLiveStress, 1e-6);
    assert.ok(combined.liveLoadMaxStress < combined.maxStress);
  });
});
