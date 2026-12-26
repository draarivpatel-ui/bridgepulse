/**
 * BridgePulse Pavement Engine
 * Roadway accelerometer pothole detection and IRI roughness estimation.
 * Deterministic synthetic trace generation + CSV import support.
 * Zero Math.random() - uses seeded mulberry32 PRNG.
 */

import { mulberry32 } from './beam.js';

// ---------------------------------------------------------------------------
// Synthetic Accelerometer Trace Generation
// ---------------------------------------------------------------------------

/**
 * Generate a deterministic synthetic Z-axis accelerometer trace.
 * Simulates a vehicle driving over road with optional potholes.
 *
 * @param {Object} options
 * @param {number} options.duration - trace duration (seconds)
 * @param {number} options.sampleRate - samples per second (Hz)
 * @param {number} options.speed - vehicle speed (m/s)
 * @param {number} options.seed - PRNG seed for reproducibility
 * @param {Array<{position:number, severity:number, width:number}>} options.potholes - pothole definitions
 * @param {number} options.roughness - base road roughness (0-1)
 * @returns {{ time:number[], accel:number[], distance:number[], sampleRate:number, speed:number }}
 */
export function generateSyntheticTrace(options = {}) {
  const {
    duration = 30,
    sampleRate = 100,
    speed = 15,
    seed = 12345,
    potholes = [],
    roughness = 0.3,
  } = options;

  const rand = mulberry32(seed);
  const numSamples = Math.floor(duration * sampleRate);
  const dt = 1 / sampleRate;

  const time = [];
  const accel = [];
  const distance = [];

  // Precompute pothole influence zones
  const potholeZones = potholes.map((p) => ({
    start: p.position - p.width / 2,
    end: p.position + p.width / 2,
    severity: p.severity,
    center: p.position,
    width: p.width,
  }));

  // Draw road-texture harmonic frequencies and phases ONCE per trace.
  // Drawing them per-sample would produce white noise instead of smooth road texture.
  // Amplitudes are kept well below the default 0.3g detection threshold (worst-case
  // in-phase sum is ~0.18g at roughness 1.0) so texture never triggers false positives.
  const harmonics = [];
  for (let k = 1; k <= 5; k++) {
    harmonics.push({
      freq: k * 2.5 + rand() * 2,
      phase: rand() * 2 * Math.PI,
      amp: (roughness * 0.08) / k,
    });
  }
  // Precompute per-sample small random component (seeded, deterministic)
  const microNoise = [];
  for (let i = 0; i < numSamples; i++) {
    microNoise.push((rand() - 0.5) * roughness * 0.1);
  }

  for (let i = 0; i < numSamples; i++) {
    const t = i * dt;
    const dist = speed * t;

    // Base roughness: sum of sinusoids with fixed per-trace frequencies/phases
    // produces smooth road texture rather than white noise
    let baseNoise = 0;
    for (const h of harmonics) {
      baseNoise += h.amp * Math.sin(2 * Math.PI * h.freq * t + h.phase);
    }

    // Small random component (precomputed)
    baseNoise += microNoise[i];

    // Pothole impacts: sharp negative spike followed by damped oscillation
    let potholeEffect = 0;
    for (const zone of potholeZones) {
      if (dist >= zone.start && dist <= zone.end) {
        const relPos = (dist - zone.center) / (zone.width / 2); // -1 to 1
        // Sharp impact: negative spike (wheel drops into pothole)
        const impact = -zone.severity * Math.exp(-relPos * relPos * 4);
        // Rebound: positive overshoot
        const rebound = zone.severity * 0.6 * Math.exp(-Math.pow(relPos - 0.5, 2) * 8);
        potholeEffect += impact + rebound;
      }
      // Damped oscillation after pothole
      if (dist > zone.end) {
        const afterDist = dist - zone.end;
        const decay = Math.exp(-afterDist * 2);
        const osc = Math.sin(afterDist * 20) * zone.severity * 0.3 * decay;
        potholeEffect += osc;
      }
    }

    // Gravity component (1g baseline, will be removed by high-pass filter)
    const gravity = 1.0;

    // Total acceleration in g
    const totalAccel = gravity + baseNoise + potholeEffect;

    time.push(t);
    accel.push(totalAccel);
    distance.push(dist);
  }

  return { time, accel, distance, sampleRate, speed, duration };
}

// ---------------------------------------------------------------------------
// Signal Processing
// ---------------------------------------------------------------------------

/**
 * High-pass filter to remove gravity (DC component) from accelerometer data.
 * Uses a simple first-order high-pass: y[i] = alpha * (y[i-1] + x[i] - x[i-1])
 *
 * @param {number[]} accel - raw acceleration in g
 * @param {number} sampleRate - sample rate (Hz)
 * @param {number} cutoffFreq - high-pass cutoff frequency (Hz), default 0.5
 * @returns {number[]} filtered acceleration
 */
export function highPassFilter(accel, sampleRate, cutoffFreq = 0.5) {
  if (accel.length === 0) return [];

  const dt = 1 / sampleRate;
  const RC = 1 / (2 * Math.PI * cutoffFreq);
  const alpha = RC / (RC + dt);

  const filtered = new Array(accel.length);
  filtered[0] = 0;

  for (let i = 1; i < accel.length; i++) {
    filtered[i] = alpha * (filtered[i - 1] + accel[i] - accel[i - 1]);
  }

  return filtered;
}

/**
 * Compute RMS (root mean square) of a signal.
 */
export function rms(signal) {
  if (signal.length === 0) return 0;
  let sum = 0;
  for (const v of signal) sum += v * v;
  return Math.sqrt(sum / signal.length);
}

/**
 * Compute RMS roughness index over a windowed signal.
 * Returns array of { distance, rms } at each window center.
 */
export function windowedRMS(accel, distance, windowSize = 50) {
  const result = [];
  const halfWin = Math.floor(windowSize / 2);
  const actualWindowSize = 2 * halfWin + 1;

  for (let i = halfWin; i < accel.length - halfWin; i += Math.max(1, Math.floor(windowSize / 4))) {
    let sum = 0;
    for (let j = i - halfWin; j <= i + halfWin; j++) {
      sum += accel[j] * accel[j];
    }
    result.push({
      distance: distance[i],
      rms: Math.sqrt(sum / actualWindowSize),
      index: i,
    });
  }

  return result;
}

// ---------------------------------------------------------------------------
// Pothole Detection
// ---------------------------------------------------------------------------

/**
 * Detect pothole events from filtered accelerometer data.
 * Uses peak-threshold detection with event clustering.
 *
 * @param {number[]} filteredAccel - high-pass filtered acceleration (g)
 * @param {number[]} distance - distance array (m)
 * @param {Object} options
 * @param {number} options.threshold - detection threshold in g (default 0.3)
 * @param {number} options.minClusterDist - minimum distance between events (m)
 * @param {number} options.sampleRate - sample rate (Hz)
 * @returns {Array<{distance:number, peakG:number, severity:string, width:number, startIdx:number, endIdx:number}>}
 */
export function detectPotholes(filteredAccel, distance, options = {}) {
  const {
    threshold = 0.3,
    minClusterDist = 2.0,
    sampleRate = 100,
  } = options;

  const events = [];
  const n = filteredAccel.length;

  // Find all points exceeding threshold (absolute value for both positive and negative peaks)
  const aboveThreshold = [];
  for (let i = 0; i < n; i++) {
    if (Math.abs(filteredAccel[i]) >= threshold) {
      aboveThreshold.push(i);
    }
  }

  if (aboveThreshold.length === 0) return events;

  // Cluster consecutive points into events
  let clusterStart = aboveThreshold[0];
  let clusterEnd = aboveThreshold[0];

  for (let k = 1; k < aboveThreshold.length; k++) {
    const idx = aboveThreshold[k];
    const prevIdx = aboveThreshold[k - 1];

    // Check if this point is part of the current cluster
    // (either consecutive or within minClusterDist)
    const distGap = distance[idx] - distance[prevIdx];

    if (idx === prevIdx + 1 || distGap < minClusterDist) {
      clusterEnd = idx;
    } else {
      // Finalize current cluster
      events.push(finalizeCluster(filteredAccel, distance, clusterStart, clusterEnd));
      clusterStart = idx;
      clusterEnd = idx;
    }
  }

  // Finalize last cluster
  events.push(finalizeCluster(filteredAccel, distance, clusterStart, clusterEnd));

  // Merge events that are too close together
  const merged = mergeCloseEvents(events, minClusterDist, distance);

  return merged;
}

function finalizeCluster(accel, distance, startIdx, endIdx) {
  let peakG = 0;
  let peakIdx = startIdx;

  for (let i = startIdx; i <= endIdx; i++) {
    if (Math.abs(accel[i]) > Math.abs(peakG)) {
      peakG = accel[i];
      peakIdx = i;
    }
  }

  const width = distance[endIdx] - distance[startIdx];
  const severity = classifySeverity(Math.abs(peakG));

  return {
    distance: distance[peakIdx],
    peakG,
    peakIdx,
    severity,
    width,
    startIdx,
    endIdx,
    startDistance: distance[startIdx],
    endDistance: distance[endIdx],
  };
}

function mergeCloseEvents(events, minDist, distance) {
  if (events.length <= 1) return events;

  const merged = [events[0]];

  for (let i = 1; i < events.length; i++) {
    const last = merged[merged.length - 1];
    const curr = events[i];

    if (curr.startDistance - last.endDistance < minDist) {
      // Merge: keep the one with higher peak
      if (Math.abs(curr.peakG) > Math.abs(last.peakG)) {
        merged[merged.length - 1] = {
          ...curr,
          startIdx: last.startIdx,
          startDistance: last.startDistance,
          width: curr.endDistance - last.startDistance,
        };
      } else {
        merged[merged.length - 1] = {
          ...last,
          endIdx: curr.endIdx,
          endDistance: curr.endDistance,
          width: curr.endDistance - last.startDistance,
        };
      }
    } else {
      merged.push(curr);
    }
  }

  return merged;
}

/**
 * Classify pothole severity based on peak acceleration.
 */
export function classifySeverity(peakG) {
  const absG = Math.abs(peakG);
  if (absG >= 1.0) return 'Severe';
  if (absG >= 0.5) return 'Moderate';
  return 'Low';
}

// ---------------------------------------------------------------------------
// IRI (International Roughness Index) Estimation
// ---------------------------------------------------------------------------

/**
 * Estimate IRI (m/km) from accelerometer data.
 * Uses the relationship between RMS acceleration and IRI.
 * IRI ≈ k * RMS_accel * speed_factor
 *
 * Reference: IRI is typically 1-10 m/km for paved roads.
 * This is a simplified empirical estimator; real IRI requires quarter-car
 * simulation (see computeIRIFromProfile). The constant k = 80 is calibrated
 * so the synthetic preset scenarios land in realistic IRI bands:
 * well-maintained interstate ~1-2 m/km (Good), deteriorated urban
 * arterial ~5-8 m/km (Poor). The speed factor accounts for the fact
 * that faster speeds excite more roughness in the RMS measurement.
 *
 * @param {number[]} filteredAccel - high-pass filtered acceleration (g)
 * @param {number} speed - vehicle speed (m/s)
 * @param {number} sampleRate - sample rate (Hz)
 * @returns {number} estimated IRI in m/km
 */
export function estimateIRI(filteredAccel, speed, sampleRate = 100) {
  const rmsAccel = rms(filteredAccel);

  // Empirical calibration (see note above):
  // IRI (m/km) ≈ 80 * RMS(g) * (speed / 15)^0.5
  const speedFactor = Math.sqrt(speed / 15);
  const iri = 80.0 * rmsAccel * speedFactor;

  // Clamp to reasonable range
  return Math.max(0.5, Math.min(20, iri));
}

/**
 * Compute IRI from road profile using the quarter-car model approach.
 * This is a more sophisticated estimator that simulates a quarter-car
 * traveling over the profile and measures accumulated suspension motion.
 *
 * @param {number[]} profile - road elevation profile (m)
 * @param {number} sampleInterval - distance between samples (m)
 * @param {number} speed - vehicle speed (m/s)
 * @returns {number} IRI in m/km
 */
export function computeIRIFromProfile(profile, sampleInterval, speed) {
  if (!profile || profile.length < 2 || sampleInterval <= 0 || speed <= 0) {
    return 0;
  }

  // Quarter-car model parameters (typical passenger car)
  const k_s = 30000; // suspension spring rate (N/m)
  const c_s = 2000;  // suspension damping (N*s/m)
  const m_s = 300;   // sprung mass (kg)
  const m_u = 50;    // unsprung mass (kg)
  const k_t = 200000; // tire spring rate (N/m)

  const dt = sampleInterval / speed;
  const n = profile.length;

  // State: [z_s, z_u, z_s_dot, z_u_dot]
  let z_s = 0, z_u = 0, z_s_dot = 0, z_u_dot = 0;

  let accumulatedMotion = 0;

  for (let i = 1; i < n; i++) {
    const z_r = profile[i]; // road input

    // Forces
    const F_s = k_s * (z_u - z_s) + c_s * (z_u_dot - z_s_dot);
    const F_t = k_t * (z_r - z_u);

    // Accelerations
    const a_s = F_s / m_s;
    const a_u = (F_t - F_s) / m_u;

    // Integrate (semi-implicit Euler)
    z_s_dot += a_s * dt;
    z_u_dot += a_u * dt;
    z_s += z_s_dot * dt;
    z_u += z_u_dot * dt;

    // Accumulate rectified suspension travel (ASTM E1926): integral(|z_s_dot - z_u_dot| dt)
    accumulatedMotion += Math.abs(z_s_dot - z_u_dot) * dt;
  }

  // IRI = accumulated suspension motion per unit distance (m/km)
  const totalDist = (n - 1) * sampleInterval;
  const iri = (accumulatedMotion / totalDist) * 1000;

  return iri;
}

// ---------------------------------------------------------------------------
// CSV Import/Export
// ---------------------------------------------------------------------------

/**
 * Parse CSV accelerometer data.
 * Expected format: time,accel[,distance]
 * Lines starting with # are comments.
 *
 * @param {string} csvText - CSV content
 * @returns {{ time:number[], accel:number[], distance:number[]|null }}
 */
export function parseAccelCSV(csvText) {
  const lines = csvText.split(/\r?\n/);
  const time = [];
  const accel = [];
  const distance = [];
  let hasDistance = false;

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;

    const parts = trimmed.split(',').map((s) => s.trim());
    if (parts.length < 2) continue;

    const t = parseFloat(parts[0]);
    const a = parseFloat(parts[1]);

    if (isNaN(t) || isNaN(a)) continue;

    time.push(t);
    accel.push(a);

    if (parts.length >= 3) {
      const d = parseFloat(parts[2]);
      if (!isNaN(d)) {
        distance.push(d);
        hasDistance = true;
      }
    }
  }

  return {
    time,
    accel,
    distance: hasDistance ? distance : null,
  };
}

/**
 * Export accelerometer trace to CSV format.
 */
export function exportAccelCSV(time, accel, distance = null) {
  const lines = ['time,accel' + (distance ? ',distance' : '')];
  for (let i = 0; i < time.length; i++) {
    let line = `${time[i].toFixed(6)},${accel[i].toFixed(6)}`;
    if (distance) line += `,${distance[i].toFixed(6)}`;
    lines.push(line);
  }
  return lines.join('\n');
}

// ---------------------------------------------------------------------------
// Full Analysis Pipeline
// ---------------------------------------------------------------------------

/**
 * Run the complete pavement analysis pipeline.
 *
 * @param {Object} options
 * @param {number[]} options.accel - raw acceleration data (g)
 * @param {number[]} options.distance - distance data (m), optional
 * @param {number} options.sampleRate - sample rate (Hz)
 * @param {number} options.speed - vehicle speed (m/s)
 * @param {number} options.threshold - pothole detection threshold (g)
 * @returns {Object} full analysis results
 */
export function analyzePavement(options) {
  const {
    accel,
    distance = null,
    sampleRate = 100,
    speed = 15,
    threshold = 0.3,
  } = options;

  // Generate distance array if not provided
  const dist = distance || accel.map((_, i) => (i / sampleRate) * speed);

  // Step 1: High-pass filter to remove gravity
  const filtered = highPassFilter(accel, sampleRate, 0.5);

  // Step 2: Compute RMS roughness
  const rmsValue = rms(filtered);
  const rmsWindows = windowedRMS(filtered, dist, 50);

  // Step 3: Detect potholes
  const potholes = detectPotholes(filtered, dist, { threshold, sampleRate });

  // Step 4: Estimate IRI
  const iri = estimateIRI(filtered, speed, sampleRate);

  // Step 5: Classify overall road condition
  let condition = 'Good';
  if (iri > 4.0) condition = 'Poor';
  else if (iri > 2.5) condition = 'Fair';

  // Count potholes by severity
  const severityCounts = { Low: 0, Moderate: 0, Severe: 0 };
  for (const p of potholes) {
    severityCounts[p.severity]++;
  }

  return {
    filtered,
    distance: dist,
    rms: rmsValue,
    rmsWindows,
    potholes,
    potholeCount: potholes.length,
    severityCounts,
    iri,
    condition,
    sampleRate,
    speed,
  };
}
