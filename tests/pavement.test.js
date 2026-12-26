/**
 * Pavement Engine Tests
 * Deterministic tests for pothole detection and IRI estimation.
 */

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  generateSyntheticTrace,
  highPassFilter,
  rms,
  windowedRMS,
  detectPotholes,
  classifySeverity,
  estimateIRI,
  computeIRIFromProfile,
  parseAccelCSV,
  exportAccelCSV,
  analyzePavement,
} from '../js/engine/pavement.js';
import { PRESET_LIST, getPreset } from '../js/engine/presets.js';

function approxEqual(actual, expected, tolerance = 1e-6) {
  const diff = Math.abs(actual - expected);
  const scale = Math.max(1, Math.abs(expected));
  assert.ok(
    diff <= tolerance * scale,
    `Expected ${actual} to be within ${tolerance * scale} of ${expected} (diff: ${diff})`
  );
}

// ---------------------------------------------------------------------------
// generateSyntheticTrace
// ---------------------------------------------------------------------------

describe('generateSyntheticTrace', () => {
  test('returns correct number of samples', () => {
    const trace = generateSyntheticTrace({ duration: 10, sampleRate: 100 });
    assert.equal(trace.time.length, 1000);
    assert.equal(trace.accel.length, 1000);
    assert.equal(trace.distance.length, 1000);
  });

  test('is deterministic with same seed', () => {
    const t1 = generateSyntheticTrace({ duration: 5, seed: 42 });
    const t2 = generateSyntheticTrace({ duration: 5, seed: 42 });
    assert.deepEqual(t1.accel, t2.accel);
    assert.deepEqual(t1.time, t2.time);
    assert.deepEqual(t1.distance, t2.distance);
  });

  test('different seeds produce different traces', () => {
    const t1 = generateSyntheticTrace({ duration: 5, seed: 1 });
    const t2 = generateSyntheticTrace({ duration: 5, seed: 2 });
    assert.notDeepEqual(t1.accel, t2.accel);
  });

  test('time array starts at 0 and increments by 1/sampleRate', () => {
    const trace = generateSyntheticTrace({ duration: 2, sampleRate: 50 });
    assert.equal(trace.time[0], 0);
    approxEqual(trace.time[1] - trace.time[0], 1 / 50, 1e-10);
    approxEqual(trace.time[trace.time.length - 1], 2 - 1 / 50, 1e-10);
  });

  test('distance increases linearly with speed', () => {
    const speed = 20;
    const trace = generateSyntheticTrace({ duration: 5, speed, sampleRate: 10 });
    for (let i = 1; i < trace.distance.length; i++) {
      const expectedDelta = speed / 10;
      approxEqual(trace.distance[i] - trace.distance[i - 1], expectedDelta, 1e-10);
    }
  });

  test('gravity component is approximately 1g baseline', () => {
    const trace = generateSyntheticTrace({ duration: 5, roughness: 0, potholes: [], seed: 42 });
    // Mean should be close to 1.0 (gravity)
    const mean = trace.accel.reduce((a, b) => a + b, 0) / trace.accel.length;
    approxEqual(mean, 1.0, 0.01);
  });

  test('potholes create acceleration spikes', () => {
    const noPothole = generateSyntheticTrace({
      duration: 10, speed: 10, roughness: 0, potholes: [], seed: 42,
    });
    const withPothole = generateSyntheticTrace({
      duration: 10, speed: 10, roughness: 0, seed: 42,
      potholes: [{ position: 50, severity: 1.5, width: 1.0 }],
    });

    // Measure deviation from 1g baseline (gravity)
    const maxDevNoPothole = Math.max(...noPothole.accel.map((a) => Math.abs(a - 1.0)));
    const maxDevWithPothole = Math.max(...withPothole.accel.map((a) => Math.abs(a - 1.0)));
    assert.ok(maxDevWithPothole > maxDevNoPothole + 0.5,
      `Pothole deviation ${maxDevWithPothole} should exceed baseline ${maxDevNoPothole} by 0.5`);
  });

  test('higher roughness increases variance', () => {
    const smooth = generateSyntheticTrace({ duration: 5, roughness: 0.1, seed: 42 });
    const rough = generateSyntheticTrace({ duration: 5, roughness: 0.9, seed: 42 });
    const rmsSmooth = rms(smooth.accel.map((a) => a - 1));
    const rmsRough = rms(rough.accel.map((a) => a - 1));
    assert.ok(rmsRough > rmsSmooth);
  });

  test('returns metadata fields', () => {
    const trace = generateSyntheticTrace({ duration: 5, sampleRate: 200, speed: 25 });
    assert.equal(trace.sampleRate, 200);
    assert.equal(trace.speed, 25);
    assert.equal(trace.duration, 5);
  });

  test('zero duration gives empty arrays', () => {
    const trace = generateSyntheticTrace({ duration: 0 });
    assert.equal(trace.accel.length, 0);
  });
});

// ---------------------------------------------------------------------------
// highPassFilter
// ---------------------------------------------------------------------------

describe('highPassFilter', () => {
  test('removes DC component (gravity)', () => {
    // Constant 1g signal should be filtered to ~0
    const signal = new Array(1000).fill(1.0);
    const filtered = highPassFilter(signal, 100, 0.5);
    // After filter settles, output should approach 0
    const lastValue = filtered[filtered.length - 1];
    assert.ok(Math.abs(lastValue) < 0.01, `DC component not removed: ${lastValue}`);
  });

  test('preserves high-frequency content', () => {
    // 10 Hz sine wave should pass through mostly unchanged
    const sampleRate = 100;
    const freq = 10;
    const signal = [];
    for (let i = 0; i < 1000; i++) {
      signal.push(Math.sin(2 * Math.PI * freq * i / sampleRate));
    }
    const filtered = highPassFilter(signal, sampleRate, 0.5);
    // Skip initial transient, check amplitude is preserved
    const tail = filtered.slice(500);
    const maxAmp = Math.max(...tail.map(Math.abs));
    assert.ok(maxAmp > 0.8, `High frequency attenuated: max=${maxAmp}`);
  });

  test('output has same length as input', () => {
    const signal = [1, 2, 3, 4, 5];
    const filtered = highPassFilter(signal, 100);
    assert.equal(filtered.length, signal.length);
  });

  test('first output sample is 0', () => {
    const filtered = highPassFilter([5, 3, 1], 100);
    assert.equal(filtered[0], 0);
  });

  test('is deterministic', () => {
    const signal = Array.from({ length: 100 }, (_, i) => Math.sin(i * 0.1) + 1);
    const f1 = highPassFilter(signal, 100);
    const f2 = highPassFilter(signal, 100);
    assert.deepEqual(f1, f2);
  });

  test('handles empty input', () => {
    const filtered = highPassFilter([], 100);
    assert.equal(filtered.length, 0);
  });

  test('higher cutoff removes more low frequency', () => {
    // 1 Hz sine wave
    const signal = [];
    for (let i = 0; i < 1000; i++) {
      signal.push(Math.sin(2 * Math.PI * 1 * i / 100));
    }
    const lowCut = highPassFilter(signal, 100, 0.1);
    const highCut = highPassFilter(signal, 100, 5.0);
    const rmsLow = rms(lowCut.slice(500));
    const rmsHigh = rms(highCut.slice(500));
    assert.ok(rmsHigh < rmsLow, 'Higher cutoff should attenuate more');
  });
});

// ---------------------------------------------------------------------------
// rms
// ---------------------------------------------------------------------------

describe('rms', () => {
  test('computes correct RMS for known signal', () => {
    // RMS of [3, 4] = sqrt((9+16)/2) = sqrt(12.5) = 3.5355...
    approxEqual(rms([3, 4]), Math.sqrt(12.5), 1e-10);
  });

  test('RMS of constant signal equals the constant', () => {
    approxEqual(rms([5, 5, 5, 5]), 5, 1e-10);
  });

  test('RMS of zeros is zero', () => {
    assert.equal(rms([0, 0, 0]), 0);
  });

  test('RMS of empty array is zero', () => {
    assert.equal(rms([]), 0);
  });

  test('RMS is always non-negative', () => {
    assert.ok(rms([-1, -2, -3]) >= 0);
    assert.ok(rms([1, -1, 1, -1]) >= 0);
  });

  test('RMS of sine wave is amplitude/sqrt(2)', () => {
    const signal = [];
    for (let i = 0; i < 1000; i++) {
      signal.push(Math.sin(2 * Math.PI * i / 100));
    }
    approxEqual(rms(signal), 1 / Math.sqrt(2), 0.01);
  });

  test('RMS of [1, -1] is 1', () => {
    approxEqual(rms([1, -1]), 1, 1e-10);
  });
});

// ---------------------------------------------------------------------------
// windowedRMS
// ---------------------------------------------------------------------------

describe('windowedRMS', () => {
  test('returns array of windowed RMS values', () => {
    const accel = new Array(200).fill(0.5);
    const distance = accel.map((_, i) => i * 0.1);
    const result = windowedRMS(accel, distance, 50);
    assert.ok(result.length > 0);
    for (const r of result) {
      assert.ok('distance' in r);
      assert.ok('rms' in r);
      assert.ok('index' in r);
    }
  });

  test('constant signal gives constant RMS', () => {
    const accel = new Array(200).fill(2.0);
    const distance = accel.map((_, i) => i * 0.1);
    const result = windowedRMS(accel, distance, 50);
    for (const r of result) {
      approxEqual(r.rms, 2.0, 1e-10);
    }
  });

  test('result distances are within input range', () => {
    const accel = Array.from({ length: 200 }, (_, i) => Math.sin(i * 0.1));
    const distance = accel.map((_, i) => i * 0.15);
    const result = windowedRMS(accel, distance, 50);
    for (const r of result) {
      assert.ok(r.distance >= distance[0]);
      assert.ok(r.distance <= distance[distance.length - 1]);
    }
  });
});

// ---------------------------------------------------------------------------
// classifySeverity
// ---------------------------------------------------------------------------

describe('classifySeverity', () => {
  test('returns Low for small peaks', () => {
    assert.equal(classifySeverity(0.1), 'Low');
    assert.equal(classifySeverity(0.3), 'Low');
    assert.equal(classifySeverity(0.49), 'Low');
    assert.equal(classifySeverity(-0.3), 'Low');
  });

  test('returns Moderate for medium peaks', () => {
    assert.equal(classifySeverity(0.5), 'Moderate');
    assert.equal(classifySeverity(0.7), 'Moderate');
    assert.equal(classifySeverity(0.99), 'Moderate');
    assert.equal(classifySeverity(-0.7), 'Moderate');
  });

  test('returns Severe for large peaks', () => {
    assert.equal(classifySeverity(1.0), 'Severe');
    assert.equal(classifySeverity(1.5), 'Severe');
    assert.equal(classifySeverity(3.0), 'Severe');
    assert.equal(classifySeverity(-1.5), 'Severe');
  });

  test('boundary at 0.5 is Moderate', () => {
    assert.equal(classifySeverity(0.5), 'Moderate');
  });

  test('boundary at 1.0 is Severe', () => {
    assert.equal(classifySeverity(1.0), 'Severe');
  });

  test('handles negative values via absolute value', () => {
    assert.equal(classifySeverity(-0.3), classifySeverity(0.3));
    assert.equal(classifySeverity(-0.7), classifySeverity(0.7));
    assert.equal(classifySeverity(-1.5), classifySeverity(1.5));
  });
});

// ---------------------------------------------------------------------------
// detectPotholes
// ---------------------------------------------------------------------------

describe('detectPotholes', () => {
  test('detects single pothole in synthetic trace', () => {
    const trace = generateSyntheticTrace({
      duration: 10, speed: 10, roughness: 0.05, seed: 42,
      potholes: [{ position: 50, severity: 1.5, width: 1.0 }],
    });
    const filtered = highPassFilter(trace.accel, 100, 0.5);
    const potholes = detectPotholes(filtered, trace.distance, { threshold: 0.3 });

    assert.ok(potholes.length >= 1, 'Should detect at least one pothole');
    // Detected pothole should be near position 50m
    const nearest = potholes.reduce((best, p) =>
      Math.abs(p.distance - 50) < Math.abs(best.distance - 50) ? p : best
    );
    assert.ok(Math.abs(nearest.distance - 50) < 5, `Pothole at ${nearest.distance}, expected near 50`);
  });

  test('detects multiple potholes', () => {
    const trace = generateSyntheticTrace({
      duration: 20, speed: 10, roughness: 0.05, seed: 42,
      potholes: [
        { position: 30, severity: 1.2, width: 1.0 },
        { position: 80, severity: 1.0, width: 1.0 },
        { position: 150, severity: 1.5, width: 1.0 },
      ],
    });
    const filtered = highPassFilter(trace.accel, 100, 0.5);
    const potholes = detectPotholes(filtered, trace.distance, { threshold: 0.3, minClusterDist: 3 });

    assert.ok(potholes.length >= 2, `Should detect multiple potholes, got ${potholes.length}`);
  });

  test('no potholes detected in smooth trace', () => {
    const trace = generateSyntheticTrace({
      duration: 10, speed: 10, roughness: 0.02, seed: 42, potholes: [],
    });
    const filtered = highPassFilter(trace.accel, 100, 0.5);
    const potholes = detectPotholes(filtered, trace.distance, { threshold: 0.5 });

    assert.equal(potholes.length, 0);
  });

  test('higher threshold detects fewer potholes', () => {
    const trace = generateSyntheticTrace({
      duration: 15, speed: 10, roughness: 0.1, seed: 42,
      potholes: [
        { position: 40, severity: 0.6, width: 1.0 },
        { position: 100, severity: 1.5, width: 1.0 },
      ],
    });
    const filtered = highPassFilter(trace.accel, 100, 0.5);
    const lowThreshold = detectPotholes(filtered, trace.distance, { threshold: 0.2 });
    const highThreshold = detectPotholes(filtered, trace.distance, { threshold: 1.0 });

    assert.ok(highThreshold.length <= lowThreshold.length);
  });

  test('returns empty array for signal below threshold', () => {
    const accel = new Array(100).fill(0.01);
    const distance = accel.map((_, i) => i * 0.1);
    const potholes = detectPotholes(accel, distance, { threshold: 0.5 });
    assert.equal(potholes.length, 0);
  });

  test('each detected pothole has required fields', () => {
    const trace = generateSyntheticTrace({
      duration: 10, speed: 10, roughness: 0.05, seed: 42,
      potholes: [{ position: 50, severity: 1.5, width: 1.0 }],
    });
    const filtered = highPassFilter(trace.accel, 100, 0.5);
    const potholes = detectPotholes(filtered, trace.distance, { threshold: 0.3 });

    for (const p of potholes) {
      assert.ok('distance' in p);
      assert.ok('peakG' in p);
      assert.ok('peakIdx' in p);
      assert.ok('severity' in p);
      assert.ok('width' in p);
      assert.ok('startIdx' in p);
      assert.ok('endIdx' in p);
      assert.equal(trace.distance[p.peakIdx], p.distance);
      assert.equal(filtered[p.peakIdx], p.peakG);
      assert.ok(['Low', 'Moderate', 'Severe'].includes(p.severity));
    }
  });

  test('is deterministic', () => {
    const trace = generateSyntheticTrace({
      duration: 10, speed: 10, roughness: 0.1, seed: 42,
      potholes: [{ position: 50, severity: 1.0, width: 1.0 }],
    });
    const filtered = highPassFilter(trace.accel, 100, 0.5);
    const p1 = detectPotholes(filtered, trace.distance, { threshold: 0.3 });
    const p2 = detectPotholes(filtered, trace.distance, { threshold: 0.3 });
    assert.deepEqual(p1, p2);
  });

  test('severe pothole classified as Severe', () => {
    const trace = generateSyntheticTrace({
      duration: 10, speed: 10, roughness: 0.02, seed: 42,
      potholes: [{ position: 50, severity: 2.0, width: 1.0 }],
    });
    const filtered = highPassFilter(trace.accel, 100, 0.5);
    const potholes = detectPotholes(filtered, trace.distance, { threshold: 0.3 });

    assert.ok(potholes.length > 0);
    const maxPeak = Math.max(...potholes.map((p) => Math.abs(p.peakG)));
    const severeCount = potholes.filter((p) => p.severity === 'Severe').length;
    assert.ok(severeCount > 0 || maxPeak < 1.0, 'High severity pothole should be classified as Severe');
  });

  test('clustering merges nearby peaks', () => {
    // Create a signal with two very close peaks
    const accel = new Array(200).fill(0);
    accel[50] = 0.8;
    accel[55] = 0.9; // Close to first peak
    accel[150] = 1.2; // Far from others
    const distance = accel.map((_, i) => i * 0.05); // 0.05m per sample

    const potholes = detectPotholes(accel, distance, { threshold: 0.3, minClusterDist: 1.0 });
    // The two close peaks at idx 50 and 55 (0.25m apart) should merge into one
    assert.ok(potholes.length <= 2, `Expected at most 2 clusters, got ${potholes.length}`);
  });

  test('precision: no false positives on pure sine wave', () => {
    // Clean sine wave below threshold
    const accel = [];
    for (let i = 0; i < 500; i++) {
      accel.push(0.1 * Math.sin(2 * Math.PI * i / 50));
    }
    const distance = accel.map((_, i) => i * 0.1);
    const potholes = detectPotholes(accel, distance, { threshold: 0.3 });
    assert.equal(potholes.length, 0);
  });

  test('recall: detects all injected potholes above severity threshold', () => {
    const positions = [20, 60, 100, 140];
    const trace = generateSyntheticTrace({
      duration: 20, speed: 10, roughness: 0.02, seed: 42,
      potholes: positions.map((pos) => ({ position: pos, severity: 1.5, width: 1.0 })),
    });
    const filtered = highPassFilter(trace.accel, 100, 0.5);
    const detected = detectPotholes(filtered, trace.distance, { threshold: 0.3, minClusterDist: 3 });

    // Check recall: each injected pothole should have a detection nearby
    let recalled = 0;
    for (const pos of positions) {
      const found = detected.some((p) => Math.abs(p.distance - pos) < 5);
      if (found) recalled++;
    }
    const recall = recalled / positions.length;
    assert.ok(recall >= 0.75, `Recall ${(recall * 100).toFixed(0)}% below 75%`);
  });
});

// ---------------------------------------------------------------------------
// estimateIRI
// ---------------------------------------------------------------------------

describe('estimateIRI', () => {
  test('returns positive value for non-zero signal', () => {
    const accel = Array.from({ length: 500 }, (_, i) => 0.2 * Math.sin(i * 0.1));
    const iri = estimateIRI(accel, 15, 100);
    assert.ok(iri > 0);
  });

  test('returns minimum clamp value for zero signal', () => {
    const iri = estimateIRI(new Array(100).fill(0), 15, 100);
    assert.ok(iri >= 0.5);
  });

  test('higher RMS gives higher IRI', () => {
    const smooth = Array.from({ length: 500 }, (_, i) => 0.05 * Math.sin(i * 0.1));
    const rough = Array.from({ length: 500 }, (_, i) => 0.5 * Math.sin(i * 0.1));
    const iriSmooth = estimateIRI(smooth, 15, 100);
    const iriRough = estimateIRI(rough, 15, 100);
    assert.ok(iriRough > iriSmooth);
  });

  test('higher speed gives higher IRI estimate', () => {
    const accel = Array.from({ length: 500 }, (_, i) => 0.2 * Math.sin(i * 0.1));
    const iriSlow = estimateIRI(accel, 5, 100);
    const iriFast = estimateIRI(accel, 30, 100);
    assert.ok(iriFast > iriSlow);
  });

  test('IRI is clamped to maximum 20', () => {
    const accel = new Array(500).fill(10); // Extreme signal
    const iri = estimateIRI(accel, 40, 100);
    assert.ok(iri <= 20);
  });

  test('is deterministic', () => {
    const accel = Array.from({ length: 500 }, (_, i) => Math.sin(i * 0.05) * 0.3);
    const iri1 = estimateIRI(accel, 15, 100);
    const iri2 = estimateIRI(accel, 15, 100);
    assert.equal(iri1, iri2);
  });

  test('typical road roughness gives reasonable IRI range', () => {
    const trace = generateSyntheticTrace({ duration: 20, roughness: 0.3, seed: 42 });
    const filtered = highPassFilter(trace.accel, 100, 0.5);
    const iri = estimateIRI(filtered, 15, 100);
    assert.ok(iri >= 0.5 && iri <= 20, `IRI ${iri} outside reasonable range`);
  });
});

// ---------------------------------------------------------------------------
// computeIRIFromProfile
// ---------------------------------------------------------------------------

describe('computeIRIFromProfile', () => {
  test('flat profile gives near-zero IRI', () => {
    const profile = new Array(500).fill(0);
    const iri = computeIRIFromProfile(profile, 0.1, 15);
    assert.ok(iri < 0.5, `Flat profile IRI should be near zero, got ${iri}`);
  });

  test('rough profile gives higher IRI than smooth', () => {
    const smooth = Array.from({ length: 500 }, (_, i) => 0.001 * Math.sin(i * 0.05));
    const rough = Array.from({ length: 500 }, (_, i) => 0.02 * Math.sin(i * 0.05));
    const iriSmooth = computeIRIFromProfile(smooth, 0.1, 15);
    const iriRough = computeIRIFromProfile(rough, 0.1, 15);
    assert.ok(iriRough > iriSmooth);
  });

  test('returns non-negative value', () => {
    const profile = Array.from({ length: 200 }, (_, i) => Math.sin(i * 0.1) * 0.01);
    const iri = computeIRIFromProfile(profile, 0.1, 15);
    assert.ok(iri >= 0);
  });

  test('is deterministic', () => {
    const profile = Array.from({ length: 300 }, (_, i) => Math.sin(i * 0.03) * 0.005);
    const iri1 = computeIRIFromProfile(profile, 0.1, 20);
    const iri2 = computeIRIFromProfile(profile, 0.1, 20);
    assert.equal(iri1, iri2);
  });

  test('ASTM E1926 rectified slope is invariant to spatial sample rate', () => {
    // Regression: summing |z_s - z_u| per sample doubled IRI when halving dx.
    // Integrating |z_s_dot - z_u_dot| * dt converges across sample intervals.
    const lengthM = 100;
    const speed = 20;
    const sampleProfile = (dx) => {
      const n = Math.floor(lengthM / dx) + 1;
      const arr = new Array(n);
      for (let i = 0; i < n; i++) {
        const x = i * dx;
        arr[i] = 0.008 * Math.sin((2 * Math.PI * x) / 10) + 0.003 * Math.sin((2 * Math.PI * x) / 3);
      }
      return arr;
    };

    const iri10cm = computeIRIFromProfile(sampleProfile(0.1), 0.1, speed);
    const iri5cm = computeIRIFromProfile(sampleProfile(0.05), 0.05, speed);
    const iri25mm = computeIRIFromProfile(sampleProfile(0.025), 0.025, speed);

    assert.ok(iri10cm > 0 && iri5cm > 0 && iri25mm > 0);
    const ratio1 = iri5cm / iri10cm;
    const ratio2 = iri25mm / iri5cm;
    assert.ok(ratio1 > 0.85 && ratio1 < 1.15, `IRI drifted on 2x finer grid: ${iri10cm.toFixed(3)} vs ${iri5cm.toFixed(3)} (ratio ${ratio1.toFixed(3)})`);
    assert.ok(ratio2 > 0.90 && ratio2 < 1.10, `IRI drifted on 4x finer grid: ${iri5cm.toFixed(3)} vs ${iri25mm.toFixed(3)} (ratio ${ratio2.toFixed(3)})`);
  });

  test('handles empty or single-sample profile without NaN', () => {
    assert.equal(computeIRIFromProfile([], 0.1, 15), 0);
    assert.equal(computeIRIFromProfile([0.01], 0.1, 15), 0);
  });
});

// ---------------------------------------------------------------------------
// CSV Parse/Export
// ---------------------------------------------------------------------------

describe('CSV parse and export', () => {
  test('parseAccelCSV parses basic CSV', () => {
    const csv = '0.00,1.00\n0.01,1.05\n0.02,0.98\n';
    const parsed = parseAccelCSV(csv);
    assert.equal(parsed.time.length, 3);
    assert.equal(parsed.accel.length, 3);
    approxEqual(parsed.time[0], 0.0, 1e-10);
    approxEqual(parsed.accel[1], 1.05, 1e-10);
  });

  test('parseAccelCSV handles comments', () => {
    const csv = '# comment line\n0.00,1.00\n# another comment\n0.01,1.05\n';
    const parsed = parseAccelCSV(csv);
    assert.equal(parsed.time.length, 2);
  });

  test('parseAccelCSV handles distance column', () => {
    const csv = '0.00,1.00,0.0\n0.01,1.05,0.15\n0.02,0.98,0.30\n';
    const parsed = parseAccelCSV(csv);
    assert.ok(parsed.distance !== null);
    assert.equal(parsed.distance.length, 3);
    approxEqual(parsed.distance[2], 0.30, 1e-10);
  });

  test('parseAccelCSV returns null distance when not present', () => {
    const csv = '0.00,1.00\n0.01,1.05\n';
    const parsed = parseAccelCSV(csv);
    assert.equal(parsed.distance, null);
  });

  test('parseAccelCSV skips invalid rows', () => {
    const csv = '0.00,1.00\ninvalid,data\n0.01,1.05\n,,\n0.02,0.98\n';
    const parsed = parseAccelCSV(csv);
    assert.equal(parsed.time.length, 3);
  });

  test('parseAccelCSV handles empty input', () => {
    const parsed = parseAccelCSV('');
    assert.equal(parsed.time.length, 0);
    assert.equal(parsed.accel.length, 0);
  });

  test('parseAccelCSV handles various line endings', () => {
    const csv = '0.00,1.00\r\n0.01,1.05\r\n0.02,0.98\r\n';
    const parsed = parseAccelCSV(csv);
    assert.equal(parsed.time.length, 3);
  });

  test('exportAccelCSV produces parseable output', () => {
    const time = [0, 0.01, 0.02];
    const accel = [1.0, 1.05, 0.98];
    const csv = exportAccelCSV(time, accel);
    const parsed = parseAccelCSV(csv);
    assert.equal(parsed.time.length, 3);
    approxEqual(parsed.accel[1], 1.05, 1e-6);
  });

  test('exportAccelCSV with distance round-trips', () => {
    const time = [0, 0.01, 0.02];
    const accel = [1.0, 1.05, 0.98];
    const distance = [0, 0.15, 0.30];
    const csv = exportAccelCSV(time, accel, distance);
    const parsed = parseAccelCSV(csv);
    assert.ok(parsed.distance !== null);
    approxEqual(parsed.distance[2], 0.30, 1e-6);
  });

  test('exportAccelCSV includes header', () => {
    const csv = exportAccelCSV([0], [1]);
    assert.ok(csv.startsWith('time,accel'));
  });

  test('round-trip preserves values within tolerance', () => {
    const trace = generateSyntheticTrace({ duration: 2, sampleRate: 50, seed: 42 });
    const csv = exportAccelCSV(trace.time, trace.accel, trace.distance);
    const parsed = parseAccelCSV(csv);
    assert.equal(parsed.time.length, trace.time.length);
    for (let i = 0; i < trace.accel.length; i++) {
      approxEqual(parsed.accel[i], trace.accel[i], 1e-5);
    }
  });
});

// ---------------------------------------------------------------------------
// analyzePavement (full pipeline)
// ---------------------------------------------------------------------------

describe('analyzePavement', () => {
  test('returns all expected fields', () => {
    const trace = generateSyntheticTrace({ duration: 5, seed: 42 });
    const result = analyzePavement({
      accel: trace.accel,
      distance: trace.distance,
      sampleRate: 100,
      speed: 15,
    });

    assert.ok('filtered' in result);
    assert.ok('distance' in result);
    assert.ok('rms' in result);
    assert.ok('rmsWindows' in result);
    assert.ok('potholes' in result);
    assert.ok('potholeCount' in result);
    assert.ok('severityCounts' in result);
    assert.ok('iri' in result);
    assert.ok('condition' in result);
  });

  test('severityCounts has Low, Moderate, Severe keys', () => {
    const trace = generateSyntheticTrace({ duration: 5, seed: 42 });
    const result = analyzePavement({ accel: trace.accel, sampleRate: 100, speed: 15 });
    assert.ok('Low' in result.severityCounts);
    assert.ok('Moderate' in result.severityCounts);
    assert.ok('Severe' in result.severityCounts);
  });

  test('potholeCount equals potholes array length', () => {
    const trace = generateSyntheticTrace({
      duration: 10, speed: 10, roughness: 0.05, seed: 42,
      potholes: [{ position: 50, severity: 1.5, width: 1.0 }],
    });
    const result = analyzePavement({
      accel: trace.accel, distance: trace.distance, sampleRate: 100, speed: 10, threshold: 0.3,
    });
    assert.equal(result.potholeCount, result.potholes.length);
  });

  test('severityCounts sum equals potholeCount', () => {
    const trace = generateSyntheticTrace({
      duration: 15, speed: 10, roughness: 0.1, seed: 42,
      potholes: [
        { position: 30, severity: 0.6, width: 1.0 },
        { position: 80, severity: 1.5, width: 1.0 },
      ],
    });
    const result = analyzePavement({
      accel: trace.accel, distance: trace.distance, sampleRate: 100, speed: 10, threshold: 0.3,
    });
    const sum = result.severityCounts.Low + result.severityCounts.Moderate + result.severityCounts.Severe;
    assert.equal(sum, result.potholeCount);
  });

  test('condition is Good for smooth road', () => {
    const trace = generateSyntheticTrace({ duration: 10, roughness: 0.05, seed: 42, potholes: [] });
    const result = analyzePavement({ accel: trace.accel, sampleRate: 100, speed: 15 });
    assert.equal(result.condition, 'Good');
  });

  test('condition degrades with roughness', () => {
    const smooth = generateSyntheticTrace({ duration: 10, roughness: 0.05, seed: 42 });
    const rough = generateSyntheticTrace({ duration: 10, roughness: 0.9, seed: 42 });
    const r1 = analyzePavement({ accel: smooth.accel, sampleRate: 100, speed: 15 });
    const r2 = analyzePavement({ accel: rough.accel, sampleRate: 100, speed: 15 });
    // Rougher road should have higher IRI
    assert.ok(r2.iri > r1.iri);
  });

  test('generates distance array when not provided', () => {
    const trace = generateSyntheticTrace({ duration: 5, seed: 42 });
    const result = analyzePavement({ accel: trace.accel, sampleRate: 100, speed: 20 });
    assert.ok(result.distance.length === trace.accel.length);
    // Distance should increase by speed/sampleRate per sample
    approxEqual(result.distance[1] - result.distance[0], 20 / 100, 1e-10);
  });

  test('is fully deterministic', () => {
    const trace = generateSyntheticTrace({ duration: 5, seed: 42 });
    const r1 = analyzePavement({ accel: trace.accel, sampleRate: 100, speed: 15 });
    const r2 = analyzePavement({ accel: trace.accel, sampleRate: 100, speed: 15 });
    assert.equal(r1.iri, r2.iri);
    assert.equal(r1.rms, r2.rms);
    assert.deepEqual(r1.potholes, r2.potholes);
    assert.equal(r1.condition, r2.condition);
  });

  test('filtered output has same length as input', () => {
    const trace = generateSyntheticTrace({ duration: 3, seed: 42 });
    const result = analyzePavement({ accel: trace.accel, sampleRate: 100, speed: 15 });
    assert.equal(result.filtered.length, trace.accel.length);
  });

  test('RMS of filtered signal is non-negative', () => {
    const trace = generateSyntheticTrace({ duration: 5, seed: 42 });
    const result = analyzePavement({ accel: trace.accel, sampleRate: 100, speed: 15 });
    assert.ok(result.rms >= 0);
  });
});

// ---------------------------------------------------------------------------
// Pavement: Detection precision/recall metrics
// ---------------------------------------------------------------------------

describe('Pavement: Detection metrics', () => {
  test('precision: detected potholes correspond to real features', () => {
    // Generate trace with known pothole at specific position
    const trace = generateSyntheticTrace({
      duration: 10, speed: 10, roughness: 0.02, seed: 42,
      potholes: [{ position: 50, severity: 1.5, width: 1.0 }],
    });
    const filtered = highPassFilter(trace.accel, 100, 0.5);
    const detected = detectPotholes(filtered, trace.distance, { threshold: 0.3 });

    // All detections should be near the real pothole (within 10m)
    for (const d of detected) {
      assert.ok(Math.abs(d.distance - 50) < 10,
        `False positive at ${d.distance}m (real pothole at 50m)`);
    }
  });

  test('recall: strong potholes are always detected', () => {
    const positions = [25, 75, 125, 175];
    const trace = generateSyntheticTrace({
      duration: 25, speed: 10, roughness: 0.02, seed: 42,
      potholes: positions.map((pos) => ({ position: pos, severity: 2.0, width: 1.5 })),
    });
    const filtered = highPassFilter(trace.accel, 100, 0.5);
    const detected = detectPotholes(filtered, trace.distance, { threshold: 0.3, minClusterDist: 3 });

    let recalled = 0;
    for (const pos of positions) {
      if (detected.some((p) => Math.abs(p.distance - pos) < 5)) recalled++;
    }
    assert.equal(recalled, positions.length, 'All strong potholes should be detected');
  });

  test('F1 score is reasonable for moderate difficulty scenario', () => {
    const positions = [30, 70, 110, 150, 190];
    const trace = generateSyntheticTrace({
      duration: 25, speed: 10, roughness: 0.08, seed: 42,
      potholes: positions.map((pos) => ({ position: pos, severity: 1.2, width: 1.0 })),
    });
    const filtered = highPassFilter(trace.accel, 100, 0.5);
    const detected = detectPotholes(filtered, trace.distance, { threshold: 0.3, minClusterDist: 3 });

    // Compute precision and recall
    let truePositives = 0;
    for (const d of detected) {
      if (positions.some((pos) => Math.abs(d.distance - pos) < 5)) truePositives++;
    }
    const precision = detected.length > 0 ? truePositives / detected.length : 0;
    const recall = truePositives / positions.length;
    const f1 = precision + recall > 0 ? (2 * precision * recall) / (precision + recall) : 0;

    assert.ok(f1 >= 0.5, `F1 score ${f1.toFixed(2)} below 0.5 (P=${precision.toFixed(2)}, R=${recall.toFixed(2)})`);
  });
});

// ---------------------------------------------------------------------------
// Pavement: Preset accuracy regression tests
// ---------------------------------------------------------------------------

describe('Pavement: Preset accuracy', () => {
  function analyzePreset(preset) {
    const cfg = preset.pavement;
    const trace = generateSyntheticTrace(cfg);
    return analyzePavement({
      accel: trace.accel,
      distance: trace.distance,
      sampleRate: cfg.sampleRate,
      speed: cfg.speed,
      threshold: 0.3,
    });
  }

  test('clean traces (0 planted potholes) produce zero false positives', () => {
    // Regression: drawing harmonic frequencies/phases per sample produced
    // white-noise texture and 30+ false-positive detections on clean roads.
    for (const roughness of [0.15, 0.4, 0.55, 0.75, 1.0]) {
      for (const seed of [1, 42, 999, 1001, 12345]) {
        const trace = generateSyntheticTrace({
          duration: 30, sampleRate: 100, speed: 20, seed, roughness, potholes: [],
        });
        const filtered = highPassFilter(trace.accel, 100, 0.5);
        const detected = detectPotholes(filtered, trace.distance, { threshold: 0.3, sampleRate: 100 });
        assert.equal(detected.length, 0,
          `roughness=${roughness} seed=${seed}: expected 0 detections, got ${detected.length}`);
      }
    }
  });

  test('road texture is smooth, not white noise (harmonics drawn once per trace)', () => {
    // Regression guard for the white-noise bug. Lag-1 autocorrelation of the
    // filtered clean trace: ~0.80 for smooth per-trace harmonics vs ~0.0 when
    // frequencies/phases are (incorrectly) redrawn per sample.
    const trace = generateSyntheticTrace({
      duration: 10, sampleRate: 100, speed: 15, seed: 42, roughness: 0.75, potholes: [],
    });
    const filtered = highPassFilter(trace.accel, 100, 0.5);
    const mean = filtered.reduce((a, b) => a + b, 0) / filtered.length;
    let num = 0;
    let den = 0;
    for (let i = 0; i < filtered.length; i++) {
      const d = filtered[i] - mean;
      den += d * d;
      if (i > 0) num += d * (filtered[i - 1] - mean);
    }
    const lag1 = num / den;
    assert.ok(lag1 > 0.5, `texture is white noise (lag-1 autocorrelation ${lag1.toFixed(3)})`);
  });

  test('each preset detects roughly its planted pothole count', () => {
    for (const preset of PRESET_LIST) {
      const planted = preset.pavement.potholes.length;
      const result = analyzePreset(preset);
      // Small tolerance for cluster merging/splitting at trace edges
      assert.ok(Math.abs(result.potholeCount - planted) <= 1,
        `${preset.id}: planted ${planted}, detected ${result.potholeCount}`);
    }
  });

  test('Interstate preset (0 planted potholes) detects 0 and reports Good', () => {
    const result = analyzePreset(getPreset('interstate-steel-girder'));
    assert.equal(result.potholeCount, 0);
    assert.equal(result.condition, 'Good');
  });

  test('Urban Arterial preset reports Poor condition (severe deterioration)', () => {
    // The guided demo describes this preset as "severe deterioration".
    const result = analyzePreset(getPreset('urban-arterial-pothole'));
    assert.equal(result.condition, 'Poor');
    assert.ok(result.iri > 4.0, `IRI ${result.iri.toFixed(2)} should exceed 4.0 for Poor`);
    assert.ok(result.potholeCount >= 7,
      `expected roughly 8 detections, got ${result.potholeCount}`);
  });

  test('preset IRI values land in realistic m/km bands', () => {
    // Well-maintained interstate ~1-2, deteriorated urban arterial ~5-8.
    const interstate = analyzePreset(getPreset('interstate-steel-girder'));
    const urban = analyzePreset(getPreset('urban-arterial-pothole'));
    assert.ok(interstate.iri >= 0.5 && interstate.iri < 2.5,
      `Interstate IRI ${interstate.iri.toFixed(2)} outside 0.5-2.5`);
    assert.ok(urban.iri > 4.0 && urban.iri <= 20,
      `Urban Arterial IRI ${urban.iri.toFixed(2)} outside 4-20`);
    assert.ok(urban.iri > interstate.iri);
  });
});
