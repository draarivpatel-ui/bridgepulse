/**
 * BridgePulse Presets
 * Four realistic infrastructure scenarios for the Smart Infrastructure hackathon.
 * All values are deterministic and based on real-world engineering parameters.
 */

export const PRESETS = {
  interstateSteelGirder: {
    id: 'interstate-steel-girder',
    name: 'Interstate Steel Girder Overpass',
    description: 'Modern multi-lane interstate overpass with steel plate girders. High traffic volume, good condition, designed for 75-year life.',
    icon: 'bridge',
    beam: {
      supportType: 'simply-supported',
      L: 35, // m
      w: 45, // kN/m dead load
      pointLoads: [
        { P: 120, a: 12 }, // HS-20 truck axle
        { P: 120, a: 16 },
        { P: 120, a: 24 },
        { P: 120, a: 28 },
      ],
      E: 200e6, // kN/m^2 (steel)
      I: 0.085, // m^4
      c: 0.75, // m (depth to extreme fiber)
      mBar: 8500, // kg/m
    },
    fatigue: {
      category: 'B',
      adtt: 12500,
      currentDamage: 0.15,
      annualGrowthRate: 0.02,
    },
    pavement: {
      duration: 30,
      sampleRate: 100,
      speed: 28, // ~100 km/h
      seed: 1001,
      roughness: 0.15,
      potholes: [], // Well-maintained interstate
    },
    portfolio: {
      budget: 25, // $M
      seed: 2001,
      assetCount: 10,
    },
  },

  agingRuralTruss: {
    id: 'aging-rural-truss',
    name: 'Aging Rural Truss Bridge',
    description: '1950s-era rural truss bridge with section loss and fatigue cracks. Low traffic but high consequence of failure. Load posted.',
    icon: 'bridge',
    beam: {
      supportType: 'simply-supported',
      L: 48, // m
      w: 28, // kN/m (lighter deck)
      pointLoads: [
        { P: 80, a: 20 }, // Legal load limit
        { P: 80, a: 28 },
      ],
      E: 200e6,
      I: 0.042, // m^4 (reduced from section loss)
      c: 0.60,
      mBar: 5200,
    },
    fatigue: {
      category: 'E', // Severe detail category for old riveted connections
      adtt: 850,
      currentDamage: 0.62,
      annualGrowthRate: 0.01,
    },
    pavement: {
      duration: 25,
      sampleRate: 100,
      speed: 12, // Slow crossing
      seed: 1002,
      roughness: 0.55,
      potholes: [
        { position: 80, severity: 0.8, width: 1.2 },
        { position: 180, severity: 0.6, width: 0.8 },
      ],
    },
    portfolio: {
      budget: 8, // $M - limited rural county budget
      seed: 2002,
      assetCount: 8,
    },
  },

  urbanArterialPothole: {
    id: 'urban-arterial-pothole',
    name: 'Urban Arterial Pothole Corridor',
    description: 'Dense urban arterial with severe pavement deterioration. High pothole density, moderate traffic, frequent utility cuts.',
    icon: 'road',
    beam: {
      supportType: 'simply-supported',
      L: 22, // m (short span over utility corridor)
      w: 38,
      pointLoads: [
        { P: 100, a: 8 },
        { P: 100, a: 14 },
      ],
      E: 200e6,
      I: 0.055,
      c: 0.55,
      mBar: 6800,
    },
    fatigue: {
      category: 'C',
      adtt: 8200,
      currentDamage: 0.35,
      annualGrowthRate: 0.03,
    },
    pavement: {
      duration: 40,
      sampleRate: 100,
      speed: 10, // Slow urban traffic ~36 km/h
      seed: 1003,
      roughness: 0.75,
      potholes: [
        { position: 30, severity: 1.2, width: 1.5 },
        { position: 55, severity: 0.9, width: 1.0 },
        { position: 90, severity: 1.5, width: 2.0 },
        { position: 130, severity: 0.7, width: 0.8 },
        { position: 175, severity: 1.1, width: 1.3 },
        { position: 220, severity: 0.8, width: 1.0 },
        { position: 280, severity: 1.3, width: 1.8 },
        { position: 340, severity: 0.6, width: 0.7 },
      ],
    },
    portfolio: {
      budget: 15,
      seed: 2003,
      assetCount: 14,
    },
  },

  heavyFreightFatigue: {
    id: 'heavy-freight-fatigue',
    name: 'Heavy Freight Route Fatigue Audit',
    description: 'Critical freight corridor with high ADTT and heavy axle loads. Accelerated fatigue damage on steel details. Priority for reinforcement.',
    icon: 'bridge',
    beam: {
      supportType: 'simply-supported',
      L: 42,
      w: 52, // Heavy deck + utilities
      pointLoads: [
        { P: 180, a: 10 }, // Heavy freight permit load
        { P: 180, a: 14 },
        { P: 180, a: 28 },
        { P: 180, a: 32 },
      ],
      E: 200e6,
      I: 0.095,
      c: 0.80,
      mBar: 9200,
    },
    fatigue: {
      category: 'D',
      adtt: 18500, // Very high truck traffic
      currentDamage: 0.48,
      annualGrowthRate: 0.04, // Rapid growth
    },
    pavement: {
      duration: 35,
      sampleRate: 100,
      speed: 22,
      seed: 1004,
      roughness: 0.40,
      potholes: [
        { position: 120, severity: 0.7, width: 1.0 },
        { position: 250, severity: 0.5, width: 0.8 },
      ],
    },
    portfolio: {
      budget: 40, // $M - major freight corridor investment
      seed: 2004,
      assetCount: 16,
    },
  },
};

export const PRESET_LIST = Object.values(PRESETS);

export function getPreset(id) {
  return PRESET_LIST.find((p) => p.id === id) || null;
}
