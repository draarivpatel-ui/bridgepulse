/**
 * Optimizer Engine Tests
 * Deterministic tests for multi-asset maintenance prioritization.
 */

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  benefitCostRatio,
  priorityScore,
  optimizePortfolio,
  paretoFrontier,
  portfolioRisk,
  riskReduction,
  generateSyntheticPortfolio,
} from '../js/engine/optimizer.js';

function approxEqual(actual, expected, tolerance = 1e-6) {
  const diff = Math.abs(actual - expected);
  const scale = Math.max(1, Math.abs(expected));
  assert.ok(
    diff <= tolerance * scale,
    `Expected ${actual} to be within ${tolerance * scale} of ${expected} (diff: ${diff})`
  );
}

// ---------------------------------------------------------------------------
// Test fixtures
// ---------------------------------------------------------------------------

function makeAsset(overrides = {}) {
  return {
    id: 'test-1',
    name: 'Test Bridge',
    type: 'bridge',
    condition: 50,
    riskScore: 0.5,
    trafficVolume: 10000,
    repairCost: 5.0,
    lifeExtension: 20,
    safetyImprovement: 0.5,
    userDelayCost: 0.5,
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// benefitCostRatio
// ---------------------------------------------------------------------------

describe('benefitCostRatio', () => {
  test('returns positive value for valid asset', () => {
    const bcr = benefitCostRatio(makeAsset());
    assert.ok(bcr > 0);
  });

  test('BCR is inversely proportional to repair cost', () => {
    const a1 = makeAsset({ repairCost: 5 });
    const a2 = makeAsset({ repairCost: 10 });
    const bcr1 = benefitCostRatio(a1);
    const bcr2 = benefitCostRatio(a2);
    approxEqual(bcr1 / bcr2, 2, 1e-10);
  });

  test('higher risk score increases BCR', () => {
    const lowRisk = makeAsset({ riskScore: 0.2 });
    const highRisk = makeAsset({ riskScore: 0.8 });
    assert.ok(benefitCostRatio(highRisk) > benefitCostRatio(lowRisk));
  });

  test('longer life extension increases BCR', () => {
    const short = makeAsset({ lifeExtension: 10 });
    const long = makeAsset({ lifeExtension: 30 });
    assert.ok(benefitCostRatio(long) > benefitCostRatio(short));
  });

  test('higher safety improvement increases BCR', () => {
    const low = makeAsset({ safetyImprovement: 0.2 });
    const high = makeAsset({ safetyImprovement: 0.8 });
    assert.ok(benefitCostRatio(high) > benefitCostRatio(low));
  });

  test('weights affect BCR calculation', () => {
    const asset = makeAsset();
    const bcrDefault = benefitCostRatio(asset);
    const bcrHighRisk = benefitCostRatio(asset, { risk: 5.0 });
    assert.ok(bcrHighRisk > bcrDefault);
  });

  test('zero risk weight removes risk component', () => {
    const asset = makeAsset({ riskScore: 0.9 });
    const bcrNoRisk = benefitCostRatio(asset, { risk: 0, safety: 0, delay: 0 });
    // With all weights zero, benefit is zero
    assert.equal(bcrNoRisk, 0);
  });

  test('is deterministic', () => {
    const asset = makeAsset();
    const bcr1 = benefitCostRatio(asset);
    const bcr2 = benefitCostRatio(asset);
    assert.equal(bcr1, bcr2);
  });

  test('higher traffic volume increases BCR (via safety benefit)', () => {
    const lowTraffic = makeAsset({ trafficVolume: 100 });
    const highTraffic = makeAsset({ trafficVolume: 100000 });
    assert.ok(benefitCostRatio(highTraffic) > benefitCostRatio(lowTraffic));
  });

  test('higher user delay cost increases BCR', () => {
    const low = makeAsset({ userDelayCost: 0.1 });
    const high = makeAsset({ userDelayCost: 2.0 });
    assert.ok(benefitCostRatio(high) > benefitCostRatio(low));
  });
});

// ---------------------------------------------------------------------------
// priorityScore
// ---------------------------------------------------------------------------

describe('priorityScore', () => {
  test('returns finite value for valid asset', () => {
    const score = priorityScore(makeAsset());
    assert.ok(Number.isFinite(score));
  });

  test('worse condition gives higher priority', () => {
    const good = makeAsset({ condition: 90 });
    const poor = makeAsset({ condition: 20 });
    assert.ok(priorityScore(poor) > priorityScore(good));
  });

  test('higher risk gives higher priority', () => {
    const low = makeAsset({ riskScore: 0.1 });
    const high = makeAsset({ riskScore: 0.9 });
    assert.ok(priorityScore(high) > priorityScore(low));
  });

  test('higher traffic gives higher priority', () => {
    const low = makeAsset({ trafficVolume: 100 });
    const high = makeAsset({ trafficVolume: 50000 });
    assert.ok(priorityScore(high) > priorityScore(low));
  });

  test('perfect condition with zero risk gives low score', () => {
    const asset = makeAsset({ condition: 100, riskScore: 0, trafficVolume: 1 });
    const score = priorityScore(asset);
    assert.ok(score < 0.1);
  });

  test('weights affect priority score', () => {
    const asset = makeAsset({ condition: 30, riskScore: 0.3 });
    const defaultScore = priorityScore(asset);
    const riskFocused = priorityScore(asset, { risk: 10.0 });
    assert.ok(riskFocused > defaultScore);
  });

  test('is deterministic', () => {
    const asset = makeAsset();
    assert.equal(priorityScore(asset), priorityScore(asset));
  });
});

// ---------------------------------------------------------------------------
// optimizePortfolio: BCR Greedy
// ---------------------------------------------------------------------------

describe('optimizePortfolio: BCR Greedy', () => {
  const assets = [
    makeAsset({ id: 'a1', name: 'A1', repairCost: 3, riskScore: 0.8, condition: 30 }),
    makeAsset({ id: 'a2', name: 'A2', repairCost: 5, riskScore: 0.5, condition: 50 }),
    makeAsset({ id: 'a3', name: 'A3', repairCost: 2, riskScore: 0.9, condition: 20 }),
    makeAsset({ id: 'a4', name: 'A4', repairCost: 8, riskScore: 0.3, condition: 70 }),
    makeAsset({ id: 'a5', name: 'A5', repairCost: 4, riskScore: 0.6, condition: 40 }),
  ];

  test('respects budget constraint', () => {
    const budget = 10;
    const result = optimizePortfolio(assets, budget, { method: 'bcr' });
    assert.ok(result.totalCost <= budget, `Cost ${result.totalCost} exceeds budget ${budget}`);
  });

  test('selects highest BCR assets first', () => {
    const budget = 5;
    const result = optimizePortfolio(assets, budget, { method: 'bcr' });
    // Check that selected assets have higher BCR than skipped ones
    const minSelectedBCR = Math.min(...result.selected.map((a) => a.bcr));
    const maxSkippedBCR = result.skipped.length > 0 ? Math.max(...result.skipped.map((a) => a.bcr)) : 0;
    assert.ok(minSelectedBCR >= maxSkippedBCR,
      `Selected min BCR ${minSelectedBCR} should be >= skipped max BCR ${maxSkippedBCR}`);
  });

  test('returns correct result structure', () => {
    const result = optimizePortfolio(assets, 10, { method: 'bcr' });
    assert.ok('selected' in result);
    assert.ok('skipped' in result);
    assert.ok('totalCost' in result);
    assert.ok('totalBenefit' in result);
    assert.ok('remainingBudget' in result);
    assert.ok('budget' in result);
    assert.ok('method' in result);
    assert.ok('assetCount' in result);
    assert.ok('utilization' in result);
  });

  test('remainingBudget = budget - totalCost', () => {
    const budget = 12;
    const result = optimizePortfolio(assets, budget, { method: 'bcr' });
    approxEqual(result.remainingBudget, budget - result.totalCost, 1e-10);
  });

  test('utilization = totalCost / budget', () => {
    const budget = 12;
    const result = optimizePortfolio(assets, budget, { method: 'bcr' });
    approxEqual(result.utilization, result.totalCost / budget, 1e-10);
  });

  test('assetCount equals selected array length', () => {
    const result = optimizePortfolio(assets, 10, { method: 'bcr' });
    assert.equal(result.assetCount, result.selected.length);
  });

  test('all assets are either selected or skipped', () => {
    const result = optimizePortfolio(assets, 10, { method: 'bcr' });
    assert.equal(result.selected.length + result.skipped.length, assets.length);
  });

  test('zero budget selects nothing and returns finite 0 utilization', () => {
    const result = optimizePortfolio(assets, 0, { method: 'bcr' });
    assert.equal(result.selected.length, 0);
    assert.equal(result.totalCost, 0);
    assert.equal(result.utilization, 0);
    assert.ok(Number.isFinite(result.utilization));
  });

  test('very large budget selects everything', () => {
    const result = optimizePortfolio(assets, 1000, { method: 'bcr' });
    assert.equal(result.selected.length, assets.length);
    assert.equal(result.skipped.length, 0);
  });

  test('selected assets have selected=true flag', () => {
    const result = optimizePortfolio(assets, 10, { method: 'bcr' });
    for (const a of result.selected) {
      assert.ok(a.selected);
    }
  });

  test('skipped assets have reason field', () => {
    const result = optimizePortfolio(assets, 3, { method: 'bcr' });
    for (const a of result.skipped) {
      assert.ok('reason' in a);
    }
  });

  test('is deterministic', () => {
    const r1 = optimizePortfolio(assets, 10, { method: 'bcr' });
    const r2 = optimizePortfolio(assets, 10, { method: 'bcr' });
    assert.deepEqual(r1.selected.map((a) => a.id), r2.selected.map((a) => a.id));
    assert.equal(r1.totalCost, r2.totalCost);
  });

  test('empty asset list returns empty result', () => {
    const result = optimizePortfolio([], 10, { method: 'bcr' });
    assert.equal(result.selected.length, 0);
    assert.equal(result.totalCost, 0);
  });

  test('totalBenefit is sum of BCR * cost for selected', () => {
    const result = optimizePortfolio(assets, 10, { method: 'bcr' });
    const expectedBenefit = result.selected.reduce((sum, a) => sum + a.bcr * a.repairCost, 0);
    approxEqual(result.totalBenefit, expectedBenefit, 1e-10);
  });

  test('method field is bcr-greedy', () => {
    const result = optimizePortfolio(assets, 10, { method: 'bcr' });
    assert.equal(result.method, 'bcr-greedy');
  });
});

// ---------------------------------------------------------------------------
// optimizePortfolio: Knapsack DP
// ---------------------------------------------------------------------------

describe('optimizePortfolio: Knapsack DP', () => {
  const assets = [
    makeAsset({ id: 'a1', name: 'A1', repairCost: 3, riskScore: 0.8, condition: 30 }),
    makeAsset({ id: 'a2', name: 'A2', repairCost: 5, riskScore: 0.5, condition: 50 }),
    makeAsset({ id: 'a3', name: 'A3', repairCost: 2, riskScore: 0.9, condition: 20 }),
    makeAsset({ id: 'a4', name: 'A4', repairCost: 4, riskScore: 0.7, condition: 35 }),
  ];

  test('respects budget constraint', () => {
    const budget = 7;
    const result = optimizePortfolio(assets, budget, { method: 'knapsack' });
    assert.ok(result.totalCost <= budget + 0.05, `Cost ${result.totalCost} exceeds budget ${budget}`);
  });

  test('returns correct result structure', () => {
    const result = optimizePortfolio(assets, 7, { method: 'knapsack' });
    assert.ok('selected' in result);
    assert.ok('skipped' in result);
    assert.ok('totalCost' in result);
    assert.ok('totalBenefit' in result);
    assert.equal(result.method, 'knapsack-dp');
  });

  test('knapsack benefit >= greedy benefit for same budget', () => {
    const budget = 7;
    const greedy = optimizePortfolio(assets, budget, { method: 'bcr' });
    const knapsack = optimizePortfolio(assets, budget, { method: 'knapsack' });
    // Knapsack is optimal, so it should be at least as good as greedy
    assert.ok(knapsack.totalBenefit >= greedy.totalBenefit - 0.01,
      `Knapsack ${knapsack.totalBenefit} should be >= greedy ${greedy.totalBenefit}`);
  });

  test('all assets are either selected or skipped', () => {
    const result = optimizePortfolio(assets, 7, { method: 'knapsack' });
    assert.equal(result.selected.length + result.skipped.length, assets.length);
  });

  test('zero budget selects nothing and returns finite 0 utilization', () => {
    const result = optimizePortfolio(assets, 0, { method: 'knapsack' });
    assert.equal(result.selected.length, 0);
    assert.equal(result.utilization, 0);
    assert.ok(Number.isFinite(result.utilization));
  });

  test('is deterministic', () => {
    const r1 = optimizePortfolio(assets, 7, { method: 'knapsack' });
    const r2 = optimizePortfolio(assets, 7, { method: 'knapsack' });
    assert.deepEqual(r1.selected.map((a) => a.id), r2.selected.map((a) => a.id));
  });

  test('large budget selects all assets', () => {
    const result = optimizePortfolio(assets, 1000, { method: 'knapsack' });
    assert.equal(result.selected.length, assets.length);
  });
});

// ---------------------------------------------------------------------------
// optimizePortfolio: Feasibility
// ---------------------------------------------------------------------------

describe('optimizePortfolio: Feasibility', () => {
  test('never exceeds budget with random portfolios', () => {
    for (let seed = 1; seed <= 20; seed++) {
      const assets = generateSyntheticPortfolio(seed, 15);
      const totalCost = assets.reduce((s, a) => s + a.repairCost, 0);
      const budget = totalCost * 0.5;

      for (const method of ['bcr', 'knapsack']) {
        const result = optimizePortfolio(assets, budget, { method });
        assert.ok(result.totalCost <= budget + 0.1,
          `Seed ${seed} method ${method}: cost ${result.totalCost} > budget ${budget}`);
      }
    }
  });

  test('no asset is selected twice', () => {
    const assets = generateSyntheticPortfolio(42, 12);
    const result = optimizePortfolio(assets, 20, { method: 'bcr' });
    const ids = result.selected.map((a) => a.id);
    assert.equal(new Set(ids).size, ids.length, 'Duplicate asset IDs in selection');
  });

  test('every asset appears exactly once in selected+skipped', () => {
    const assets = generateSyntheticPortfolio(99, 10);
    const result = optimizePortfolio(assets, 15, { method: 'bcr' });
    const allIds = [...result.selected, ...result.skipped].map((a) => a.id).sort();
    const originalIds = assets.map((a) => a.id).sort();
    assert.deepEqual(allIds, originalIds);
  });
});

// ---------------------------------------------------------------------------
// paretoFrontier
// ---------------------------------------------------------------------------

describe('paretoFrontier', () => {
  const assets = generateSyntheticPortfolio(42, 10);

  test('returns requested number of steps', () => {
    const result = paretoFrontier(assets, 50, 10);
    assert.equal(result.length, 10);
  });

  test('each point has required fields', () => {
    const result = paretoFrontier(assets, 50, 5);
    for (const pt of result) {
      assert.ok('budget' in pt);
      assert.ok('benefit' in pt);
      assert.ok('count' in pt);
      assert.ok('utilization' in pt);
      assert.ok('selectedIds' in pt);
    }
  });

  test('benefit is non-decreasing with budget', () => {
    const result = paretoFrontier(assets, 50, 20);
    for (let i = 1; i < result.length; i++) {
      assert.ok(result[i].benefit >= result[i - 1].benefit - 0.01,
        `Benefit decreased: ${result[i - 1].benefit} -> ${result[i].benefit}`);
    }
  });

  test('budget increases monotonically', () => {
    const result = paretoFrontier(assets, 50, 10);
    for (let i = 1; i < result.length; i++) {
      assert.ok(result[i].budget > result[i - 1].budget);
    }
  });

  test('count is non-decreasing with budget', () => {
    const result = paretoFrontier(assets, 50, 20);
    for (let i = 1; i < result.length; i++) {
      assert.ok(result[i].count >= result[i - 1].count,
        `Count decreased: ${result[i - 1].count} -> ${result[i].count}`);
    }
  });

  test('is deterministic', () => {
    const r1 = paretoFrontier(assets, 50, 10);
    const r2 = paretoFrontier(assets, 50, 10);
    assert.deepEqual(r1, r2);
  });
});

// ---------------------------------------------------------------------------
// portfolioRisk
// ---------------------------------------------------------------------------

describe('portfolioRisk', () => {
  test('returns 0 for empty portfolio', () => {
    assert.equal(portfolioRisk([]), 0);
  });

  test('returns value between 0 and 1', () => {
    const assets = generateSyntheticPortfolio(42, 10);
    const risk = portfolioRisk(assets);
    assert.ok(risk >= 0 && risk <= 1, `Risk ${risk} outside [0,1]`);
  });

  test('worse condition increases portfolio risk', () => {
    const good = [makeAsset({ condition: 90, riskScore: 0.2 })];
    const poor = [makeAsset({ condition: 20, riskScore: 0.8 })];
    assert.ok(portfolioRisk(poor) > portfolioRisk(good));
  });

  test('is deterministic', () => {
    const assets = generateSyntheticPortfolio(42, 10);
    assert.equal(portfolioRisk(assets), portfolioRisk(assets));
  });

  test('single asset risk matches formula', () => {
    const asset = makeAsset({ condition: 50, riskScore: 0.6, trafficVolume: 10000 });
    const risk = portfolioRisk([asset]);
    const expected = (0.6 * (100 - 50)) / 100;
    approxEqual(risk, expected, 1e-10);
  });
});

// ---------------------------------------------------------------------------
// riskReduction
// ---------------------------------------------------------------------------

describe('riskReduction', () => {
  const assets = generateSyntheticPortfolio(42, 10);

  test('returns correct structure', () => {
    const result = riskReduction(assets, ['asset-1', 'asset-2']);
    assert.ok('before' in result);
    assert.ok('after' in result);
    assert.ok('reduction' in result);
    assert.ok('reductionPercent' in result);
  });

  test('repairing assets reduces risk', () => {
    const allIds = assets.map((a) => a.id);
    const result = riskReduction(assets, allIds);
    assert.ok(result.after < result.before);
    assert.ok(result.reduction > 0);
    assert.ok(result.reductionPercent > 0);
  });

  test('repairing nothing gives zero reduction', () => {
    const result = riskReduction(assets, []);
    approxEqual(result.reduction, 0, 1e-10);
    approxEqual(result.reductionPercent, 0, 1e-10);
  });

  test('reduction = before - after', () => {
    const result = riskReduction(assets, ['asset-1']);
    approxEqual(result.reduction, result.before - result.after, 1e-10);
  });

  test('is deterministic', () => {
    const r1 = riskReduction(assets, ['asset-1', 'asset-2']);
    const r2 = riskReduction(assets, ['asset-1', 'asset-2']);
    assert.deepEqual(r1, r2);
  });

  test('reductionPercent is reduction / before * 100', () => {
    const result = riskReduction(assets, ['asset-1', 'asset-2', 'asset-3']);
    if (result.before > 0) {
      approxEqual(result.reductionPercent, (result.reduction / result.before) * 100, 1e-10);
    }
  });

  test('guards against division-by-zero NaN on empty or zero-risk portfolios', () => {
    const empty = riskReduction([], []);
    assert.equal(empty.reductionPercent, 0);
    assert.ok(Number.isFinite(empty.reductionPercent));

    const zeroRisk = riskReduction([makeAsset({ id: 'z1', condition: 100, riskScore: 0 })], ['z1']);
    assert.equal(zeroRisk.reductionPercent, 0);
    assert.ok(Number.isFinite(zeroRisk.reductionPercent));

    assert.equal(benefitCostRatio(makeAsset({ repairCost: 0 })), 0);
  });
});

// ---------------------------------------------------------------------------
// generateSyntheticPortfolio
// ---------------------------------------------------------------------------

describe('generateSyntheticPortfolio', () => {
  test('returns requested number of assets', () => {
    const assets = generateSyntheticPortfolio(42, 15);
    assert.equal(assets.length, 15);
  });

  test('is deterministic with same seed', () => {
    const a1 = generateSyntheticPortfolio(42, 10);
    const a2 = generateSyntheticPortfolio(42, 10);
    assert.deepEqual(a1, a2);
  });

  test('different seeds produce different portfolios', () => {
    const a1 = generateSyntheticPortfolio(1, 10);
    const a2 = generateSyntheticPortfolio(2, 10);
    assert.notDeepEqual(a1, a2);
  });

  test('each asset has all required fields', () => {
    const assets = generateSyntheticPortfolio(42, 5);
    for (const a of assets) {
      assert.ok('id' in a);
      assert.ok('name' in a);
      assert.ok('type' in a);
      assert.ok('condition' in a);
      assert.ok('riskScore' in a);
      assert.ok('trafficVolume' in a);
      assert.ok('repairCost' in a);
      assert.ok('lifeExtension' in a);
      assert.ok('safetyImprovement' in a);
      assert.ok('userDelayCost' in a);
    }
  });

  test('asset IDs are unique', () => {
    const assets = generateSyntheticPortfolio(42, 20);
    const ids = assets.map((a) => a.id);
    assert.equal(new Set(ids).size, ids.length);
  });

  test('condition is in valid range [0, 100]', () => {
    const assets = generateSyntheticPortfolio(42, 20);
    for (const a of assets) {
      assert.ok(a.condition >= 0 && a.condition <= 100, `Condition ${a.condition} out of range`);
    }
  });

  test('riskScore is in valid range [0, 1]', () => {
    const assets = generateSyntheticPortfolio(42, 20);
    for (const a of assets) {
      assert.ok(a.riskScore >= 0 && a.riskScore <= 1, `Risk ${a.riskScore} out of range`);
    }
  });

  test('repairCost is positive', () => {
    const assets = generateSyntheticPortfolio(42, 20);
    for (const a of assets) {
      assert.ok(a.repairCost > 0, `Repair cost ${a.repairCost} should be positive`);
    }
  });

  test('type is bridge or road', () => {
    const assets = generateSyntheticPortfolio(42, 20);
    for (const a of assets) {
      assert.ok(['bridge', 'road'].includes(a.type), `Invalid type: ${a.type}`);
    }
  });

  test('trafficVolume is positive', () => {
    const assets = generateSyntheticPortfolio(42, 20);
    for (const a of assets) {
      assert.ok(a.trafficVolume > 0);
    }
  });

  test('lifeExtension is positive', () => {
    const assets = generateSyntheticPortfolio(42, 20);
    for (const a of assets) {
      assert.ok(a.lifeExtension > 0);
    }
  });

  test('safetyImprovement is in [0, 1]', () => {
    const assets = generateSyntheticPortfolio(42, 20);
    for (const a of assets) {
      assert.ok(a.safetyImprovement >= 0 && a.safetyImprovement <= 1);
    }
  });

  test('default count is 12', () => {
    const assets = generateSyntheticPortfolio(42);
    assert.equal(assets.length, 12);
  });

  test('bridges cost more than roads on average', () => {
    const assets = generateSyntheticPortfolio(42, 20);
    const bridges = assets.filter((a) => a.type === 'bridge');
    const roads = assets.filter((a) => a.type === 'road');
    if (bridges.length > 0 && roads.length > 0) {
      const avgBridge = bridges.reduce((s, a) => s + a.repairCost, 0) / bridges.length;
      const avgRoad = roads.reduce((s, a) => s + a.repairCost, 0) / roads.length;
      assert.ok(avgBridge > avgRoad, `Bridge avg ${avgBridge} should be > road avg ${avgRoad}`);
    }
  });
});

// ---------------------------------------------------------------------------
// Optimizer: Integration tests
// ---------------------------------------------------------------------------

describe('Optimizer: Integration', () => {
  test('full pipeline: generate, optimize, risk reduction', () => {
    const assets = generateSyntheticPortfolio(123, 15);
    const budget = assets.reduce((s, a) => s + a.repairCost, 0) * 0.4;

    const result = optimizePortfolio(assets, budget, { method: 'bcr' });
    assert.ok(result.totalCost <= budget + 0.01);
    assert.ok(result.selected.length > 0);

    const selectedIds = result.selected.map((a) => a.id);
    const risk = riskReduction(assets, selectedIds);
    assert.ok(risk.reduction > 0);

    const pareto = paretoFrontier(assets, budget * 2, 10);
    assert.equal(pareto.length, 10);
  });

  test('BCR and knapsack produce valid results for same input', () => {
    const assets = generateSyntheticPortfolio(77, 12);
    const budget = 20;

    const bcrResult = optimizePortfolio(assets, budget, { method: 'bcr' });
    const knapResult = optimizePortfolio(assets, budget, { method: 'knapsack' });

    assert.ok(bcrResult.totalCost <= budget + 0.01);
    assert.ok(knapResult.totalCost <= budget + 0.1);
    assert.ok(bcrResult.selected.length > 0);
    assert.ok(knapResult.selected.length > 0);
  });

  test('determinism across full pipeline', () => {
    const run = () => {
      const assets = generateSyntheticPortfolio(555, 10);
      const result = optimizePortfolio(assets, 15, { method: 'bcr' });
      const risk = riskReduction(assets, result.selected.map((a) => a.id));
      return { result, risk };
    };

    const r1 = run();
    const r2 = run();
    assert.deepEqual(r1.result.selected.map((a) => a.id), r2.result.selected.map((a) => a.id));
    assert.equal(r1.risk.reduction, r2.risk.reduction);
  });
});

// ---------------------------------------------------------------------------
// Optimizer: Regression tests (asset naming and Pareto method)
// ---------------------------------------------------------------------------

describe('Optimizer: Asset naming regression', () => {
  test('asset names match their type (no bridge labeled as road or vice versa)', () => {
    // Regression: the old shared name pool labeled "Riverside Bridge" as a
    // road and "Elm Street Corridor" as a bridge.
    const structureWords = /bridge|overpass|span|crossing|viaduct/i;
    for (let seed = 1; seed <= 10; seed++) {
      const assets = generateSyntheticPortfolio(seed, 16);
      for (const a of assets) {
        if (a.type === 'bridge') {
          assert.ok(structureWords.test(a.name),
            `Bridge asset named "${a.name}" (seed ${seed})`);
        } else {
          assert.ok(!structureWords.test(a.name),
            `Road asset named "${a.name}" (seed ${seed})`);
        }
      }
    }
  });

  test('asset names are unique within a portfolio', () => {
    for (let seed = 1; seed <= 10; seed++) {
      const assets = generateSyntheticPortfolio(seed, 16);
      const names = assets.map((a) => a.name);
      assert.equal(new Set(names).size, names.length,
        `Duplicate asset names (seed ${seed}): ${names}`);
    }
  });
});

describe('Optimizer: Pareto frontier method regression', () => {
  test('paretoFrontier respects the selected optimization method', () => {
    // Regression: paretoFrontier previously ignored the method and always
    // used the BCR greedy optimizer.
    const assets = generateSyntheticPortfolio(42, 10);
    const maxBudget = 20;
    const steps = 5;

    const knapsackFrontier = paretoFrontier(assets, maxBudget, steps, {}, 'knapsack');
    const bcrFrontier = paretoFrontier(assets, maxBudget, steps, {}, 'bcr');

    let sawDivergence = false;
    for (let i = 0; i < steps; i++) {
      const budget = ((i + 1) / steps) * maxBudget;
      const directKnapsack = optimizePortfolio(assets, budget, { method: 'knapsack' });
      const directBcr = optimizePortfolio(assets, budget, { method: 'bcr' });
      // Each frontier point must match a direct call with the SAME method
      approxEqual(knapsackFrontier[i].benefit, directKnapsack.totalBenefit, 1e-10);
      approxEqual(bcrFrontier[i].benefit, directBcr.totalBenefit, 1e-10);
      if (Math.abs(directKnapsack.totalBenefit - directBcr.totalBenefit) > 1e-9) {
        sawDivergence = true;
      }
    }
    // For this portfolio the two methods genuinely diverge (at budget 16),
    // so a method-ignoring frontier would fail the assertions above.
    assert.ok(sawDivergence, 'test portfolio should exhibit method divergence');
  });
});
