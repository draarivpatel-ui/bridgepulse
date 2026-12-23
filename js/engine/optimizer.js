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

  // Risk-weighted life extension benefit
  const riskBenefit = asset.riskScore * asset.lifeExtension * risk;

  // Safety improvement benefit (scaled by traffic volume)
  const trafficFactor = Math.log10(Math.max(1, asset.trafficVolume)) / 5;
  const safetyBenefit = asset.safetyImprovement * trafficFactor * 100 * safety;

  // Avoided user delay cost over the life extension period
  const delayBenefit = asset.userDelayCost * asset.lifeExtension * delay;

  const totalBenefit = riskBenefit + safetyBenefit + delayBenefit;

  return totalBenefit / asset.repairCost;
}

/**
 * Compute a composite priority score for an asset.
 * Higher score = higher priority for repair.
 */
export function priorityScore(asset, weights = {}) {
  const { condition: condW = 1.0, risk: riskW = 2.0, traffic: trafW = 1.0 } = weights;

  // Lower condition = higher priority (inverted)
  const conditionScore = (100 - asset.condition) / 100;

  // Risk score (already 0-1)
  const riskScore = asset.riskScore;

  // Traffic factor (log scale)
  const trafficScore = Math.log10(Math.max(1, asset.trafficVolume)) / 6;

  return (
    conditionScore * condW +
    riskScore * riskW +
    trafficScore * trafW
  );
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
    if (totalCost + asset.repairCost <= budget) {
      selected.push({ ...asset, bcr, selected: true });
      totalCost += asset.repairCost;
      totalBenefit += bcr * asset.repairCost;
    } else {
      skipped.push({ ...asset, bcr, selected: false, reason: 'budget' });
    }
  }

  return {
    selected,
    skipped,
    totalCost,
    totalBenefit,
    remainingBudget: budget - totalCost,
    budget,
    method: 'bcr-greedy',
    assetCount: selected.length,
    utilization: totalCost / budget,
  };
}

/**
 * 0/1 Knapsack via dynamic programming.
 * discretize costs to integer units of 0.1 $M for DP.
 */
function knapsackOptimize(assets, budget, weights) {
  // Discretize: use 0.1 $M as unit
  const unit = 0.1;
  const capacity = Math.floor(budget / unit);
  const n = assets.length;

  // Compute benefit (BCR * cost) for each asset
  const items = assets.map((asset) => ({
    asset,
    cost: Math.ceil(asset.repairCost / unit),
    benefit: benefitCostRatio(asset, weights) * asset.repairCost,
    bcr: benefitCostRatio(asset, weights),
  }));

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

  const totalCost = selected.reduce((s, a) => s + a.repairCost, 0);
  const totalBenefit = selected.reduce((s, a) => s + a.bcr * a.repairCost, 0);

  return {
    selected,
    skipped,
    totalCost,
    totalBenefit,
    remainingBudget: budget - totalCost,
    budget,
    method: 'knapsack-dp',
    assetCount: selected.length,
    utilization: totalCost / budget,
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
    const weight = Math.max(1, asset.trafficVolume);
    const risk = (asset.riskScore * (100 - asset.condition)) / 100;
    totalRisk += risk * weight;
    totalWeight += weight;
  }

  return totalRisk / totalWeight;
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
    reductionPercent: ((beforeRisk - afterRisk) / beforeRisk) * 100,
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
