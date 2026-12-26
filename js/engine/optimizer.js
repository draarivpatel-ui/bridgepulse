/**
 * BridgePulse Optimizer Engine
 * Multi-asset infrastructure maintenance prioritization.
 * Knapsack / benefit-cost-ratio optimization under capital budget constraint.
 * Zero Math.random() - fully deterministic.
 */

// ---------------------------------------------------------------------------
// Asset Definition
// ---------------------------------------------------------------------------

/**
 * Asset structure:
 * {
 *   id: string,
 *   name: string,
 *   type: 'bridge' | 'road',
 *   condition: number (0-100, 100=perfect),
 *   riskScore: number (0-1, probability of failure consequence),
 *   trafficVolume: number (ADTT or AADT),
 *   repairCost: number ($M),
 *   lifeExtension: number (years gained from repair),
 *   safetyImprovement: number (0-1, reduction in failure probability),
 *   userDelayCost: number ($M/year, cost of NOT repairing)
 * }
 */

// ---------------------------------------------------------------------------
// Benefit-Cost Ratio Calculation
// ---------------------------------------------------------------------------

/**
 * Compute the benefit-cost ratio for an asset repair.
 * BCR = (risk-weighted life extension + safety margin + avoided user delay) / cost
 *
 * @param {Object} asset
 * @param {Object} weights - { risk: 1.0, safety: 1.0, delay: 0.5 }
 * @returns {number} BCR
 */
export function benefitCostRatio(asset, weights = {}) {
  const { risk = 1.0, safety = 1.0, delay = 0.5 } = weights;

  // Guard against NaN or non-finite inputs
  const riskScore = Number.isFinite(asset.riskScore) ? asset.riskScore : 0;
  const lifeExtension = Number.isFinite(asset.lifeExtension) ? asset.lifeExtension : 0;
  const safetyImprovement = Number.isFinite(asset.safetyImprovement) ? asset.safetyImprovement : 0;
  const userDelayCost = Number.isFinite(asset.userDelayCost) ? asset.userDelayCost : 0;
  const trafficVolume = Number.isFinite(asset.trafficVolume) ? asset.trafficVolume : 1;
  const repairCost = Number.isFinite(asset.repairCost) ? asset.repairCost : 0;

  if (repairCost <= 0) return 0;

  // Risk-weighted life extension benefit
  const riskBenefit = riskScore * lifeExtension * risk;

  // Safety improvement benefit (scaled by traffic volume)
  const trafficFactor = Math.log10(Math.max(1, trafficVolume)) / 5;
  const safetyBenefit = safetyImprovement * trafficFactor * 100 * safety;

  // Avoided user delay cost over the life extension period
  const delayBenefit = userDelayCost * lifeExtension * delay;

  const totalBenefit = riskBenefit + safetyBenefit + delayBenefit;

  const bcr = totalBenefit / repairCost;
  return Number.isFinite(bcr) ? bcr : 0;
}

/**
 * Compute a composite priority score for an asset.
 * Higher score = higher priority for repair.
 */
export function priorityScore(asset, weights = {}) {
  const { condition: condW = 1.0, risk: riskW = 2.0, traffic: trafW = 1.0 } = weights;

  const condition = Number.isFinite(asset.condition) ? asset.condition : 100;
  const riskScore = Number.isFinite(asset.riskScore) ? asset.riskScore : 0;
  const trafficVolume = Number.isFinite(asset.trafficVolume) ? asset.trafficVolume : 1;

  // Lower condition = higher priority (inverted)
  const conditionScore = (100 - condition) / 100;

  // Traffic factor (log scale)
  const trafficScore = Math.log10(Math.max(1, trafficVolume)) / 6;

  const score = (
    conditionScore * condW +
    riskScore * riskW +
    trafficScore * trafW
  );
  return Number.isFinite(score) ? score : 0;
}

// ---------------------------------------------------------------------------
// Knapsack Optimizer
// ---------------------------------------------------------------------------

/**
 * Solve the maintenance prioritization problem using a greedy BCR approach
 * with optional knapsack refinement.
 *
 * @param {Array} assets - list of asset objects
 * @param {number} budget - available capital budget ($M)
 * @param {Object} options
 * @param {Object} options.weights - BCR weights { risk, safety, delay }
 * @param {string} options.method - 'bcr' (greedy by BCR) | 'knapsack' (0/1 knapsack DP)
 * @returns {Object} { selected: Array, totalCost, totalBenefit, remainingBudget, skipped: Array }
 */
export function optimizePortfolio(assets, budget, options = {}) {
  const { weights = {}, method = 'bcr' } = options;

  if (method === 'knapsack') {
    return knapsackOptimize(assets, budget, weights);
  }

  return bcrGreedyOptimize(assets, budget, weights);
}

/**
 * Greedy optimization: sort by BCR descending, select until budget exhausted.
 */
function bcrGreedyOptimize(assets, budget, weights) {
  const safeBudget = Number.isFinite(budget) ? budget : 0;

  // Compute BCR for each asset
  const scored = assets.map((asset) => ({
    asset,
    bcr: benefitCostRatio(asset, weights),
    score: priorityScore(asset, weights),
  }));

  // Sort by BCR descending
  scored.sort((a, b) => b.bcr - a.bcr);

  const selected = [];
  const skipped = [];
  let totalCost = 0;
  let totalBenefit = 0;

  for (const { asset, bcr } of scored) {
    const repairCost = Number.isFinite(asset.repairCost) ? asset.repairCost : 0;
    if (totalCost + repairCost <= safeBudget) {
      selected.push({ ...asset, bcr, selected: true });
      totalCost += repairCost;
      const benefit = bcr * repairCost;
      totalBenefit += Number.isFinite(benefit) ? benefit : 0;
    } else {
      skipped.push({ ...asset, bcr, selected: false, reason: 'budget' });
    }
  }

  return {
    selected,
    skipped,
    totalCost,
    totalBenefit,
    remainingBudget: safeBudget - totalCost,
    budget: safeBudget,
    method: 'bcr-greedy',
    assetCount: selected.length,
    utilization: safeBudget > 0 ? totalCost / safeBudget : 0,
  };
}

/**
 * 0/1 Knapsack via dynamic programming.
 * discretize costs to integer units of 0.1 $M for DP.
 */
function knapsackOptimize(assets, budget, weights) {
  // Discretize: use 0.1 $M as unit
  const unit = 0.1;
  const safeBudget = Number.isFinite(budget) ? budget : 0;
  const capacity = Math.max(0, Math.floor(safeBudget / unit));
  const n = assets.length;

  // Compute benefit (BCR * cost) for each asset, guarding against NaN
  const items = assets.map((asset) => {
    const repairCost = Number.isFinite(asset.repairCost) ? asset.repairCost : 0;
    const bcr = benefitCostRatio(asset, weights);
    return {
      asset,
      cost: repairCost > 0 ? Math.ceil(repairCost / unit) : 0,
      benefit: Number.isFinite(bcr * repairCost) ? bcr * repairCost : 0,
      bcr,
    };
  });

  // DP table: dp[i][c] = max benefit using first i items with capacity c
  // Use rolling array to save memory
  let dp = new Array(capacity + 1).fill(0);
  const keep = [];

  for (let i = 0; i < n; i++) {
    const newDp = dp.slice();
    const keepRow = new Array(capacity + 1).fill(false);

    for (let c = items[i].cost; c <= capacity; c++) {
      const candidate = dp[c - items[i].cost] + items[i].benefit;
      if (candidate > newDp[c]) {
        newDp[c] = candidate;
        keepRow[c] = true;
      }
    }

    keep.push(keepRow);
    dp = newDp;
  }

  // Backtrack to find selected items
  const selected = [];
  const skipped = [];
  let c = capacity;

  for (let i = n - 1; i >= 0; i--) {
    if (c >= items[i].cost && keep[i][c]) {
      selected.unshift({ ...items[i].asset, bcr: items[i].bcr, selected: true });
      c -= items[i].cost;
    } else {
      skipped.unshift({ ...items[i].asset, bcr: items[i].bcr, selected: false, reason: 'optimization' });
    }
  }

  const totalCost = selected.reduce((s, a) => s + (Number.isFinite(a.repairCost) ? a.repairCost : 0), 0);
  const totalBenefit = selected.reduce((s, a) => {
    const b = a.bcr * (Number.isFinite(a.repairCost) ? a.repairCost : 0);
    return s + (Number.isFinite(b) ? b : 0);
  }, 0);

  return {
    selected,
    skipped,
    totalCost,
    totalBenefit,
    remainingBudget: safeBudget - totalCost,
    budget: safeBudget,
    method: 'knapsack-dp',
    assetCount: selected.length,
    utilization: safeBudget > 0 ? totalCost / safeBudget : 0,
  };
}

// ---------------------------------------------------------------------------
// Pareto Frontier Analysis
// ---------------------------------------------------------------------------

/**
 * Compute the Pareto frontier for cost vs benefit across budget levels.
 * Useful for visualizing the efficiency frontier.
 *
 * @param {Array} assets
 * @param {number} maxBudget
 * @param {number} steps - number of budget steps to evaluate
 * @param {Object} weights
 * @param {string} method - 'bcr' (greedy) | 'knapsack' (DP), matches optimizePortfolio
 * @returns {Array<{budget:number, benefit:number, count:number, utilization:number}>}
 */
export function paretoFrontier(assets, maxBudget, steps = 20, weights = {}, method = 'bcr') {
  const results = [];

  for (let i = 1; i <= steps; i++) {
    const budget = (i / steps) * maxBudget;
    const result = optimizePortfolio(assets, budget, { weights, method });
    results.push({
      budget,
      benefit: result.totalBenefit,
      count: result.assetCount,
      utilization: result.utilization,
      selectedIds: result.selected.map((a) => a.id),
    });
  }

  return results;
}

// ---------------------------------------------------------------------------
// Risk Assessment
// ---------------------------------------------------------------------------

/**
 * Compute the overall portfolio risk score.
 * Weighted by traffic volume and condition.
 */
export function portfolioRisk(assets) {
  if (assets.length === 0) return 0;

  let totalRisk = 0;
  let totalWeight = 0;

  for (const asset of assets) {
    const trafficVolume = Number.isFinite(asset.trafficVolume) ? asset.trafficVolume : 1;
    const riskScore = Number.isFinite(asset.riskScore) ? asset.riskScore : 0;
    const condition = Number.isFinite(asset.condition) ? asset.condition : 100;
    const weight = Math.max(1, trafficVolume);
    const risk = (riskScore * (100 - condition)) / 100;
    totalRisk += risk * weight;
    totalWeight += weight;
  }

  if (totalWeight <= 0) return 0;
  const result = totalRisk / totalWeight;
  return Number.isFinite(result) ? result : 0;
}

/**
 * Compute risk reduction from a set of repairs.
 */
export function riskReduction(assets, selectedIds) {
  const selectedSet = new Set(selectedIds);

  const beforeRisk = portfolioRisk(assets);

  const repairedAssets = assets.map((a) =>
    selectedSet.has(a.id)
      ? { ...a, condition: Math.min(100, a.condition + 40), riskScore: a.riskScore * (1 - a.safetyImprovement) }
      : a
  );

  const afterRisk = portfolioRisk(repairedAssets);

  return {
    before: beforeRisk,
    after: afterRisk,
    reduction: beforeRisk - afterRisk,
    reductionPercent: beforeRisk > 0 ? ((beforeRisk - afterRisk) / beforeRisk) * 100 : 0,
  };
}

// ---------------------------------------------------------------------------
// Scenario Generation (deterministic)
// ---------------------------------------------------------------------------

/**
 * Generate a deterministic synthetic portfolio for testing/demo.
 */
export function generateSyntheticPortfolio(seed = 42, count = 12) {
  let a = seed >>> 0;
  const rand = () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  const assets = [];
  // Name pools separated by type to avoid mismatches (e.g. "Riverside Bridge" as a road)
  const bridgeNames = [
    'Main St Overpass', 'Riverside Bridge', 'Oak Avenue Span',
    'Mill Creek Crossing', 'Downtown Viaduct', 'County Line Bridge',
    'Heritage Trail Bridge', 'Harbor View Span', 'Memorial Bridge',
    'Cedar Ridge Crossing', 'Union Street Viaduct', 'Foundry Bridge',
  ];
  const roadNames = [
    'Highway 101 Interchange', 'Elm Street Corridor', 'Industrial Park Road',
    'Lake View Drive', 'Commerce Way', 'Airport Boulevard',
    'River Road', 'Technology Drive', 'Commerce Way Extension',
    'Maple Avenue', 'Industrial Parkway', 'Sunset Boulevard',
  ];

  for (let i = 0; i < count; i++) {
    const type = i % 2 === 0 ? 'bridge' : 'road';
    const namePool = type === 'bridge' ? bridgeNames : roadNames;
    const nameIdx = Math.floor(i / 2) % namePool.length;
    const condition = 20 + rand() * 60; // 20-80
    const riskScore = 0.1 + rand() * 0.7; // 0.1-0.8
    const trafficVolume = type === 'bridge' ? 5000 + rand() * 45000 : 2000 + rand() * 28000;
    const repairCost = type === 'bridge' ? 2 + rand() * 8 : 0.5 + rand() * 3;
    const lifeExtension = type === 'bridge' ? 15 + rand() * 25 : 5 + rand() * 10;
    const safetyImprovement = 0.3 + rand() * 0.5;
    const userDelayCost = trafficVolume * 0.0001 * (1 + rand());

    assets.push({
      id: `asset-${i + 1}`,
      name: namePool[nameIdx],
      type,
      condition: Math.round(condition * 10) / 10,
      riskScore: Math.round(riskScore * 1000) / 1000,
      trafficVolume: Math.round(trafficVolume),
      repairCost: Math.round(repairCost * 100) / 100,
      lifeExtension: Math.round(lifeExtension * 10) / 10,
      safetyImprovement: Math.round(safetyImprovement * 1000) / 1000,
      userDelayCost: Math.round(userDelayCost * 1000) / 1000,
    });
  }

  return assets;
}
