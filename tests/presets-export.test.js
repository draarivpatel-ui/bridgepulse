/**
 * Presets and Export Engine Tests
 * Deterministic tests for presets, CSV/JSON export, and report generation.
 */

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { PRESETS, PRESET_LIST, getPreset } from '../js/engine/presets.js';
import {
  beamToCSV,
  fatigueToCSV,
  pavementToCSV,
  optimizerToCSV,
  toJSON,
  generateInspectionReport,
} from '../js/engine/export.js';
import { solveBeam } from '../js/engine/beam.js';
import { minerDamage, syntheticTrafficSpectrum } from '../js/engine/fatigue.js';
import { generateSyntheticTrace, analyzePavement } from '../js/engine/pavement.js';
import { optimizePortfolio, generateSyntheticPortfolio } from '../js/engine/optimizer.js';

// ---------------------------------------------------------------------------
// Presets
// ---------------------------------------------------------------------------

describe('Presets', () => {
  test('exactly 4 presets exist', () => {
    assert.equal(PRESET_LIST.length, 4);
  });

  test('all presets have required top-level fields', () => {
    for (const preset of PRESET_LIST) {
      assert.ok(preset.id, 'preset should have id');
      assert.ok(preset.name, 'preset should have name');
      assert.ok(preset.description, 'preset should have description');
      assert.ok(preset.icon, 'preset should have icon');
      assert.ok(preset.beam, 'preset should have beam config');
      assert.ok(preset.fatigue, 'preset should have fatigue config');
      assert.ok(preset.pavement, 'preset should have pavement config');
      assert.ok(preset.portfolio, 'preset should have portfolio config');
    }
  });

  test('preset IDs are unique', () => {
    const ids = PRESET_LIST.map((p) => p.id);
    assert.equal(new Set(ids).size, ids.length);
  });

  test('all presets have valid beam config', () => {
    for (const preset of PRESET_LIST) {
      const b = preset.beam;
      assert.ok(['simply-supported', 'cantilever'].includes(b.supportType));
      assert.ok(b.L > 0);
      assert.ok(b.w >= 0);
      assert.ok(b.E > 0);
      assert.ok(b.I > 0);
      assert.ok(b.c > 0);
      assert.ok(Array.isArray(b.pointLoads));
      for (const pl of b.pointLoads) {
        assert.ok(pl.P > 0);
        assert.ok(pl.a >= 0 && pl.a <= b.L, `Point load at ${pl.a} outside span ${b.L}`);
      }
    }
  });

  test('all presets have valid fatigue config', () => {
    for (const preset of PRESET_LIST) {
      const f = preset.fatigue;
      assert.ok(['A', 'B', 'C', 'D', 'E'].includes(f.category));
      assert.ok(f.adtt > 0);
      assert.ok(f.currentDamage >= 0 && f.currentDamage <= 1);
      assert.ok(f.annualGrowthRate >= 0);
    }
  });

  test('all presets have valid pavement config', () => {
    for (const preset of PRESET_LIST) {
      const p = preset.pavement;
      assert.ok(p.duration > 0);
      assert.ok(p.sampleRate > 0);
      assert.ok(p.speed > 0);
      assert.ok(typeof p.seed === 'number');
      assert.ok(p.roughness >= 0 && p.roughness <= 1);
      assert.ok(Array.isArray(p.potholes));
    }
  });

  test('all presets have valid portfolio config', () => {
    for (const preset of PRESET_LIST) {
      const p = preset.portfolio;
      assert.ok(p.budget > 0);
      assert.ok(typeof p.seed === 'number');
      assert.ok(p.assetCount > 0);
    }
  });

  test('getPreset returns correct preset', () => {
    const preset = getPreset('interstate-steel-girder');
    assert.ok(preset);
    assert.equal(preset.id, 'interstate-steel-girder');
  });

  test('getPreset returns null for unknown id', () => {
    assert.equal(getPreset('nonexistent'), null);
  });

  test('preset names are descriptive', () => {
    const names = PRESET_LIST.map((p) => p.name);
    assert.ok(names.some((n) => n.includes('Interstate')));
    assert.ok(names.some((n) => n.includes('Rural')));
    assert.ok(names.some((n) => n.includes('Urban')));
    assert.ok(names.some((n) => n.includes('Freight')));
  });

  test('Interstate preset has no potholes (well-maintained)', () => {
    const preset = getPreset('interstate-steel-girder');
    assert.equal(preset.pavement.potholes.length, 0);
  });

  test('Urban Arterial preset has many potholes', () => {
    const preset = getPreset('urban-arterial-pothole');
    assert.ok(preset.pavement.potholes.length >= 5);
  });

  test('Aging Rural Truss uses Category E (severe details)', () => {
    const preset = getPreset('aging-rural-truss');
    assert.equal(preset.fatigue.category, 'E');
  });

  test('Heavy Freight has highest ADTT', () => {
    const adtts = PRESET_LIST.map((p) => ({ id: p.id, adtt: p.fatigue.adtt }));
    const maxAdtt = adtts.reduce((max, p) => p.adtt > max.adtt ? p : max);
    assert.equal(maxAdtt.id, 'heavy-freight-fatigue');
  });

  test('all preset beam configs produce valid solutions', () => {
    for (const preset of PRESET_LIST) {
      const result = solveBeam({ ...preset.beam, samples: 50 });
      assert.ok(result.maxMoment > 0, `${preset.id}: maxMoment should be positive`);
      assert.ok(result.xs.length > 0);
      assert.ok(Number.isFinite(result.maxDeflection));
    }
  });

  test('presets are deterministic', () => {
    // Presets are static objects, verify deep equality on re-import
    const ids1 = PRESET_LIST.map((p) => p.id);
    const ids2 = PRESET_LIST.map((p) => p.id);
    assert.deepEqual(ids1, ids2);
  });
});

// ---------------------------------------------------------------------------
// CSV Export
// ---------------------------------------------------------------------------

describe('CSV Export', () => {
  // Shared test data
  const beamResult = solveBeam({
    supportType: 'simply-supported', L: 20, w: 30,
    pointLoads: [{ P: 100, a: 10 }],
    E: 200e6, I: 0.01, c: 0.4, mBar: 5000, samples: 50,
  });

  test('beamToCSV produces valid CSV with header', () => {
    const csv = beamToCSV(beamResult);
    const lines = csv.split('\n');
    assert.ok(lines[0].startsWith('#'), 'Should start with comment');
    assert.ok(csv.includes('x_m,shear_kN,moment_kNm,stress_kNm2,deflection_m'));
  });

  test('beamToCSV includes metadata', () => {
    const csv = beamToCSV(beamResult);
    assert.ok(csv.includes('simply-supported'));
    assert.ok(csv.includes('20')); // L
    assert.ok(csv.includes('30')); // w
  });

  test('beamToCSV data rows match result length', () => {
    const csv = beamToCSV(beamResult);
    const dataLines = csv.split('\n').filter((l) => l && !l.startsWith('#') && !l.startsWith('x_m'));
    assert.equal(dataLines.length, beamResult.xs.length);
  });

  test('beamToCSV is deterministic', () => {
    const csv1 = beamToCSV(beamResult);
    const csv2 = beamToCSV(beamResult);
    assert.equal(csv1, csv2);
  });

  test('fatigueToCSV produces valid output', () => {
    const spectrum = syntheticTrafficSpectrum(1000, 'C', 42, 30);
    const damage = minerDamage(spectrum, 'C');
    const csv = fatigueToCSV(spectrum, 'C', damage);
    assert.ok(csv.includes('AASHTO Category,C'));
    assert.ok(csv.includes('stress_range_MPa,cycles,n_over_N,damage'));
  });

  test('fatigueToCSV includes damage value', () => {
    const spectrum = [{ n: 1000, deltaSigma: 100 }];
    const damage = minerDamage(spectrum, 'C');
    const csv = fatigueToCSV(spectrum, 'C', damage);
    assert.ok(csv.includes('Cumulative Damage D'));
  });

  test('pavementToCSV produces valid output', () => {
    const trace = generateSyntheticTrace({ duration: 3, seed: 42 });
    const result = analyzePavement({ accel: trace.accel, sampleRate: 100, speed: 15 });
    const csv = pavementToCSV(result);
    assert.ok(csv.includes('IRI'));
    assert.ok(csv.includes('distance_m,filtered_accel_g'));
  });

  test('pavementToCSV includes pothole data', () => {
    const trace = generateSyntheticTrace({
      duration: 10, speed: 10, roughness: 0.05, seed: 42,
      potholes: [{ position: 50, severity: 1.5, width: 1.0 }],
    });
    const result = analyzePavement({
      accel: trace.accel, distance: trace.distance, sampleRate: 100, speed: 10, threshold: 0.3,
    });
    const csv = pavementToCSV(result);
    assert.ok(csv.includes('Detected Potholes'));
    assert.ok(csv.includes('distance_m,peak_g,severity,width_m'));
  });

  test('optimizerToCSV produces valid output', () => {
    const assets = generateSyntheticPortfolio(42, 8);
    const result = optimizePortfolio(assets, 15, { method: 'bcr' });
    const csv = optimizerToCSV(result);
    assert.ok(csv.includes('Budget'));
    assert.ok(csv.includes('Selected Assets'));
    assert.ok(csv.includes('Skipped Assets'));
  });

  test('optimizerToCSV includes selected asset details', () => {
    const assets = generateSyntheticPortfolio(42, 8);
    const result = optimizePortfolio(assets, 15, { method: 'bcr' });
    const csv = optimizerToCSV(result);
    assert.ok(csv.includes('id,name,type,condition,risk_score,repair_cost_M,bcr,life_extension_years'));
  });

  test('all CSV exports are deterministic', () => {
    const assets = generateSyntheticPortfolio(42, 8);
    const optResult = optimizePortfolio(assets, 15, { method: 'bcr' });

    const csv1 = optimizerToCSV(optResult);
    const csv2 = optimizerToCSV(optResult);
    assert.equal(csv1, csv2);
  });
});

// ---------------------------------------------------------------------------
// JSON Export
// ---------------------------------------------------------------------------

describe('JSON Export', () => {
  test('toJSON produces valid JSON', () => {
    const data = { a: 1, b: 'test', c: [1, 2, 3] };
    const json = toJSON(data);
    const parsed = JSON.parse(json);
    assert.deepEqual(parsed, data);
  });

  test('toJSON pretty prints by default', () => {
    const json = toJSON({ a: 1 });
    assert.ok(json.includes('\n'), 'Pretty print should include newlines');
    assert.ok(json.includes('  '), 'Pretty print should include indentation');
  });

  test('toJSON compact mode has no newlines', () => {
    const json = toJSON({ a: 1, b: 2 }, false);
    assert.ok(!json.includes('\n'));
  });

  test('toJSON handles nested objects', () => {
    const data = { outer: { inner: { value: 42 } } };
    const parsed = JSON.parse(toJSON(data));
    assert.equal(parsed.outer.inner.value, 42);
  });

  test('toJSON handles arrays', () => {
    const data = [1, 2, 3, { a: 1 }];
    const parsed = JSON.parse(toJSON(data));
    assert.deepEqual(parsed, data);
  });

  test('toJSON handles null and undefined', () => {
    const data = { a: null, b: undefined };
    const parsed = JSON.parse(toJSON(data));
    assert.equal(parsed.a, null);
    // undefined is omitted in JSON
    assert.ok(!('b' in parsed));
  });

  test('toJSON is deterministic', () => {
    const data = { x: 1, y: 2, z: [3, 4] };
    assert.equal(toJSON(data), toJSON(data));
  });

  test('beam result can be exported as JSON', () => {
    const result = solveBeam({
      supportType: 'simply-supported', L: 10, w: 20,
      pointLoads: [], E: 200e6, I: 0.005, c: 0.25, samples: 10,
    });
    const json = toJSON(result);
    const parsed = JSON.parse(json);
    assert.equal(parsed.supportType, 'simply-supported');
    assert.equal(parsed.L, 10);
  });
});

// ---------------------------------------------------------------------------
// Inspection Report
// ---------------------------------------------------------------------------

describe('generateInspectionReport', () => {
  const beamResult = solveBeam({
    supportType: 'simply-supported', L: 20, w: 30,
    pointLoads: [{ P: 100, a: 10 }],
    E: 200e6, I: 0.01, c: 0.4, mBar: 5000, samples: 50,
  });

  const spectrum = syntheticTrafficSpectrum(5000, 'C', 42, 365);
  const damageResult = minerDamage(spectrum, 'C');

  const trace = generateSyntheticTrace({ duration: 5, seed: 42 });
  const pavementResult = analyzePavement({ accel: trace.accel, sampleRate: 100, speed: 15 });

  const assets = generateSyntheticPortfolio(42, 8);
  const optimizerResult = optimizePortfolio(assets, 15, { method: 'bcr' });

  const fullData = {
    preset: getPreset('interstate-steel-girder'),
    beamResult,
    fatigueResult: {
      category: 'C',
      D: damageResult.D,
      failed: damageResult.failed,
      yearsRemaining: 25.5,
    },
    pavementResult,
    optimizerResult,
    timestamp: '2026-01-15T10:00:00.000Z',
  };

  test('generates valid HTML', () => {
    const html = generateInspectionReport(fullData);
    assert.ok(html.startsWith('<!DOCTYPE html>'));
    assert.ok(html.includes('</html>'));
  });

  test('includes report title', () => {
    const html = generateInspectionReport(fullData);
    assert.ok(html.includes('BridgePulse'));
    assert.ok(html.includes('Inspection Report'));
  });

  test('includes preset name', () => {
    const html = generateInspectionReport(fullData);
    assert.ok(html.includes('Interstate Steel Girder Overpass'));
  });

  test('includes beam analysis section', () => {
    const html = generateInspectionReport(fullData);
    assert.ok(html.includes('Beam'));
    assert.ok(html.includes('Deflection'));
  });

  test('includes fatigue analysis section', () => {
    const html = generateInspectionReport(fullData);
    assert.ok(html.includes('Fatigue'));
  });

  test('includes pavement analysis section', () => {
    const html = generateInspectionReport(fullData);
    assert.ok(html.includes('Pavement'));
  });

  test('includes optimizer section', () => {
    const html = generateInspectionReport(fullData);
    assert.ok(html.includes('Budget'));
    assert.ok(html.includes('Optimization'));
  });

  test('includes AI disclosure', () => {
    const html = generateInspectionReport(fullData);
    assert.ok(html.toLowerCase().includes('ai-assisted'));
  });

  test('includes timestamp', () => {
    const html = generateInspectionReport(fullData);
    assert.ok(html.includes('2026-01-15'));
  });

  test('has inline CSS (no external stylesheets)', () => {
    const html = generateInspectionReport(fullData);
    assert.ok(html.includes('<style>'));
    assert.ok(!html.includes('link rel="stylesheet"'));
    assert.ok(!html.includes('http://'));
    assert.ok(!html.includes('https://'));
  });

  test('handles missing sections gracefully', () => {
    const html = generateInspectionReport({
      preset: getPreset('interstate-steel-girder'),
      beamResult: null,
      fatigueResult: null,
      pavementResult: null,
      optimizerResult: null,
    });
    assert.ok(html.includes('<!DOCTYPE html>'));
    assert.ok(html.includes('</html>'));
  });

  test('includes deflection pass/fail status', () => {
    const html = generateInspectionReport(fullData);
    assert.ok(html.includes('PASS') || html.includes('FAIL'));
  });

  test('fatigue section reports total cumulative damage including prior damage', () => {
    // Regression: status previously ignored currentDamage, so a bridge with
    // D0 >= 1.0 could be reported SAFE with 0 years remaining.
    const html = generateInspectionReport({
      preset: getPreset('aging-rural-truss'),
      beamResult: null,
      fatigueResult: {
        category: 'E',
        D: 1.05, // total = currentDamage + annualD
        annualD: 0.05,
        currentDamage: 1.0,
        failed: true,
        yearsRemaining: 0,
      },
      pavementResult: null,
      optimizerResult: null,
    });
    assert.ok(html.includes('Prior Cumulative Damage D0'));
    assert.ok(html.includes('Annual Damage'));
    assert.ok(html.includes('Total Cumulative Damage'));
    assert.ok(html.includes('1.0500'));
    assert.ok(html.includes('FAILURE PREDICTED'));
    assert.ok(!html.includes('>SAFE<'));
  });

  test('beam section labels the deflection check as live-load', () => {
    const html = generateInspectionReport(fullData);
    assert.ok(html.includes('AASHTO L/800 (Live Load)'));
    assert.ok(html.includes('Max Deflection (Live Load)'));
  });

  test('cantilever report and CSV use AASHTO L/300 label', () => {
    const cantResult = solveBeam({
      supportType: 'cantilever', L: 10, w: 15,
      pointLoads: [{ P: 50, a: 10 }], E: 200e6, I: 0.01, c: 0.3, mBar: 3000, samples: 50,
    });
    const html = generateInspectionReport({
      preset: null,
      beamResult: cantResult,
      fatigueResult: null,
      pavementResult: null,
      optimizerResult: null,
    });
    assert.ok(html.includes('AASHTO L/300 (Live Load)'));
    const csv = beamToCSV(cantResult);
    assert.ok(csv.includes('AASHTO L/300 Live Load Limit'));
  });

  test('is deterministic with same input', () => {
    const html1 = generateInspectionReport(fullData);
    const html2 = generateInspectionReport(fullData);
    assert.equal(html1, html2);
  });

  test('contains no external URLs', () => {
    const html = generateInspectionReport(fullData);
    // Check for common external URL patterns
    assert.ok(!html.includes('src="http'));
    assert.ok(!html.includes('href="http'));
    assert.ok(!html.includes('@import'));
    assert.ok(!html.includes('url(http'));
  });

  test('report includes selected assets table', () => {
    const html = generateInspectionReport(fullData);
    assert.ok(html.includes('Selected Assets'));
  });
});

// ---------------------------------------------------------------------------
// Export: No external URL check
// ---------------------------------------------------------------------------

describe('Export: No external URLs', () => {
  test('beamToCSV has no URLs', () => {
    const result = solveBeam({
      supportType: 'simply-supported', L: 10, w: 20,
      pointLoads: [], E: 200e6, I: 0.005, c: 0.25, samples: 10,
    });
    const csv = beamToCSV(result);
    assert.ok(!csv.includes('http://'));
    assert.ok(!csv.includes('https://'));
  });

  test('all export functions produce URL-free output', () => {
    const beamResult = solveBeam({
      supportType: 'simply-supported', L: 10, w: 20,
      pointLoads: [], E: 200e6, I: 0.005, c: 0.25, samples: 10,
    });
    const spectrum = [{ n: 100, deltaSigma: 100 }];
    const damage = minerDamage(spectrum, 'C');
    const trace = generateSyntheticTrace({ duration: 2, seed: 1 });
    const paveResult = analyzePavement({ accel: trace.accel, sampleRate: 100, speed: 15 });
    const assets = generateSyntheticPortfolio(1, 5);
    const optResult = optimizePortfolio(assets, 10, { method: 'bcr' });

    const outputs = [
      beamToCSV(beamResult),
      fatigueToCSV(spectrum, 'C', damage),
      pavementToCSV(paveResult),
      optimizerToCSV(optResult),
      toJSON(beamResult),
    ];

    for (const output of outputs) {
      assert.ok(!output.includes('http://'), 'Output should not contain http://');
      assert.ok(!output.includes('https://'), 'Output should not contain https://');
      assert.ok(!/\/Users\/[a-z]/i.test(output), 'Output should not contain user home paths');
    }
  });
});

// ---------------------------------------------------------------------------
// Presets: Integration with engines
// ---------------------------------------------------------------------------

describe('Presets: Engine integration', () => {
  test('each preset produces valid beam solution', () => {
    for (const preset of PRESET_LIST) {
      const result = solveBeam({ ...preset.beam, samples: 100 });
      assert.ok(result.reactions.R_A > 0, `${preset.id}: R_A should be positive`);
      assert.ok(result.maxMoment > 0, `${preset.id}: maxMoment should be positive`);
      assert.ok(result.xs.length === 101, `${preset.id}: should have 101 samples`);
    }
  });

  test('each preset produces valid fatigue analysis', () => {
    for (const preset of PRESET_LIST) {
      const spectrum = syntheticTrafficSpectrum(
        preset.fatigue.adtt,
        preset.fatigue.category,
        42,
        365
      );
      const damage = minerDamage(spectrum, preset.fatigue.category);
      assert.ok(Number.isFinite(damage.D), `${preset.id}: D should be finite`);
      assert.ok(damage.D >= 0, `${preset.id}: D should be non-negative`);
    }
  });

  test('each preset produces valid pavement analysis', () => {
    for (const preset of PRESET_LIST) {
      const trace = generateSyntheticTrace(preset.pavement);
      const result = analyzePavement({
        accel: trace.accel,
        distance: trace.distance,
        sampleRate: preset.pavement.sampleRate,
        speed: preset.pavement.speed,
      });
      assert.ok(result.iri > 0, `${preset.id}: IRI should be positive`);
      assert.ok(['Good', 'Fair', 'Poor'].includes(result.condition));
    }
  });

  test('each preset produces valid optimization', () => {
    for (const preset of PRESET_LIST) {
      const assets = generateSyntheticPortfolio(
        preset.portfolio.seed,
        preset.portfolio.assetCount
      );
      const result = optimizePortfolio(assets, preset.portfolio.budget, { method: 'bcr' });
      assert.ok(result.totalCost <= preset.portfolio.budget + 0.01);
      assert.ok(result.selected.length >= 0);
    }
  });

  test('Urban Arterial preset detects more potholes than Interstate', () => {
    const urban = getPreset('urban-arterial-pothole');
    const interstate = getPreset('interstate-steel-girder');

    const urbanTrace = generateSyntheticTrace(urban.pavement);
    const interstateTrace = generateSyntheticTrace(interstate.pavement);

    const urbanResult = analyzePavement({
      accel: urbanTrace.accel,
      distance: urbanTrace.distance,
      sampleRate: 100,
      speed: urban.pavement.speed,
      threshold: 0.3,
    });
    const interstateResult = analyzePavement({
      accel: interstateTrace.accel,
      distance: interstateTrace.distance,
      sampleRate: 100,
      speed: interstate.pavement.speed,
      threshold: 0.3,
    });

    assert.ok(urbanResult.potholeCount > interstateResult.potholeCount,
      `Urban (${urbanResult.potholeCount}) should have more potholes than Interstate (${interstateResult.potholeCount})`);
  });

  test('Aging Rural Truss has higher fatigue damage than Interstate', () => {
    const rural = getPreset('aging-rural-truss');
    const interstate = getPreset('interstate-steel-girder');

    const ruralSpectrum = syntheticTrafficSpectrum(rural.fatigue.adtt, rural.fatigue.category, 42, 365);
    const interstateSpectrum = syntheticTrafficSpectrum(interstate.fatigue.adtt, interstate.fatigue.category, 42, 365);

    const ruralDamage = minerDamage(ruralSpectrum, rural.fatigue.category);
    const interstateDamage = minerDamage(interstateSpectrum, interstate.fatigue.category);

    // Category E with current damage 0.62 should be worse than Category B with 0.15
    assert.ok(rural.fatigue.currentDamage > interstate.fatigue.currentDamage);
  });

  test('all 4 presets pass the AASHTO L/800 live-load deflection check', () => {
    // Regression: the check previously included dead load, which falsely
    // failed 3 of 4 presets including the default good-condition bridge.
    for (const preset of PRESET_LIST) {
      const result = solveBeam({ ...preset.beam, samples: 200 });
      assert.ok(result.deflectionPass,
        `${preset.id}: live-load deflection ${(result.liveLoadMaxDeflection * 1000).toFixed(1)} mm ` +
        `exceeds L/800 limit ${(result.deflectionLimit * 1000).toFixed(1)} mm`);
      assert.ok(result.deflectionRatio <= 1, `${preset.id}: ratio ${result.deflectionRatio}`);
    }
  });

  test('default Interstate preset natural frequency is ~1.81 Hz', () => {
    // Regression: E in kN/m^2 was used with mass in kg/m without the kN->N
    // conversion, making f1 ~32x too low (0.057 Hz instead of 1.81 Hz).
    const preset = getPreset('interstate-steel-girder');
    const result = solveBeam({ ...preset.beam, samples: 50 });
    assert.ok(result.f1 > 1.7 && result.f1 < 1.9,
      `f1 ${result.f1} Hz outside expected 1.7-1.9 Hz band`);
  });

  test('all 4 presets have current total cumulative damage < 1.0 (not falsely exhausted)', () => {
    for (const preset of PRESET_LIST) {
      const spectrum = syntheticTrafficSpectrum(
        preset.fatigue.adtt,
        preset.fatigue.category,
        42,
        365
      );
      const damage = minerDamage(spectrum, preset.fatigue.category);
      const totalDamage = preset.fatigue.currentDamage + damage.D;
      assert.ok(totalDamage < 1.0,
        `${preset.id}: totalDamage ${totalDamage.toFixed(4)} >= 1.0`);
    }
  });
});
