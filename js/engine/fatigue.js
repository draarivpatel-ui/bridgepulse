/**
 * BridgePulse Fatigue Engine
 * S-N curve (Basquin's law) and Palmgren-Miner cumulative damage model.
 * AASHTO steel bridge detail categories A through E.
 * Zero Math.random() - fully deterministic.
 */

// ---------------------------------------------------------------------------
// AASHTO S-N Curve Parameters (Basquin: N = A / (Delta_sigma)^m)
// Delta_sigma in MPa, N = cycles to failure
// Source: AASHTO LRFD Bridge Design Specifications,
//   Table 6.6.1.2.5-1 (detail categories) and Table 6.6.1.2.3-1 (fatigue limits)
// A constants in MPa^3 (SI units), m = 3.0 for all categories
// ---------------------------------------------------------------------------

export const AASHTO_CATEGORIES = {
  A: {
    name: 'Category A',
    description: 'Plain member, base metal with rolled or cleaned surfaces',
    A: 8.20e12, // MPa^3 (820e10)
    m: 3.0,
    threshold: 165, // MPa, constant-amplitude fatigue limit
  },
  B: {
    name: 'Category B',
    description: 'Gross section, continuous welds, anchor bolts',
    A: 3.93e12, // MPa^3 (393e10)
    m: 3.0,
    threshold: 110,
  },
  C: {
    name: 'Category C',
    description: 'Stiffeners, shear connectors, fillet welds',
    A: 1.44e12, // MPa^3 (144e10)
    m: 3.0,
    threshold: 69,
  },
  D: {
    name: 'Category D',
    description: 'Non-load-carrying attachments, transverse stiffeners',
    A: 7.20e11, // MPa^3 (72e10)
    m: 3.0,
    threshold: 48,
  },
  E: {
    name: 'Category E',
    description: 'Load-carrying welds, cover plates, severe details',
    A: 3.60e11, // MPa^3 (36e10)
    m: 3.0,
    threshold: 31,
  },
};

// ---------------------------------------------------------------------------
// S-N Curve Functions
// ---------------------------------------------------------------------------

/**
 * Cycles to failure N for a given stress range using Basquin's law.
 * N = A / (Delta_sigma)^m
 * If Delta_sigma <= threshold, N = Infinity (infinite life region).
 *
 * @param {number} deltaSigma - stress range (MPa)
 * @param {string} category - AASHTO detail category ('A'|'B'|'C'|'D'|'E')
 * @returns {number} cycles to failure (Infinity if below threshold)
 */
export function cyclesToFailure(deltaSigma, category) {
  const cat = AASHTO_CATEGORIES[category];
  if (!cat) throw new Error(`Unknown AASHTO category: ${category}`);
  if (deltaSigma <= 0) return Infinity;
  if (deltaSigma <= cat.threshold) return Infinity;
  return cat.A / Math.pow(deltaSigma, cat.m);
}

/**
 * Stress range for a given number of cycles (inverse of Basquin).
 * Delta_sigma = (A / N)^(1/m)
 */
export function stressRangeForCycles(N, category) {
  const cat = AASHTO_CATEGORIES[category];
  if (!cat) throw new Error(`Unknown AASHTO category: ${category}`);
  if (N <= 0) return Infinity;
  return Math.pow(cat.A / N, 1 / cat.m);
}

/**
 * Generate S-N curve data points for plotting (log-log).
 * Returns array of { deltaSigma, N } points.
 */
export function generateSNcurve(category, options = {}) {
  const { minStress = 10, maxStress = 500, points = 50 } = options;
  const cat = AASHTO_CATEGORIES[category];
  if (!cat) throw new Error(`Unknown AASHTO category: ${category}`);

  const result = [];
  const logMin = Math.log10(minStress);
  const logMax = Math.log10(maxStress);

  for (let i = 0; i < points; i++) {
    const logS = logMin + (i / (points - 1)) * (logMax - logMin);
    const deltaSigma = Math.pow(10, logS);
    const N = cyclesToFailure(deltaSigma, category);
    result.push({ deltaSigma, N: N === Infinity ? null : N });
  }
  return result;
}

// ---------------------------------------------------------------------------
// Palmgren-Miner Cumulative Damage
// ---------------------------------------------------------------------------

/**
 * Compute Miner's cumulative damage D = sum(n_i / N_i).
 *
 * @param {Array<{n:number, deltaSigma:number}>} spectrum - load spectrum
 * @param {string} category - AASHTO detail category
 * @returns {Object} { D, details: [{n, deltaSigma, N, damage}], failed }
 */
export function minerDamage(spectrum, category) {
  const cat = AASHTO_CATEGORIES[category];
  if (!cat) throw new Error(`Unknown AASHTO category: ${category}`);

  let D = 0;
  const details = [];

  for (const { n, deltaSigma } of spectrum) {
    const N = cyclesToFailure(deltaSigma, category);
    const damage = N === Infinity ? 0 : n / N;
    D += damage;
    details.push({ n, deltaSigma, N, damage });
  }

  return {
    D,
    details,
    failed: D >= 1.0,
    category,
  };
}

/**
 * Compute remaining service life in years given annual cycle spectrum.
 *
 * @param {Array<{n:number, deltaSigma:number}>} annualSpectrum - cycles per year at each stress range
 * @param {string} category - AASHTO detail category
 * @param {number} currentDamage - existing accumulated damage D (0 to 1)
 * @param {number} annualGrowthRate - ADTT growth rate (e.g. 0.02 for 2%)
 * @param {number} maxYears - cap on projection (default 200)
 * @returns {Object} { yearsRemaining, annualDamage, projectedDamage, yearlyBreakdown }
 */
export function remainingLife(
  annualSpectrum,
  category,
  currentDamage = 0,
  annualGrowthRate = 0,
  maxYears = 200
) {
  const cat = AASHTO_CATEGORIES[category];
  if (!cat) throw new Error(`Unknown AASHTO category: ${category}`);

  // Compute base annual damage (year 0)
  let baseAnnualDamage = 0;
  for (const { n, deltaSigma } of annualSpectrum) {
    const N = cyclesToFailure(deltaSigma, category);
    if (N !== Infinity) {
      baseAnnualDamage += n / N;
    }
  }

  if (currentDamage >= 1.0) {
    return {
      yearsRemaining: 0,
      annualDamage: baseAnnualDamage,
      projectedDamage: currentDamage,
      yearlyBreakdown: [],
      category,
      failed: true,
      note: 'Cumulative damage already at or above failure threshold (D >= 1.0)',
    };
  }

  if (baseAnnualDamage <= 0) {
    return {
      yearsRemaining: Infinity,
      annualDamage: 0,
      projectedDamage: currentDamage,
      yearlyBreakdown: [],
      category,
      failed: false,
      note: 'All stress ranges below fatigue threshold - infinite life',
    };
  }

  let D = currentDamage;
  let year = 0;
  const yearlyBreakdown = [];

  while (D < 1.0 && year < maxYears) {
    const growthFactor = Math.pow(1 + annualGrowthRate, year);
    const yearDamage = baseAnnualDamage * growthFactor;
    D += yearDamage;
    yearlyBreakdown.push({
      year: year + 1,
      annualDamage: yearDamage,
      cumulativeDamage: D,
      growthFactor,
    });
    year++;
  }

  // Interpolate final partial year
  let yearsRemaining = year;
  if (D >= 1.0 && yearlyBreakdown.length > 0) {
    const last = yearlyBreakdown[yearlyBreakdown.length - 1];
    const prevD = last.cumulativeDamage - last.annualDamage;
    const overshoot = last.cumulativeDamage - 1.0;
    const fraction = 1 - overshoot / last.annualDamage;
    yearsRemaining = year - 1 + fraction;
  }

  return {
    yearsRemaining: D >= 1.0 ? yearsRemaining : Infinity,
    annualDamage: baseAnnualDamage,
    projectedDamage: D,
    yearlyBreakdown,
    category,
    failed: D >= 1.0,
  };
}

/**
 * Compute fatigue life in years for a single constant stress range.
 * N_total = A / (Delta_sigma)^m, life = N_total / cycles_per_year
 */
export function constantAmplitudeLife(deltaSigma, cyclesPerYear, category) {
  const N = cyclesToFailure(deltaSigma, category);
  if (N === Infinity) return Infinity;
  if (cyclesPerYear <= 0) return Infinity;
  return N / cyclesPerYear;
}

/**
 * Generate a deterministic synthetic traffic spectrum based on ADTT.
 * Uses seeded PRNG for reproducibility.
 *
 * @param {number} adtt - average daily truck traffic
 * @param {string} category - AASHTO category (determines stress distribution)
 * @param {number} seed - PRNG seed
 * @param {number} days - number of days to simulate (default 365)
 * @returns {Array<{n:number, deltaSigma:number}>} annual spectrum
 */
export function syntheticTrafficSpectrum(adtt, category, seed = 42, days = 365) {
  // Deterministic PRNG
  let a = seed >>> 0;
  const rand = () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  // Stress range distribution parameters by category (MPa)
  const stressParams = {
    A: { mean: 80, std: 25, min: 20, max: 200 },
    B: { mean: 60, std: 20, min: 15, max: 160 },
    C: { mean: 45, std: 15, min: 10, max: 120 },
    D: { mean: 35, std: 12, min: 8, max: 90 },
    E: { mean: 25, std: 10, min: 5, max: 70 },
  };

  const params = stressParams[category] || stressParams.C;
  const totalTrucks = Math.floor(adtt * days);

  if (totalTrucks <= 0) {
    return [];
  }

  // Bin stress ranges into histogram using bounded deterministic sampling
  // (up to 10,000 Box-Muller draws) scaled via largest-remainder method so
  // sum(n) === totalTrucks exactly without multi-million-iteration UI freezes.
  const bins = 20;
  const binWidth = (params.max - params.min) / bins;
  const sampleN = Math.min(totalTrucks, 10000);
  const sampleHist = new Array(bins).fill(0);

  for (let i = 0; i < sampleN; i++) {
    // Box-Muller transform for normal distribution (deterministic with seeded rand)
    const u1 = rand();
    const u2 = rand();
    const z = Math.sqrt(-2 * Math.log(u1 + 1e-12)) * Math.cos(2 * Math.PI * u2);
    let stress = params.mean + z * params.std;
    stress = Math.max(params.min, Math.min(params.max, stress));

    const binIdx = Math.min(bins - 1, Math.floor((stress - params.min) / binWidth));
    sampleHist[binIdx]++;
  }

  let histogram;
  if (sampleN === totalTrucks) {
    histogram = sampleHist;
  } else {
    const scale = totalTrucks / sampleN;
    const raw = sampleHist.map((count) => count * scale);
    histogram = raw.map((v) => Math.floor(v));
    let remainder = totalTrucks - histogram.reduce((s, v) => s + v, 0);
    const order = raw
      .map((v, idx) => ({ idx, frac: v - histogram[idx] }))
      .sort((a, b) => (b.frac !== a.frac ? b.frac - a.frac : a.idx - b.idx));
    for (let k = 0; k < remainder; k++) {
      histogram[order[k].idx]++;
    }
  }

  // Convert histogram to spectrum
  const spectrum = [];
  for (let i = 0; i < bins; i++) {
    if (histogram[i] > 0) {
      const deltaSigma = params.min + (i + 0.5) * binWidth;
      spectrum.push({ n: histogram[i], deltaSigma });
    }
  }

  return spectrum;
}

/**
 * ADTT growth sensitivity analysis.
 * Returns remaining life at various growth rates.
 */
export function growthSensitivity(
  annualSpectrum,
  category,
  currentDamage = 0,
  growthRates = [0, 0.01, 0.02, 0.03, 0.05]
) {
  return growthRates.map((rate) => {
    const result = remainingLife(annualSpectrum, category, currentDamage, rate);
    return {
      growthRate: rate,
      growthPercent: rate * 100,
      yearsRemaining: result.yearsRemaining,
      annualDamage: result.annualDamage,
    };
  });
}
