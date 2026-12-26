/**
 * BridgePulse Beam Engine
 * Euler-Bernoulli beam solver for simply-supported and cantilevered spans.
 * All formulas are exact closed-form solutions using Macaulay/superposition.
 * Zero Math.random() - fully deterministic.
 */

// ---------------------------------------------------------------------------
// Seeded PRNG (mulberry32) for any synthetic noise needs
// ---------------------------------------------------------------------------
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------------------------------------------------------------------------
// Beam Solver
// ---------------------------------------------------------------------------

/**
 * Solve a beam under uniform dead load w (kN/m) and point loads P_i at a_i.
 *
 * @param {Object} config
 * @param {string} config.supportType - 'simply-supported' | 'cantilever'
 * @param {number} config.L - span length (m)
 * @param {number} config.w - uniform dead load (kN/m)
 * @param {Array<{P:number, a:number}>} config.pointLoads - point loads (kN) at positions (m from left)
 * @param {number} config.E - Young's modulus (kN/m^2, e.g. 200e6 for steel). Internally converted to N/m^2 for natural frequency calculation.
 * @param {number} config.I - moment of inertia (m^4)
 * @param {number} config.c - distance from neutral axis to extreme fiber (m)
 * @param {number} [config.mBar] - mass per unit length (kg/m) for natural frequency
 * @param {number} [config.samples=200] - number of sample points along span
 * @returns {Object} results with reactions, shear, moment, stress, deflection arrays
 */
export function solveBeam(config) {
  const {
    supportType,
    L,
    w,
    pointLoads = [],
    E,
    I,
    c,
    mBar = 0,
    samples = 200,
  } = config;

  validateBeamConfig(config);

  const EI = E * I;

  // Compute reactions
  const reactions = computeReactions(supportType, L, w, pointLoads);

  // Generate sample points
  const xs = [];
  for (let i = 0; i <= samples; i++) {
    xs.push((i / samples) * L);
  }

  // Compute shear, moment, stress, deflection at each point
  const shear = xs.map((x) => computeShear(supportType, x, L, w, pointLoads, reactions));
  const moment = xs.map((x) => computeMoment(supportType, x, L, w, pointLoads, reactions));
  const stress = moment.map((M) => (M * c) / I);
  const deflection = xs.map((x) =>
    computeDeflection(supportType, x, L, w, pointLoads, reactions, EI)
  );

  // Live-load-only response (point loads only, w=0) for AASHTO deflection check
  // and cyclic live-load stress range handoff to the Fatigue module.
  // AASHTO LRFD deflection and fatigue criteria apply to live load alone, not dead + live.
  const liveReactions = computeReactions(supportType, L, 0, pointLoads);
  const liveMoment = xs.map((x) => computeMoment(supportType, x, L, 0, pointLoads, liveReactions));
  const liveStress = liveMoment.map((M) => (M * c) / I);
  const liveDeflection = xs.map((x) =>
    computeDeflection(supportType, x, L, 0, pointLoads, liveReactions, EI)
  );

  // Find max values
  const maxMoment = Math.max(...moment.map(Math.abs));
  const maxShear = Math.max(...shear.map(Math.abs));
  const maxStress = Math.max(...stress.map(Math.abs));
  const maxDeflection = Math.max(...deflection.map(Math.abs));
  const liveLoadMaxStress = liveStress.length > 0
    ? Math.max(...liveStress.map(Math.abs))
    : 0;
  const liveLoadMaxDeflection = liveDeflection.length > 0
    ? Math.max(...liveDeflection.map(Math.abs))
    : 0;

  // AASHTO LRFD live-load deflection limit:
  // L/800 for simply-supported highway spans, L/300 for cantilevers
  const deflectionLimitRatio = supportType === 'cantilever' ? 300 : 800;
  const deflectionLimitLabel = supportType === 'cantilever' ? 'L/300' : 'L/800';
  const deflectionLimit = L / deflectionLimitRatio;
  const deflectionPass = liveLoadMaxDeflection <= deflectionLimit;
  const deflectionRatio = deflectionLimit > 0 ? liveLoadMaxDeflection / deflectionLimit : 0;

  // Fundamental natural frequency:
  // Simply-supported: f1 = (pi / (2 * L^2)) * sqrt(E * I / m_bar)
  // Cantilever (mode 1, beta1*L = 1.87510407):
  //   f1 = (1.87510407^2 / (2 * pi * L^2)) * sqrt(E * I / m_bar)
  // E is provided in kN/m^2; convert to N/m^2 (Pa) by multiplying by 1000
  // so units are consistent with mBar in kg/m.
  let f1 = null;
  if (mBar > 0) {
    const E_Pa = E * 1000; // kN/m^2 -> N/m^2
    if (supportType === 'cantilever') {
      const beta1L = 1.87510407;
      f1 = ((beta1L * beta1L) / (2 * Math.PI * L * L)) * Math.sqrt((E_Pa * I) / mBar);
    } else {
      f1 = (Math.PI / (2 * L * L)) * Math.sqrt((E_Pa * I) / mBar);
    }
  }

  return {
    supportType,
    L,
    w,
    pointLoads,
    E,
    I,
    c,
    EI,
    reactions,
    xs,
    shear,
    moment,
    stress,
    deflection,
    liveMoment,
    liveStress,
    liveDeflection,
    maxMoment,
    maxShear,
    maxStress,
    maxDeflection,
    liveLoadMaxStress,
    liveLoadMaxDeflection,
    deflectionLimit,
    deflectionLimitLabel,
    deflectionPass,
    deflectionRatio,
    f1,
  };
}

function validateBeamConfig(config) {
  const { supportType, L, w, E, I, c } = config;
  if (supportType !== 'simply-supported' && supportType !== 'cantilever') {
    throw new Error(`Invalid supportType: ${supportType}`);
  }
  if (L <= 0) throw new Error('L must be positive');
  if (w < 0) throw new Error('w must be non-negative');
  if (E <= 0) throw new Error('E must be positive');
  if (I <= 0) throw new Error('I must be positive');
  if (c <= 0) throw new Error('c must be positive');
  for (const pl of config.pointLoads || []) {
    if (pl.a < 0 || pl.a > L) {
      throw new Error(`Point load position a=${pl.a} outside span [0, ${L}]`);
    }
  }
}

/**
 * Compute support reactions.
 * Returns { R_A, R_B, M_A } where M_A is the fixed-end moment for cantilever.
 */
function computeReactions(supportType, L, w, pointLoads) {
  const totalUDL = w * L;
  let totalPoint = 0;
  let momentAboutA = 0;

  for (const { P, a } of pointLoads) {
    totalPoint += P;
    momentAboutA += P * a;
  }

  if (supportType === 'simply-supported') {
    // Sum moments about A: R_B * L = w*L*(L/2) + sum(P_i * a_i)
    const momentFromUDL = totalUDL * (L / 2);
    const R_B = (momentFromUDL + momentAboutA) / L;
    const R_A = totalUDL + totalPoint - R_B;
    return { R_A, R_B, M_A: 0 };
  } else {
    // Cantilever: fixed at A (x=0), free at B (x=L)
    // R_A = total load, M_A = moment about A from all loads
    const R_A = totalUDL + totalPoint;
    const M_A = totalUDL * (L / 2) + momentAboutA;
    return { R_A, R_B: 0, M_A };
  }
}

/**
 * Shear force V(x) using Macaulay bracket notation.
 */
function computeShear(supportType, x, L, w, pointLoads, reactions) {
  const { R_A, R_B, M_A } = reactions;

  if (supportType === 'simply-supported') {
    let V = R_A - w * x;
    for (const { P, a } of pointLoads) {
      if (x >= a) V -= P;
    }
    return V;
  } else {
    // Cantilever: V(x) = -(w * (L - x) + sum of P_i where a_i >= x)
    let V = -w * (L - x);
    for (const { P, a } of pointLoads) {
      if (a >= x) V -= P;
    }
    return V;
  }
}

/**
 * Bending moment M(x) using Macaulay/superposition.
 */
function computeMoment(supportType, x, L, w, pointLoads, reactions) {
  const { R_A, M_A } = reactions;

  if (supportType === 'simply-supported') {
    // M(x) = R_A * x - w * x^2 / 2 - sum(P_i * (x - a_i)) for x >= a_i
    let M = R_A * x - (w * x * x) / 2;
    for (const { P, a } of pointLoads) {
      if (x >= a) M -= P * (x - a);
    }
    return M;
  } else {
    // Cantilever fixed at x=0:
    // M(x) = -M_A + R_A * x - w * x^2 / 2 - sum(P_i * (x - a_i)) for x >= a_i
    // Actually simpler: M(x) = -(moment of loads to the right of x)
    // M(x) = -[w * (L-x)^2 / 2 + sum(P_i * (a_i - x)) for a_i >= x]
    let M = -(w * (L - x) * (L - x)) / 2;
    for (const { P, a } of pointLoads) {
      if (a >= x) M -= P * (a - x);
    }
    return M;
  }
}

/**
 * Deflection delta(x) via Macaulay/superposition (Euler-Bernoulli).
 * Uses double integration of M/EI with boundary conditions.
 */
function computeDeflection(supportType, x, L, w, pointLoads, reactions, EI) {
  const { R_A, M_A } = reactions;

  if (supportType === 'simply-supported') {
    // For simply-supported beam with UDL + point loads:
    // EI * d^2y/dx^2 = M(x)
    // Integrating twice with y(0)=0, y(L)=0
    //
    // For UDL only: delta(x) = (w * x * (L^3 - 2*L*x^2 + x^3)) / (24 * EI)
    // For point load P at a: use Macaulay
    //
    // General solution via Macaulay:
    // EI * y(x) = R_A * x^3/6 - w * x^4/24 - sum(P_i * <x-a_i>^3/6) + C1*x + C2
    // y(0)=0 => C2=0
    // y(L)=0 => C1 = -(R_A*L^3/6 - w*L^4/24 - sum(P_i*(L-a_i)^3/6)) / L

    let term = (R_A * x * x * x) / 6 - (w * x * x * x * x) / 24;
    let termAtL = (R_A * L * L * L) / 6 - (w * L * L * L * L) / 24;

    for (const { P, a } of pointLoads) {
      if (x >= a) {
        term -= (P * Math.pow(x - a, 3)) / 6;
      }
      termAtL -= (P * Math.pow(L - a, 3)) / 6;
    }

    const C1 = -termAtL / L;
    const y = (term + C1 * x) / EI;
    return y;
  } else {
    // Cantilever fixed at x=0: y(0)=0, y'(0)=0
    // EI * y(x) = -M_A * x^2/2 + R_A * x^3/6 - w * x^4/24 - sum(P_i * <x-a_i>^3/6)
    // Wait, need to be careful with signs.
    //
    // For cantilever with fixed support at left (x=0):
    // M(x) = -M_A + R_A*x - w*x^2/2 - sum(P_i*<x-a_i>)
    // But we computed M(x) differently above. Let me use the direct integration.
    //
    // Actually for cantilever, it's easier:
    // The bending moment at x due to loads to the right:
    // M(x) = -[w*(L-x)^2/2 + sum(P_i*(a_i-x)) for a_i>=x]
    //
    // EI * y'' = M(x)
    // Integrating from 0 to x with y(0)=0, y'(0)=0:
    //
    // For UDL on cantilever: delta(x) = w*x^2*(6*L^2 - 4*L*x + x^2)/(24*EI)
    // For point load P at a (a>=x): delta contribution = P*(3*a*x^2 - x^3)/(6*EI)
    // For point load P at a (a<x): delta contribution = P*(3*x*a^2 - a^3)/(6*EI) ... 
    // Actually let me use the standard Macaulay approach.

    // EI*y'' = M(x) where M(x) is the internal bending moment
    // For cantilever fixed at x=0, taking the free body to the right:
    // M(x) = -w*(L-x)^2/2 - sum(P_i * (a_i - x)) for a_i >= x
    //
    // Let me integrate M/EI twice from 0 to x.
    // Better: use superposition of standard cases.

    let y = 0;

    // UDL contribution: delta(x) = w * x^2 * (6*L^2 - 4*L*x + x^2) / (24 * EI)
    y += (w * x * x * (6 * L * L - 4 * L * x + x * x)) / (24 * EI);

    // Point load contributions
    for (const { P, a } of pointLoads) {
      if (x <= a) {
        // Load is to the right of x: delta = P * x^2 * (3*a - x) / (6 * EI)
        y += (P * x * x * (3 * a - x)) / (6 * EI);
      } else {
        // Load is to the left of x: delta = P * a^2 * (3*x - a) / (6 * EI)
        y += (P * a * a * (3 * x - a)) / (6 * EI);
      }
    }

    // Return downward-negative deflection to match simply-supported sign convention
    return y === 0 ? 0 : -y;
  }
}

/**
 * Quick closed-form check: midspan moment for simply-supported beam.
 * M_mid = P*L/4 + w*L^2/8 (for center point load P and UDL w)
 */
export function midspanMomentSimple(P, w, L) {
  return (P * L) / 4 + (w * L * L) / 8;
}

/**
 * Quick closed-form check: midspan deflection for simply-supported beam.
 * delta_mid = P*L^3/(48*EI) + 5*w*L^4/(384*EI)
 */
export function midspanDeflectionSimple(P, w, L, EI) {
  return (P * L * L * L) / (48 * EI) + (5 * w * L * L * L * L) / (384 * EI);
}

/**
 * Compute shear and moment at a specific point (convenience function).
 */
export function shearAt(supportType, x, L, w, pointLoads) {
  const reactions = computeReactions(supportType, L, w, pointLoads);
  return computeShear(supportType, x, L, w, pointLoads, reactions);
}

export function momentAt(supportType, x, L, w, pointLoads) {
  const reactions = computeReactions(supportType, L, w, pointLoads);
  return computeMoment(supportType, x, L, w, pointLoads, reactions);
}

export function deflectionAt(supportType, x, L, w, pointLoads, EI) {
  const reactions = computeReactions(supportType, L, w, pointLoads);
  return computeDeflection(supportType, x, L, w, pointLoads, reactions, EI);
}
