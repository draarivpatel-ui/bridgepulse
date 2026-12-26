/**
 * BridgePulse Application
 * Main UI controller - wires engine modules to the DOM.
 * Zero external dependencies. All rendering via SVG.
 */

import {
  solveBeam,
  midspanMomentSimple,
  midspanDeflectionSimple,
} from './engine/beam.js';
import {
  AASHTO_CATEGORIES,
  cyclesToFailure,
  minerDamage,
  remainingLife,
  syntheticTrafficSpectrum,
  generateSNcurve,
  growthSensitivity,
} from './engine/fatigue.js';
import {
  generateSyntheticTrace,
  analyzePavement,
  parseAccelCSV,
  exportAccelCSV,
  highPassFilter,
} from './engine/pavement.js';
import {
  optimizePortfolio,
  generateSyntheticPortfolio,
  paretoFrontier,
  benefitCostRatio,
  portfolioRisk,
  riskReduction,
} from './engine/optimizer.js';
import { PRESETS, PRESET_LIST } from './engine/presets.js';
import { computeVerdict } from './takeaway.js';
import {
  beamToCSV,
  fatigueToCSV,
  pavementToCSV,
  optimizerToCSV,
  toJSON,
  generateInspectionReport,
  downloadFile,
} from './engine/export.js';

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------

const state = {
  theme: 'dark',
  activeTab: 'beam',
  activePreset: 'interstate-steel-girder',
  pointLoads: [
    { P: 120, a: 12 },
    { P: 120, a: 16 },
    { P: 120, a: 24 },
    { P: 120, a: 28 },
  ],
  beamResult: null,
  fatigueResult: null,
  fatigueSpectrum: null,
  pavementResult: null,
  pavementTrace: null,
  optimizerResult: null,
  optimizerAssets: null,
  demoStep: 0,
};

// ---------------------------------------------------------------------------
// DOM Helpers
// ---------------------------------------------------------------------------

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => document.querySelectorAll(sel);

function el(tag, attrs = {}, children = []) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(attrs)) {
    node.setAttribute(k, v);
  }
  for (const child of children) {
    node.appendChild(child);
  }
  return node;
}

function h(tag, attrs = {}, textContent = '') {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'className') node.className = v;
    else if (k === 'innerHTML') node.innerHTML = v;
    else node.setAttribute(k, v);
  }
  if (textContent) node.textContent = textContent;
  return node;
}

// ---------------------------------------------------------------------------
// Theme
// ---------------------------------------------------------------------------

function initTheme() {
  const saved = localStorage.getItem('bridgepulse-theme');
  if (saved) {
    state.theme = saved;
  } else if (window.matchMedia('(prefers-color-scheme: light)').matches) {
    state.theme = 'light';
  }
  applyTheme();

  $('#theme-toggle').addEventListener('click', () => {
    state.theme = state.theme === 'dark' ? 'light' : 'dark';
    applyTheme();
    localStorage.setItem('bridgepulse-theme', state.theme);
    // Re-render charts with new theme colors
    renderAllCharts();
  });
}

function applyTheme() {
  document.documentElement.setAttribute('data-theme', state.theme);
}

function cssVar(name) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

// ---------------------------------------------------------------------------
// Tab Navigation
// ---------------------------------------------------------------------------

function initTabs() {
  $$('.tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const tab = btn.dataset.tab;
      switchTab(tab);
    });
  });
}

function switchTab(tab) {
  state.activeTab = tab;
  $$('.tab-btn').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
  $$('.tab-panel').forEach((p) => p.classList.toggle('active', p.id === `panel-${tab}`));
  renderVerdictBanner();
}

// ---------------------------------------------------------------------------
// Live Verdict Banner
// ---------------------------------------------------------------------------

function renderVerdictBanner() {
  const banner = $('#verdict-banner');
  if (!banner) return;
  const verdict = computeVerdict(state.activeTab, {
    beamResult: state.beamResult,
    fatigueResult: state.fatigueResult,
    pavementResult: state.pavementResult,
    optimizerResult: state.optimizerResult,
  });

  banner.classList.remove('verdict-pass', 'verdict-caution', 'verdict-fail');
  banner.classList.add(`verdict-${verdict.status}`);

  const badge = $('#verdict-badge');
  badge.textContent = verdict.status === 'pass' ? 'PASS' : verdict.status === 'caution' ? 'CAUTION' : 'FAIL';

  $('#verdict-headline').textContent = verdict.headline;
  $('#verdict-detail').textContent = verdict.detail;
}

// ---------------------------------------------------------------------------
// Presets
// ---------------------------------------------------------------------------

function initPresets() {
  const bar = $('#preset-bar');
  for (const preset of PRESET_LIST) {
    const btn = h('button', {
      className: `preset-btn${preset.id === state.activePreset ? ' active' : ''}`,
      'data-preset': preset.id,
      title: preset.description,
    }, preset.name);
    btn.addEventListener('click', () => loadPreset(preset.id));
    bar.appendChild(btn);
  }
}

function findPreset(id) {
  return PRESETS[id] || PRESET_LIST.find((p) => p.id === id);
}

function loadPreset(id) {
  const preset = findPreset(id);
  if (!preset) return;

  state.activePreset = id;
  $$('.preset-btn').forEach((b) => b.classList.toggle('active', b.dataset.preset === id));

  // Beam config
  $('#beam-support').value = preset.beam.supportType;
  $('#beam-L').value = preset.beam.L;
  $('#beam-w').value = preset.beam.w;
  $('#beam-E').value = preset.beam.E;
  $('#beam-I').value = preset.beam.I;
  $('#beam-c').value = preset.beam.c;
  $('#beam-mbar').value = preset.beam.mBar;
  state.pointLoads = preset.beam.pointLoads.map((pl) => ({ ...pl }));
  renderPointLoads();

  // Fatigue config
  $('#fatigue-category').value = preset.fatigue.category;
  $('#fatigue-adtt').value = preset.fatigue.adtt;
  $('#fatigue-damage').value = preset.fatigue.currentDamage;
  $('#fatigue-growth').value = preset.fatigue.annualGrowthRate * 100;
  $('#fatigue-stress').value = 0;

  // Pavement config
  $('#pave-duration').value = preset.pavement.duration;
  $('#pave-speed').value = preset.pavement.speed;
  $('#pave-roughness').value = preset.pavement.roughness;
  $('#pave-threshold').value = preset.pavement.threshold ?? 0.3;
  $('#pave-seed').value = preset.pavement.seed;

  // Optimizer config
  $('#opt-budget').value = preset.portfolio.budget;
  $('#opt-seed').value = preset.portfolio.seed;
  $('#opt-count').value = preset.portfolio.assetCount;
  $('#opt-weight-risk').value = '1.0';
  $('#opt-weight-risk-val').textContent = '1.0';
  $('#opt-weight-safety').value = '1.0';
  $('#opt-weight-safety-val').textContent = '1.0';
  $('#opt-weight-delay').value = '0.5';
  $('#opt-weight-delay-val').textContent = '0.5';

  // Auto-solve all
  solveBeamTab();
  solveFatigueTab();
  solvePavementTab();
  solveOptimizerTab();
}

// ---------------------------------------------------------------------------
// Beam Tab
// ---------------------------------------------------------------------------

function renderPointLoads() {
  const list = $('#point-loads-list');
  list.innerHTML = '';
  state.pointLoads.forEach((pl, idx) => {
    const item = h('div', { className: 'point-load-item' });
    const pInput = h('input', { type: 'number', value: pl.P, step: '10', min: '0', title: 'P (kN)' });
    const aInput = h('input', { type: 'number', value: pl.a, step: '1', min: '0', title: 'a (m)' });
    const removeBtn = h('button', { className: 'point-load-remove', title: 'Remove' }, 'x');

    pInput.addEventListener('change', () => { state.pointLoads[idx].P = parseFloat(pInput.value) || 0; });
    aInput.addEventListener('change', () => { state.pointLoads[idx].a = parseFloat(aInput.value) || 0; });
    removeBtn.addEventListener('click', () => {
      state.pointLoads.splice(idx, 1);
      renderPointLoads();
    });

    item.appendChild(pInput);
    item.appendChild(aInput);
    item.appendChild(removeBtn);
    list.appendChild(item);
  });
}

function initBeamTab() {
  renderPointLoads();

  $('#add-point-load').addEventListener('click', () => {
    const L = parseFloat($('#beam-L').value) || 20;
    const defaultA = Math.min(L, Math.max(0, Math.round(L / 2)));
    state.pointLoads.push({ P: 100, a: defaultA });
    renderPointLoads();
  });

  $('#beam-solve').addEventListener('click', solveBeamTab);
  $('#beam-export-csv').addEventListener('click', () => {
    if (!state.beamResult) return;
    downloadFile(beamToCSV(state.beamResult), 'bridgepulse-beam.csv', 'text/csv');
  });
  $('#beam-export-json').addEventListener('click', () => {
    if (!state.beamResult) return;
    downloadFile(toJSON(state.beamResult), 'bridgepulse-beam.json', 'application/json');
  });
  $('#beam-to-fatigue').addEventListener('click', () => {
    // Connect the tabs: send the beam live-load cyclic stress range (converted
    // from kN/m^2 to MPa) to the Fatigue tab, since dead load does not cycle.
    if (state.beamResult) {
      $('#fatigue-stress').value = (state.beamResult.liveLoadMaxStress / 1000).toFixed(1);
    }
    switchTab('fatigue');
    solveFatigueTab();
  });
}

function solveBeamTab() {
  const config = {
    supportType: $('#beam-support').value,
    L: parseFloat($('#beam-L').value),
    w: parseFloat($('#beam-w').value),
    pointLoads: state.pointLoads.filter((pl) => pl.P > 0),
    E: parseFloat($('#beam-E').value),
    I: parseFloat($('#beam-I').value),
    c: parseFloat($('#beam-c').value),
    mBar: parseFloat($('#beam-mbar').value) || 0,
    samples: 200,
  };

  try {
    state.beamResult = solveBeam(config);
    renderBeamResults();
    renderBeamCharts();
    renderVerdictBanner();
  } catch (err) {
    showError('beam-results', err.message);
  }
}

function renderBeamResults() {
  const r = state.beamResult;
  const container = $('#beam-results');
  container.innerHTML = '';

  const limitLabel = r.deflectionLimitLabel || (r.supportType === 'cantilever' ? 'L/300' : 'L/800');
  const secondReaction = r.supportType === 'cantilever'
    ? { label: 'Fixed-End Moment M_A', value: r.reactions.M_A.toFixed(2), unit: 'kN-m' }
    : { label: 'Reaction R_B', value: r.reactions.R_B.toFixed(2), unit: 'kN' };

  const items = [
    { label: 'Max Moment', value: r.maxMoment.toFixed(2), unit: 'kN-m' },
    { label: 'Max Shear', value: r.maxShear.toFixed(2), unit: 'kN' },
    { label: 'Max Stress (Total)', value: (r.maxStress / 1000).toFixed(2), unit: 'MPa' },
    { label: 'Live Stress Range', value: ((r.liveLoadMaxStress ?? 0) / 1000).toFixed(2), unit: 'MPa' },
    { label: 'Max Deflection (Total)', value: (r.maxDeflection * 1000).toFixed(2), unit: 'mm' },
    { label: 'Max Deflection (Live Load)', value: ((r.liveLoadMaxDeflection ?? 0) * 1000).toFixed(2), unit: 'mm' },
    {
      label: `AASHTO ${limitLabel} (Live Load) Limit`,
      value: (r.deflectionLimit * 1000).toFixed(2),
      unit: 'mm',
      cls: r.deflectionPass ? 'result-pass' : 'result-fail',
    },
    {
      label: `AASHTO ${limitLabel} (Live Load)`,
      value: r.deflectionPass ? 'PASS' : 'FAIL',
      unit: `${(r.deflectionRatio * 100).toFixed(0)}% of limit`,
      cls: r.deflectionPass ? 'result-pass' : 'result-fail',
    },
    { label: 'Reaction R_A', value: r.reactions.R_A.toFixed(2), unit: 'kN' },
    secondReaction,
  ];

  if (r.f1) {
    items.push({ label: 'Natural Freq f1', value: r.f1.toFixed(3), unit: 'Hz' });
  }

  for (const item of items) {
    const div = h('div', { className: 'result-item' });
    div.appendChild(h('div', { className: 'result-label' }, item.label));
    const valDiv = h('div', { className: `result-value ${item.cls || ''}` });
    valDiv.textContent = item.value;
    if (item.unit) {
      const unitSpan = h('span', { className: 'result-unit' }, ` ${item.unit}`);
      valDiv.appendChild(unitSpan);
    }
    div.appendChild(valDiv);
    container.appendChild(div);
  }
}

function renderBeamCharts() {
  const r = state.beamResult;
  if (!r) return;

  drawBeamSchematic('#chart-schematic', r);

  drawLineChart('#chart-shear', r.xs, r.shear, {
    xLabel: 'x (m)', yLabel: 'V (kN)', color: cssVar('--accent'),
    zeroLine: true,
  });
  drawLineChart('#chart-moment', r.xs, r.moment, {
    xLabel: 'x (m)', yLabel: 'M (kN-m)', color: cssVar('--accent'),
    zeroLine: true,
  });
  drawLineChart('#chart-deflection', r.xs, r.deflection.map((d) => d * 1000), {
    xLabel: 'x (m)', yLabel: 'delta (mm)', color: cssVar('--warning'),
    zeroLine: true,
  });
  drawLineChart('#chart-stress', r.xs, r.stress.map((s) => s / 1000), {
    xLabel: 'x (m)', yLabel: 'sigma (MPa)', color: cssVar('--success'),
    zeroLine: true,
  });
}

// ---------------------------------------------------------------------------
// Fatigue Tab
// ---------------------------------------------------------------------------

function initFatigueTab() {
  $('#fatigue-solve').addEventListener('click', solveFatigueTab);
  $('#fatigue-export-csv').addEventListener('click', () => {
    if (!state.fatigueResult || !state.fatigueSpectrum) return;
    const csv = fatigueToCSV(state.fatigueSpectrum, $('#fatigue-category').value, state.fatigueResult.damage);
    downloadFile(csv, 'bridgepulse-fatigue.csv', 'text/csv');
  });
  $('#fatigue-export-json').addEventListener('click', () => {
    if (!state.fatigueResult) return;
    downloadFile(toJSON(state.fatigueResult), 'bridgepulse-fatigue.json', 'application/json');
  });
}

function solveFatigueTab() {
  const category = $('#fatigue-category').value;
  const adtt = parseFloat($('#fatigue-adtt').value);
  const currentDamage = parseFloat($('#fatigue-damage').value);
  const growthRate = parseFloat($('#fatigue-growth').value) / 100;
  const stressOverride = parseFloat($('#fatigue-stress').value) || 0;

  try {
    // Generate deterministic spectrum. A positive stress range override
    // (e.g. sent from the Beam tab) replaces the synthetic spectrum with a
    // constant-amplitude spectrum at that stress range.
    const spectrum = stressOverride > 0
      ? [{ n: Math.round(adtt * 365), deltaSigma: stressOverride }]
      : syntheticTrafficSpectrum(adtt, category, 42, 365);
    state.fatigueSpectrum = spectrum;

    // Miner's damage
    const damage = minerDamage(spectrum, category);

    // Remaining life with growth
    const life = remainingLife(spectrum, category, currentDamage, growthRate);

    // Growth sensitivity
    const sensitivity = growthSensitivity(spectrum, category, currentDamage, [0, 0.01, 0.02, 0.03, 0.05]);

    // S-N curve data
    const snCurve = generateSNcurve(category, { minStress: 10, maxStress: 300, points: 60 });

    state.fatigueResult = {
      category,
      adtt,
      currentDamage,
      growthRate,
      stressOverride,
      spectrum,
      damage,
      life,
      sensitivity,
      snCurve,
    };

    renderFatigueResults();
    renderFatigueCharts();
    renderVerdictBanner();
  } catch (err) {
    showError('fatigue-results', err.message);
  }
}

function renderFatigueResults() {
  const r = state.fatigueResult;
  const container = $('#fatigue-results');
  container.innerHTML = '';

  const cat = AASHTO_CATEGORIES[r.category];
  const yearsRemaining = r.life.yearsRemaining;

  // Total cumulative damage includes prior damage plus newly accumulated damage.
  // Status reflects current cumulative damage, not whether a 200-year projection eventually reaches 1.0.
  const totalDamage = r.currentDamage + r.damage.D;
  const isFailed = totalDamage >= 1.0;
  const isCritical = totalDamage >= 0.75 || (yearsRemaining !== Infinity && yearsRemaining <= 2);
  const statusText = isFailed ? 'EXHAUSTED' : isCritical ? 'CRITICAL' : totalDamage > 0.5 ? 'ELEVATED' : 'SAFE';
  const statusCls = isFailed ? 'result-fail' : isCritical ? 'result-fail' : totalDamage > 0.5 ? 'result-warn' : 'result-pass';

  const items = [
    { label: 'Detail Category', value: r.category, unit: cat.name },
    { label: 'Fatigue Threshold', value: cat.threshold.toFixed(0), unit: 'MPa' },
    { label: 'Prior Damage D0', value: r.currentDamage.toFixed(4), unit: '', cls: r.currentDamage >= 1 ? 'result-fail' : r.currentDamage > 0.5 ? 'result-warn' : 'result-pass' },
    { label: "Miner's Damage D (annual)", value: r.damage.D.toExponential(3), unit: '', cls: r.damage.D >= 1 ? 'result-fail' : r.damage.D > 0.5 ? 'result-warn' : 'result-pass' },
    { label: 'Total Cumulative Damage', value: totalDamage.toExponential(3), unit: '', cls: totalDamage >= 1 ? 'result-fail' : totalDamage > 0.5 ? 'result-warn' : 'result-pass' },
    { label: 'Annual Damage', value: r.life.annualDamage.toExponential(3), unit: '/year' },
    {
      label: 'Remaining Life',
      value: yearsRemaining === Infinity ? 'Infinite' : yearsRemaining.toFixed(1),
      unit: yearsRemaining === Infinity ? 'below threshold' : 'years',
      cls: yearsRemaining === Infinity ? 'result-pass' : yearsRemaining > 20 ? 'result-pass' : yearsRemaining > 5 ? 'result-warn' : 'result-fail',
    },
    { label: 'Status', value: statusText, unit: '', cls: statusCls },
    { label: 'ADTT', value: r.adtt.toLocaleString(), unit: 'trucks/day' },
    { label: 'Growth Rate', value: (r.growthRate * 100).toFixed(1), unit: '%/year' },
  ];

  if (r.stressOverride > 0) {
    items.splice(2, 0, {
      label: 'Stress Range (override)',
      value: r.stressOverride.toFixed(1),
      unit: 'MPa, constant amplitude',
    });
  }

  for (const item of items) {
    const div = h('div', { className: 'result-item' });
    div.appendChild(h('div', { className: 'result-label' }, item.label));
    const valDiv = h('div', { className: `result-value ${item.cls || ''}` });
    valDiv.textContent = item.value;
    if (item.unit) {
      valDiv.appendChild(h('span', { className: 'result-unit' }, ` ${item.unit}`));
    }
    div.appendChild(valDiv);
    container.appendChild(div);
  }
}

function renderFatigueCharts() {
  const r = state.fatigueResult;
  if (!r) return;

  const cat = AASHTO_CATEGORIES[r.category];

  // Determine active operating stress range for S-N marker:
  // If stress override is active, use it directly; otherwise compute the
  // root-mean-cube (Miner-equivalent) stress range of the damaging bins (or
  // full spectrum when all bins are below CAFL).
  let operatingStress = null;
  let operatingLabel = '';
  if (r.stressOverride > 0) {
    operatingStress = r.stressOverride;
    operatingLabel = `Operating ${operatingStress.toFixed(1)} MPa`;
  } else if (r.damage && r.damage.details && r.damage.details.length > 0) {
    const damagingBins = r.damage.details.filter((d) => d.damage > 0 && d.n > 0);
    const activeBins = damagingBins.length > 0 ? damagingBins : r.damage.details.filter((d) => d.n > 0);
    const totalN = activeBins.reduce((s, d) => s + d.n, 0);
    if (totalN > 0) {
      const sumCube = activeBins.reduce((s, d) => s + d.n * Math.pow(d.deltaSigma, 3), 0);
      operatingStress = Math.cbrt(sumCube / totalN);
      operatingLabel = damagingBins.length > 0
        ? `Eff. Damaging ${operatingStress.toFixed(1)} MPa`
        : `Eff. Stress ${operatingStress.toFixed(1)} MPa`;
    }
  }
  const operatingN = operatingStress ? cyclesToFailure(operatingStress, r.category) : Infinity;

  // S-N Curve (log-log)
  drawLogLogChart('#chart-sn', r.snCurve, {
    xLabel: 'Stress Range (MPa)', yLabel: 'Cycles to Failure N',
    threshold: cat.threshold,
    A: cat.A,
    m: cat.m,
    operatingStress,
    operatingN,
    operatingLabel,
  });

  // Damage accumulation over years
  const breakdown = r.life.yearlyBreakdown;
  if (breakdown.length > 0) {
    const years = breakdown.map((b) => b.year);
    const damages = breakdown.map((b) => b.cumulativeDamage);
    drawLineChart('#chart-damage', years, damages, {
      xLabel: 'Year', yLabel: 'Cumulative Damage D',
      color: cssVar('--danger'), thresholdY: 1.0, thresholdLabel: 'Failure (D=1)',
    });
  } else {
    clearChart('#chart-damage');
    drawChartMessage('#chart-damage', 'Infinite life - all stresses below threshold');
  }

  // Growth sensitivity bar chart
  drawBarChart('#chart-sensitivity', r.sensitivity.map((s) => ({
    label: `${s.growthPercent}%`,
    value: s.yearsRemaining === Infinity ? 200 : Math.min(200, s.yearsRemaining),
    displayValue: s.yearsRemaining === Infinity ? 'Inf' : s.yearsRemaining.toFixed(1),
  })), {
    xLabel: 'Annual Growth Rate', yLabel: 'Remaining Life (years)',
  });
}

// ---------------------------------------------------------------------------
// Pavement Tab
// ---------------------------------------------------------------------------

function initPavementTab() {
  $('#pave-synthetic').addEventListener('click', solvePavementTab);
  $('#pave-import').addEventListener('click', importPavementCSV);
  $('#pave-load-sample').addEventListener('click', loadSamplePavementCSV);
  $('#pave-export-csv').addEventListener('click', () => {
    if (!state.pavementResult) return;
    downloadFile(pavementToCSV(state.pavementResult), 'bridgepulse-pavement.csv', 'text/csv');
  });
  $('#pave-export-json').addEventListener('click', () => {
    if (!state.pavementResult) return;
    downloadFile(toJSON(state.pavementResult), 'bridgepulse-pavement.json', 'application/json');
  });
}

function loadSamplePavementCSV() {
  const sampleTrace = generateSyntheticTrace({
    duration: 15,
    sampleRate: 50,
    speed: 12,
    seed: 4242,
    roughness: 0.25,
    potholes: [
      { position: 45, severity: 1.2, width: 1.2 },
      { position: 120, severity: 0.85, width: 1.0 },
    ],
  });
  const csv = exportAccelCSV(sampleTrace.time, sampleTrace.accel, sampleTrace.distance);
  $('#pave-csv').value = csv;
  $('#pave-speed').value = 12;
  $('#pave-threshold').value = 0.3;
  importPavementCSV();
}

function solvePavementTab() {
  const preset = findPreset(state.activePreset);
  const duration = parseFloat($('#pave-duration').value);
  const speed = parseFloat($('#pave-speed').value);
  const roughness = parseFloat($('#pave-roughness').value);
  const seed = parseInt($('#pave-seed').value, 10);
  const threshold = parseFloat($('#pave-threshold').value);

  try {
    // Generate synthetic trace using preset potholes if available
    const potholes = preset?.pavement?.potholes || [];
    const trace = generateSyntheticTrace({
      duration,
      sampleRate: 100,
      speed,
      seed,
      roughness,
      potholes,
    });
    state.pavementTrace = trace;

    // Analyze
    const result = analyzePavement({
      accel: trace.accel,
      distance: trace.distance,
      sampleRate: 100,
      speed,
      threshold,
    });
    state.pavementResult = result;

    renderPavementResults();
    renderPavementCharts();
    renderVerdictBanner();
  } catch (err) {
    showError('pavement-results', err.message);
  }
}

function importPavementCSV() {
  const csvText = $('#pave-csv').value.trim();
  if (!csvText) {
    showError('pavement-results', 'No CSV data provided');
    return;
  }

  try {
    const parsed = parseAccelCSV(csvText);
    if (parsed.accel.length < 10) {
      showError('pavement-results', 'CSV must contain at least 10 data rows');
      return;
    }

    const speed = parseFloat($('#pave-speed').value);
    const threshold = parseFloat($('#pave-threshold').value);
    const sampleRate = parsed.time.length > 1
      ? 1 / (parsed.time[1] - parsed.time[0])
      : 100;

    const result = analyzePavement({
      accel: parsed.accel,
      distance: parsed.distance,
      sampleRate,
      speed,
      threshold,
    });
    state.pavementResult = result;
    state.pavementTrace = {
      time: parsed.time,
      accel: parsed.accel,
      distance: result.distance,
      sampleRate,
      speed,
    };

    renderPavementResults();
    renderPavementCharts();
    renderVerdictBanner();
  } catch (err) {
    showError('pavement-results', err.message);
  }
}

function renderPavementResults() {
  const r = state.pavementResult;
  const container = $('#pavement-results');
  container.innerHTML = '';

  const items = [
    { label: 'IRI', value: r.iri.toFixed(2), unit: 'm/km', cls: r.iri > 4 ? 'result-fail' : r.iri > 2.5 ? 'result-warn' : 'result-pass' },
    { label: 'Condition', value: r.condition, unit: '', cls: r.condition === 'Good' ? 'result-pass' : r.condition === 'Fair' ? 'result-warn' : 'result-fail' },
    { label: 'RMS Accel', value: r.rms.toFixed(4), unit: 'g' },
    { label: 'Potholes', value: r.potholeCount.toString(), unit: 'detected', cls: r.potholeCount > 5 ? 'result-fail' : r.potholeCount > 2 ? 'result-warn' : 'result-pass' },
    { label: 'Severe', value: r.severityCounts.Severe.toString(), unit: '', cls: r.severityCounts.Severe > 0 ? 'result-fail' : '' },
    { label: 'Moderate', value: r.severityCounts.Moderate.toString(), unit: '', cls: r.severityCounts.Moderate > 0 ? 'result-warn' : '' },
    { label: 'Low', value: r.severityCounts.Low.toString(), unit: '' },
    { label: 'Distance', value: r.distance[r.distance.length - 1].toFixed(0), unit: 'm' },
  ];

  for (const item of items) {
    const div = h('div', { className: 'result-item' });
    div.appendChild(h('div', { className: 'result-label' }, item.label));
    const valDiv = h('div', { className: `result-value ${item.cls || ''}` });
    valDiv.textContent = item.value;
    if (item.unit) {
      valDiv.appendChild(h('span', { className: 'result-unit' }, ` ${item.unit}`));
    }
    div.appendChild(valDiv);
    container.appendChild(div);
  }

  // Pothole list
  const list = $('#pothole-list');
  list.innerHTML = '';
  if (r.potholes.length === 0) {
    list.appendChild(h('div', { className: 'pothole-item' }, 'No potholes detected above threshold'));
  } else {
    for (const p of r.potholes) {
      const item = h('div', { className: 'pothole-item' });
      item.appendChild(h('span', {}, `${p.distance.toFixed(1)} m | Peak: ${Math.abs(p.peakG).toFixed(2)}g | Width: ${p.width.toFixed(1)}m`));
      item.appendChild(h('span', { className: `pothole-severity severity-${p.severity.toLowerCase()}` }, p.severity));
      list.appendChild(item);
    }
  }
}

function renderPavementCharts() {
  const r = state.pavementResult;
  const trace = state.pavementTrace;
  if (!r || !trace) return;

  // Accelerometer trace with pothole markers
  drawAccelChart('#chart-accel', trace.distance, trace.accel, r.potholes);

  // Windowed RMS
  if (r.rmsWindows.length > 0) {
    drawLineChart('#chart-rms', r.rmsWindows.map((w) => w.distance), r.rmsWindows.map((w) => w.rms), {
      xLabel: 'Distance (m)', yLabel: 'RMS (g)', color: cssVar('--warning'),
    });
  }

  // Severity distribution
  drawBarChart('#chart-severity', [
    { label: 'Low', value: r.severityCounts.Low, color: cssVar('--success') },
    { label: 'Moderate', value: r.severityCounts.Moderate, color: cssVar('--warning') },
    { label: 'Severe', value: r.severityCounts.Severe, color: cssVar('--danger') },
  ], {
    xLabel: 'Severity', yLabel: 'Count',
  });
}

// ---------------------------------------------------------------------------
// Optimizer Tab
// ---------------------------------------------------------------------------

function initOptimizerTab() {
  $('#opt-solve').addEventListener('click', solveOptimizerTab);
  for (const [sliderId, valId] of [
    ['#opt-weight-risk', '#opt-weight-risk-val'],
    ['#opt-weight-safety', '#opt-weight-safety-val'],
    ['#opt-weight-delay', '#opt-weight-delay-val'],
  ]) {
    $(sliderId).addEventListener('input', () => {
      $(valId).textContent = parseFloat($(sliderId).value).toFixed(1);
      solveOptimizerTab();
    });
  }
  $('#opt-export-csv').addEventListener('click', () => {
    if (!state.optimizerResult) return;
    downloadFile(optimizerToCSV(state.optimizerResult), 'bridgepulse-optimizer.csv', 'text/csv');
  });
  $('#opt-export-json').addEventListener('click', () => {
    if (!state.optimizerResult) return;
    downloadFile(toJSON(state.optimizerResult), 'bridgepulse-optimizer.json', 'application/json');
  });
  $('#report-print').addEventListener('click', printReport);
}

function getOptimizerWeights() {
  return {
    risk: parseFloat($('#opt-weight-risk').value),
    safety: parseFloat($('#opt-weight-safety').value),
    delay: parseFloat($('#opt-weight-delay').value),
  };
}

function solveOptimizerTab() {
  const budget = parseFloat($('#opt-budget').value);
  const method = $('#opt-method').value;
  const seed = parseInt($('#opt-seed').value, 10);
  const count = parseInt($('#opt-count').value, 10);
  const weights = getOptimizerWeights();

  try {
    const assets = generateSyntheticPortfolio(seed, count);
    state.optimizerAssets = assets;

    const result = optimizePortfolio(assets, budget, { weights, method });
    const altMethod = method === 'bcr' ? 'knapsack' : 'bcr';
    const altResult = optimizePortfolio(assets, budget, { weights, method: altMethod });

    const bcrBenefit = method === 'bcr' ? result.totalBenefit : altResult.totalBenefit;
    const knapsackBenefit = method === 'knapsack' ? result.totalBenefit : altResult.totalBenefit;
    const deltaBenefit = knapsackBenefit - bcrBenefit;
    const deltaPercent = bcrBenefit > 0 ? (deltaBenefit / bcrBenefit) * 100 : 0;

    state.optimizerResult = result;

    // Compute Pareto frontier using the same method and weights
    const pareto = paretoFrontier(assets, budget * 2, 20, weights, method);

    // Risk reduction
    const selectedIds = result.selected.map((a) => a.id);
    const risk = riskReduction(assets, selectedIds);

    state.optimizerResult.pareto = pareto;
    state.optimizerResult.risk = risk;
    state.optimizerResult.weights = weights;
    state.optimizerResult.comparison = {
      bcrBenefit,
      knapsackBenefit,
      deltaBenefit,
      deltaPercent,
    };

    renderOptimizerResults();
    renderOptimizerCharts();
    renderAssetTable();
    renderVerdictBanner();
  } catch (err) {
    showError('optimizer-results', err.message);
  }
}

function renderOptimizerResults() {
  const r = state.optimizerResult;
  const container = $('#optimizer-results');
  container.innerHTML = '';

  const compEl = $('#optimizer-comparison');
  if (compEl && r.comparison) {
    const { bcrBenefit, knapsackBenefit, deltaBenefit, deltaPercent } = r.comparison;
    compEl.innerHTML = '';
    const hasGain = deltaBenefit > 0.05;
    const badge = h(
      'span',
      { className: `comparison-badge${hasGain ? ' gain' : ''}` },
      hasGain
        ? `Knapsack DP +${deltaBenefit.toFixed(1)} (+${deltaPercent.toFixed(1)}%) vs BCR Greedy`
        : 'Knapsack DP = BCR Greedy (Optimal Match)'
    );
    const metrics = h(
      'span',
      { className: 'comparison-metrics' },
      `Knapsack DP: ${knapsackBenefit.toFixed(1)} | BCR Greedy: ${bcrBenefit.toFixed(1)}`
    );
    compEl.appendChild(badge);
    compEl.appendChild(metrics);
    compEl.classList.remove('hidden');
  }

  const items = [
    { label: 'Budget', value: `$${r.budget.toFixed(1)}`, unit: 'M' },
    { label: 'Allocated', value: `$${r.totalCost.toFixed(2)}`, unit: 'M' },
    { label: 'Utilization', value: (r.utilization * 100).toFixed(1), unit: '%', cls: r.utilization > 0.9 ? 'result-pass' : 'result-warn' },
    { label: 'Assets Selected', value: r.assetCount.toString(), unit: `of ${r.selected.length + r.skipped.length}` },
    { label: 'Total Benefit', value: r.totalBenefit.toFixed(1), unit: '' },
    { label: 'Risk Reduction', value: r.risk.reductionPercent.toFixed(1), unit: '%', cls: 'result-pass' },
    { label: 'Remaining', value: `$${r.remainingBudget.toFixed(2)}`, unit: 'M' },
    { label: 'Method', value: r.method === 'bcr-greedy' ? 'BCR' : 'Knapsack', unit: '' },
  ];

  for (const item of items) {
    const div = h('div', { className: 'result-item' });
    div.appendChild(h('div', { className: 'result-label' }, item.label));
    const valDiv = h('div', { className: `result-value ${item.cls || ''}` });
    valDiv.textContent = item.value;
    if (item.unit) {
      valDiv.appendChild(h('span', { className: 'result-unit' }, ` ${item.unit}`));
    }
    div.appendChild(valDiv);
    container.appendChild(div);
  }
}

function renderOptimizerCharts() {
  const r = state.optimizerResult;
  if (!r) return;

  // Pareto frontier
  if (r.pareto && r.pareto.length > 0) {
    drawLineChart('#chart-pareto', r.pareto.map((p) => p.budget), r.pareto.map((p) => p.benefit), {
      xLabel: 'Budget ($M)', yLabel: 'Total Benefit',
      color: cssVar('--accent'),
      fillArea: true,
    });
  }

  // BCR ranking
  const allAssets = [...r.selected, ...r.skipped].sort((a, b) => b.bcr - a.bcr);
  drawBarChart('#chart-bcr', allAssets.map((a) => ({
    label: a.name.length > 18 ? a.name.substring(0, 17) + '...' : a.name,
    value: a.bcr,
    color: a.selected ? cssVar('--success') : cssVar('--text-muted'),
  })), {
    xLabel: 'Asset', yLabel: 'BCR',
    horizontal: true,
  });
}

function renderAssetTable() {
  const r = state.optimizerResult;
  if (!r) return;

  const tbody = $('#asset-table tbody');
  tbody.innerHTML = '';

  const allAssets = [...r.selected, ...r.skipped].sort((a, b) => b.bcr - a.bcr);

  for (const a of allAssets) {
    const tr = h('tr', { className: a.selected ? 'selected-row' : 'skipped-row' });
    tr.appendChild(h('td', {}, a.name));
    tr.appendChild(h('td', {}, a.type));
    tr.appendChild(h('td', {}, a.condition.toFixed(0)));
    tr.appendChild(h('td', {}, a.riskScore.toFixed(2)));
    tr.appendChild(h('td', {}, `$${a.repairCost.toFixed(2)}M`));
    tr.appendChild(h('td', {}, a.lifeExtension.toFixed(1)));
    tr.appendChild(h('td', {}, a.bcr.toFixed(2)));
    const statusTd = h('td', {});
    statusTd.appendChild(h('span', {
      className: `status-badge ${a.selected ? 'status-selected' : 'status-skipped'}`,
    }, a.selected ? 'SELECTED' : 'SKIPPED'));
    tr.appendChild(statusTd);
    tbody.appendChild(tr);
  }
}

function printReport() {
  const preset = findPreset(state.activePreset);
  const totalDamage = state.fatigueResult
    ? state.fatigueResult.currentDamage + state.fatigueResult.damage.D
    : 0;
  const reportHtml = generateInspectionReport({
    preset,
    beamResult: state.beamResult,
    fatigueResult: state.fatigueResult ? {
      category: state.fatigueResult.category,
      D: totalDamage,
      annualD: state.fatigueResult.damage.D,
      currentDamage: state.fatigueResult.currentDamage,
      failed: totalDamage >= 1.0,
      yearsRemaining: state.fatigueResult.life.yearsRemaining,
    } : null,
    pavementResult: state.pavementResult,
    optimizerResult: state.optimizerResult,
  });

  const printWindow = window.open('', '_blank');
  if (printWindow) {
    printWindow.document.write(reportHtml);
    printWindow.document.close();
    printWindow.focus();
    setTimeout(() => printWindow.print(), 250);
  }
}

// ---------------------------------------------------------------------------
// SVG Chart Rendering
// ---------------------------------------------------------------------------

function clearChart(selector) {
  const svg = $(selector);
  if (svg) svg.innerHTML = '';
}

function drawChartMessage(selector, message) {
  const svg = $(selector);
  if (!svg) return;
  svg.innerHTML = '';
  const vb = svg.viewBox.baseVal;
  const text = el('text', {
    x: vb.width / 2,
    y: vb.height / 2,
    'text-anchor': 'middle',
    class: 'chart-label',
  });
  text.textContent = message;
  svg.appendChild(text);
}

/**
 * Draw live SVG Bridge/Beam Elevation & Deflected Shape Schematic.
 */
function drawBeamSchematic(selector, r) {
  const svg = $(selector);
  if (!svg || !r) return;
  svg.innerHTML = '';

  const vb = svg.viewBox.baseVal;
  const W = vb.width || 900;
  const H = vb.height || 220;
  const x0 = 96;
  const x1 = W - 76;
  const spanW = x1 - x0;
  const beamY = 104;
  const beamH = 10;
  const sx = (x) => x0 + (x / r.L) * spanW;

  const textColor = cssVar('--text-primary');
  const mutedColor = cssVar('--text-secondary');
  const dangerColor = cssVar('--danger');
  const warnColor = cssVar('--warning');
  const liveColor = cssVar('--accent-light');
  const successColor = cssVar('--success');
  const axisColor = cssVar('--chart-axis');

  // Arrowhead markers
  const defs = el('defs');
  const makeMarker = (id, color) => {
    const m = el('marker', {
      id, viewBox: '0 0 10 10', refX: '8', refY: '5',
      markerWidth: '6', markerHeight: '6', orient: 'auto-start-reverse',
    });
    m.appendChild(el('path', { d: 'M 0 1 L 10 5 L 0 9 z', fill: color }));
    return m;
  };
  defs.appendChild(makeMarker('arrow-load', dangerColor));
  defs.appendChild(makeMarker('arrow-udl', mutedColor));
  defs.appendChild(makeMarker('arrow-react', successColor));
  svg.appendChild(defs);

  // Uniform dead load (UDL) arrows
  if (r.w > 0) {
    const udlTopY = 58;
    const udlBotY = beamY - beamH / 2 - 4;
    svg.appendChild(el('line', {
      x1: x0, y1: udlTopY, x2: x1, y2: udlTopY,
      stroke: mutedColor, 'stroke-width': 1.5, opacity: 0.75,
    }));
    const count = 14;
    for (let i = 0; i <= count; i++) {
      const ax = x0 + (i / count) * spanW;
      svg.appendChild(el('line', {
        x1: ax.toFixed(1), y1: udlTopY, x2: ax.toFixed(1), y2: udlBotY,
        stroke: mutedColor, 'stroke-width': 1, opacity: 0.65,
        'marker-end': 'url(#arrow-udl)',
      }));
    }
    const udlLabel = el('text', {
      x: (x0 + x1) / 2, y: udlTopY - 6,
      'text-anchor': 'middle', class: 'chart-label',
    });
    udlLabel.textContent = `UDL w = ${r.w} kN/m`;
    svg.appendChild(udlLabel);
  }

  // Point (axle) load arrows with staggered labels to avoid collision
  const sortedLoads = [...(r.pointLoads || [])].sort((a, b) => a.a - b.a);
  let prevLabelX = -Infinity;
  let staggerRow = 0;
  for (const pl of sortedLoads) {
    const px = sx(pl.a);
    const topY = 30;
    const botY = beamY - beamH / 2 - 4;
    svg.appendChild(el('line', {
      x1: px.toFixed(1), y1: topY, x2: px.toFixed(1), y2: botY,
      stroke: dangerColor, 'stroke-width': 2.2,
      'marker-end': 'url(#arrow-load)',
    }));
    if (px - prevLabelX < 88) {
      staggerRow = (staggerRow + 1) % 2;
    } else {
      staggerRow = 0;
    }
    prevLabelX = px;
    const lblY = staggerRow === 0 ? 18 : 30;
    const clampedX = Math.max(x0 + 20, Math.min(x1 - 20, px));
    const lbl = el('text', {
      x: clampedX.toFixed(1), y: lblY,
      'text-anchor': 'middle', class: 'chart-label',
      fill: dangerColor, 'font-weight': '600',
    });
    lbl.textContent = `${pl.P} kN @ ${pl.a} m`;
    svg.appendChild(lbl);
  }

  // Exaggerated deflected shape overlays (downward-negative -> plotted below beamY)
  const scaleDefl = Math.max(r.maxDeflection || 0, r.liveLoadMaxDeflection || 0);
  const maxVisualDefl = 44;
  if (scaleDefl > 0 && r.xs && r.xs.length > 1) {
    const buildCurve = (arr) => {
      let d = '';
      for (let i = 0; i < r.xs.length; i++) {
        const px = sx(r.xs[i]);
        const py = beamY + (-arr[i] / scaleDefl) * maxVisualDefl;
        d += (i === 0 ? 'M' : 'L') + px.toFixed(1) + ',' + py.toFixed(1) + ' ';
      }
      return d;
    };

    const totalPath = buildCurve(r.deflection);
    const areaPath = totalPath + `L${x1.toFixed(1)},${beamY} L${x0.toFixed(1)},${beamY} Z`;
    svg.appendChild(el('path', { d: areaPath, fill: warnColor, opacity: 0.12 }));
    svg.appendChild(el('path', {
      d: totalPath, fill: 'none', stroke: warnColor, 'stroke-width': 2.4,
      'stroke-dasharray': '6 3',
    }));

    if (r.liveDeflection && r.liveLoadMaxDeflection > 0) {
      const livePath = buildCurve(r.liveDeflection);
      svg.appendChild(el('path', {
        d: livePath, fill: 'none', stroke: liveColor, 'stroke-width': 2.2,
      }));
    }

    // Annotate peak total deflection
    let peakIdx = 0;
    let peakAbs = 0;
    for (let i = 0; i < r.deflection.length; i++) {
      if (Math.abs(r.deflection[i]) > peakAbs) {
        peakAbs = Math.abs(r.deflection[i]);
        peakIdx = i;
      }
    }
    const peakX = sx(r.xs[peakIdx]);
    const peakY = beamY + (-r.deflection[peakIdx] / scaleDefl) * maxVisualDefl;
    svg.appendChild(el('circle', { cx: peakX.toFixed(1), cy: peakY.toFixed(1), r: 3.5, fill: warnColor }));
    const peakLabel = el('text', {
      x: Math.min(x1 - 10, Math.max(x0 + 10, peakX)),
      y: Math.min(H - 28, peakY + 15),
      'text-anchor': peakIdx > r.xs.length * 0.8 ? 'end' : 'middle',
      class: 'chart-label', fill: warnColor, 'font-weight': '600',
    });
    peakLabel.textContent = `Max total: ${(r.maxDeflection * 1000).toFixed(1)} mm | Live: ${((r.liveLoadMaxDeflection ?? 0) * 1000).toFixed(1)} mm`;
    svg.appendChild(peakLabel);
  }

  // Undeformed beam girder
  svg.appendChild(el('rect', {
    x: x0, y: beamY - beamH / 2, width: spanW, height: beamH,
    rx: 2, fill: textColor, opacity: 0.88,
  }));

  // Supports and reaction arrows
  if (r.supportType === 'cantilever') {
    // Fixed wall at x0
    const wallX = x0 - 16;
    const wallTop = beamY - 38;
    const wallH = 76;
    svg.appendChild(el('rect', {
      x: wallX, y: wallTop, width: 16, height: wallH,
      fill: axisColor, opacity: 0.35, stroke: axisColor, 'stroke-width': 1.5,
    }));
    for (let hy = wallTop + 6; hy < wallTop + wallH; hy += 10) {
      svg.appendChild(el('line', {
        x1: wallX, y1: hy, x2: wallX + 16, y2: hy - 8,
        stroke: axisColor, 'stroke-width': 1,
      }));
    }
    // Free end marker
    const freeLbl = el('text', {
      x: x1 + 8, y: beamY + 4, class: 'chart-label',
    });
    freeLbl.textContent = 'Free';
    svg.appendChild(freeLbl);

    // Upward R_A reaction arrow
    svg.appendChild(el('line', {
      x1: x0, y1: beamY + 72, x2: x0, y2: beamY + 42,
      stroke: successColor, 'stroke-width': 2.2,
      'marker-end': 'url(#arrow-react)',
    }));
    const raLbl = el('text', {
      x: x0 + 8, y: beamY + 70, class: 'chart-label', fill: successColor, 'font-weight': '600',
    });
    raLbl.textContent = `R_A = ${r.reactions.R_A.toFixed(1)} kN`;
    svg.appendChild(raLbl);

    // Curved fixed-end moment M_A arc at x0
    svg.appendChild(el('path', {
      d: `M ${x0 - 28} ${beamY - 24} A 26 26 0 0 0 ${x0 - 28} ${beamY + 24}`,
      fill: 'none', stroke: successColor, 'stroke-width': 2,
      'marker-start': 'url(#arrow-react)',
    }));
    const maLbl = el('text', {
      x: x0 - 34, y: beamY + 4, 'text-anchor': 'end',
      class: 'chart-label', fill: successColor, 'font-weight': '600',
    });
    maLbl.textContent = `M_A=${r.reactions.M_A.toFixed(0)}`;
    svg.appendChild(maLbl);
    const maUnit = el('text', {
      x: x0 - 34, y: beamY + 16, 'text-anchor': 'end',
      class: 'chart-label', fill: successColor,
    });
    maUnit.textContent = 'kN-m';
    svg.appendChild(maUnit);
  } else {
    // Left pinned support
    const pinTop = beamY + beamH / 2;
    const pinBot = pinTop + 20;
    svg.appendChild(el('polygon', {
      points: `${x0},${pinTop} ${x0 - 13},${pinBot} ${x0 + 13},${pinBot}`,
      fill: 'none', stroke: textColor, 'stroke-width': 2,
    }));
    svg.appendChild(el('line', {
      x1: x0 - 18, y1: pinBot, x2: x0 + 18, y2: pinBot,
      stroke: axisColor, 'stroke-width': 1.5,
    }));

    // Right roller support
    svg.appendChild(el('polygon', {
      points: `${x1},${pinTop} ${x1 - 13},${pinBot - 5} ${x1 + 13},${pinBot - 5}`,
      fill: 'none', stroke: textColor, 'stroke-width': 2,
    }));
    svg.appendChild(el('circle', { cx: x1 - 6, cy: pinBot - 1, r: 3.2, fill: 'none', stroke: textColor, 'stroke-width': 1.5 }));
    svg.appendChild(el('circle', { cx: x1 + 6, cy: pinBot - 1, r: 3.2, fill: 'none', stroke: textColor, 'stroke-width': 1.5 }));
    svg.appendChild(el('line', {
      x1: x1 - 18, y1: pinBot + 3, x2: x1 + 18, y2: pinBot + 3,
      stroke: axisColor, 'stroke-width': 1.5,
    }));

    // Upward reactions R_A and R_B
    const reactY1 = pinBot + 36;
    const reactY2 = pinBot + 8;
    svg.appendChild(el('line', {
      x1: x0, y1: reactY1, x2: x0, y2: reactY2,
      stroke: successColor, 'stroke-width': 2.2,
      'marker-end': 'url(#arrow-react)',
    }));
    const raLbl = el('text', {
      x: x0, y: reactY1 + 14, 'text-anchor': 'middle',
      class: 'chart-label', fill: successColor, 'font-weight': '600',
    });
    raLbl.textContent = `R_A = ${r.reactions.R_A.toFixed(1)} kN`;
    svg.appendChild(raLbl);

    svg.appendChild(el('line', {
      x1: x1, y1: reactY1, x2: x1, y2: reactY2,
      stroke: successColor, 'stroke-width': 2.2,
      'marker-end': 'url(#arrow-react)',
    }));
    const rbLbl = el('text', {
      x: x1, y: reactY1 + 14, 'text-anchor': 'middle',
      class: 'chart-label', fill: successColor, 'font-weight': '600',
    });
    rbLbl.textContent = `R_B = ${r.reactions.R_B.toFixed(1)} kN`;
    svg.appendChild(rbLbl);
  }

  // Span dimension line at bottom
  const dimY = H - 10;
  svg.appendChild(el('line', {
    x1: x0, y1: dimY, x2: x1, y2: dimY,
    stroke: axisColor, 'stroke-width': 1, 'stroke-dasharray': '3 3',
  }));
  const spanLbl = el('text', {
    x: (x0 + x1) / 2, y: dimY - 4, 'text-anchor': 'middle', class: 'chart-label',
  });
  spanLbl.textContent = `Span L = ${r.L} m (${r.supportType === 'cantilever' ? 'Cantilever' : 'Simply Supported'})`;
  svg.appendChild(spanLbl);
}

/**
 * Draw a standard line chart with 1-point safety and interactive hover crosshair.
 */
function drawLineChart(selector, xs, ys, options = {}) {
  const svg = $(selector);
  if (!svg || xs.length === 0) return;
  svg.innerHTML = '';

  const vb = svg.viewBox.baseVal;
  const W = vb.width;
  const H = vb.height;
  const pad = { top: 20, right: 20, bottom: 36, left: 56 };
  const cw = W - pad.left - pad.right;
  const ch = H - pad.top - pad.bottom;

  let xMin = Math.min(...xs);
  let xMax = Math.max(...xs);
  if (xMax === xMin) {
    xMin = xMin - 1;
    xMax = xMax + 1;
  }

  let yMin = Math.min(...ys);
  let yMax = Math.max(...ys);

  if (options.zeroLine) {
    yMin = Math.min(yMin, 0);
    yMax = Math.max(yMax, 0);
  }
  if (options.thresholdY !== undefined) {
    yMax = Math.max(yMax, options.thresholdY * 1.1);
    yMin = Math.min(yMin, 0);
  }

  const yRange = yMax - yMin || 1;
  yMin -= yRange * 0.05;
  yMax += yRange * 0.05;

  const scaleX = (x) => pad.left + ((x - xMin) / (xMax - xMin || 1)) * cw;
  const scaleY = (y) => pad.top + ch - ((y - yMin) / (yMax - yMin || 1)) * ch;

  const color = options.color || cssVar('--accent');
  const axisColor = cssVar('--chart-axis');

  // Grid lines
  for (let i = 0; i <= 4; i++) {
    const gy = pad.top + (i / 4) * ch;
    svg.appendChild(el('line', { x1: pad.left, y1: gy, x2: W - pad.right, y2: gy, class: 'chart-grid-line' }));
    const val = yMax - (i / 4) * (yMax - yMin);
    const label = el('text', { x: pad.left - 6, y: gy + 4, 'text-anchor': 'end', class: 'chart-label' });
    label.textContent = formatNum(val);
    svg.appendChild(label);
  }

  // X-axis labels
  for (let i = 0; i <= 4; i++) {
    const gx = pad.left + (i / 4) * cw;
    const val = xMin + (i / 4) * (xMax - xMin);
    const label = el('text', { x: gx, y: H - pad.bottom + 16, 'text-anchor': 'middle', class: 'chart-label' });
    label.textContent = formatNum(val);
    svg.appendChild(label);
  }

  // Axes
  svg.appendChild(el('line', { x1: pad.left, y1: pad.top, x2: pad.left, y2: H - pad.bottom, class: 'chart-axis' }));
  svg.appendChild(el('line', { x1: pad.left, y1: H - pad.bottom, x2: W - pad.right, y2: H - pad.bottom, class: 'chart-axis' }));

  // Zero line
  if (options.zeroLine && yMin < 0 && yMax > 0) {
    const zy = scaleY(0);
    svg.appendChild(el('line', { x1: pad.left, y1: zy, x2: W - pad.right, y2: zy, stroke: axisColor, 'stroke-width': 1 }));
  }

  // Threshold line
  if (options.thresholdY !== undefined) {
    const ty = scaleY(options.thresholdY);
    svg.appendChild(el('line', { x1: pad.left, y1: ty, x2: W - pad.right, y2: ty, class: 'chart-threshold' }));
    if (options.thresholdLabel) {
      const label = el('text', { x: W - pad.right - 4, y: ty - 4, 'text-anchor': 'end', class: 'chart-label', fill: cssVar('--danger') });
      label.textContent = options.thresholdLabel;
      svg.appendChild(label);
    }
  }

  // Single-point fallback (e.g., Year 1 fatigue failure)
  if (xs.length === 1) {
    const px = scaleX(xs[0]);
    const py = scaleY(ys[0]);
    svg.appendChild(el('line', {
      x1: px, y1: H - pad.bottom, x2: px, y2: py,
      stroke: color, 'stroke-width': 2, 'stroke-dasharray': '4 2', opacity: 0.7,
    }));
    svg.appendChild(el('circle', { cx: px, cy: py, r: 5, fill: color, stroke: '#fff', 'stroke-width': 1.5 }));
    const ptLbl = el('text', { x: px, y: Math.max(pad.top + 12, py - 10), 'text-anchor': 'middle', class: 'chart-label', fill: color });
    ptLbl.textContent = `(${formatNum(xs[0])}, ${formatNum(ys[0])})`;
    svg.appendChild(ptLbl);
  } else {
    // Build path
    let pathD = '';
    for (let i = 0; i < xs.length; i++) {
      const px = scaleX(xs[i]);
      const py = scaleY(ys[i]);
      pathD += (i === 0 ? 'M' : 'L') + px.toFixed(2) + ',' + py.toFixed(2) + ' ';
    }

    // Fill area
    if (options.fillArea) {
      const areaD = pathD + `L${scaleX(xs[xs.length - 1]).toFixed(2)},${(H - pad.bottom).toFixed(2)} L${scaleX(xs[0]).toFixed(2)},${(H - pad.bottom).toFixed(2)} Z`;
      svg.appendChild(el('path', { d: areaD, class: 'chart-area' }));
    }

    svg.appendChild(el('path', { d: pathD, class: 'chart-line', stroke: color }));
  }

  // Axis labels
  if (options.xLabel) {
    const label = el('text', { x: W / 2, y: H - 4, 'text-anchor': 'middle', class: 'chart-label' });
    label.textContent = options.xLabel;
    svg.appendChild(label);
  }
  if (options.yLabel) {
    const label = el('text', {
      x: 14, y: H / 2, 'text-anchor': 'middle', class: 'chart-label',
      transform: `rotate(-90 14 ${H / 2})`,
    });
    label.textContent = options.yLabel;
    svg.appendChild(label);
  }

  // Interactive hover crosshair + tooltip
  const hoverGroup = el('g', { style: 'display:none; pointer-events:none;' });
  const hoverLine = el('line', { x1: 0, y1: pad.top, x2: 0, y2: H - pad.bottom, class: 'chart-crosshair' });
  const hoverDot = el('circle', { cx: 0, cy: 0, r: 4, fill: color, stroke: '#fff', 'stroke-width': 1.5 });
  const tipBg = el('rect', { x: 0, y: 0, width: 132, height: 24, rx: 4, class: 'chart-tooltip-bg' });
  const tipText = el('text', { x: 0, y: 0, class: 'chart-tooltip-text' });
  hoverGroup.appendChild(hoverLine);
  hoverGroup.appendChild(hoverDot);
  hoverGroup.appendChild(tipBg);
  hoverGroup.appendChild(tipText);
  svg.appendChild(hoverGroup);

  const hitRect = el('rect', {
    x: pad.left, y: pad.top, width: cw, height: ch,
    fill: 'transparent', style: 'cursor: crosshair;',
  });
  hitRect.addEventListener('mousemove', (e) => {
    const rect = svg.getBoundingClientRect();
    if (!rect.width) return;
    const svgX = ((e.clientX - rect.left) / rect.width) * W;
    const targetX = xMin + ((svgX - pad.left) / cw) * (xMax - xMin);

    let bestIdx = 0;
    let bestDist = Infinity;
    for (let i = 0; i < xs.length; i++) {
      const dist = Math.abs(xs[i] - targetX);
      if (dist < bestDist) {
        bestDist = dist;
        bestIdx = i;
      }
    }

    const px = scaleX(xs[bestIdx]);
    const py = scaleY(ys[bestIdx]);
    hoverLine.setAttribute('x1', px.toFixed(1));
    hoverLine.setAttribute('x2', px.toFixed(1));
    hoverDot.setAttribute('cx', px.toFixed(1));
    hoverDot.setAttribute('cy', py.toFixed(1));

    const labelStr = `${formatNum(xs[bestIdx])}, ${formatNum(ys[bestIdx])}`;
    tipText.textContent = labelStr;
    const boxW = Math.max(96, labelStr.length * 7 + 16);
    const boxH = 22;
    const tx = px + 10 + boxW > W - pad.right ? px - 10 - boxW : px + 10;
    const ty = Math.max(pad.top + 2, Math.min(H - pad.bottom - boxH - 2, py - boxH / 2));

    tipBg.setAttribute('x', tx.toFixed(1));
    tipBg.setAttribute('y', ty.toFixed(1));
    tipBg.setAttribute('width', boxW.toFixed(0));
    tipBg.setAttribute('height', boxH);
    tipText.setAttribute('x', (tx + 8).toFixed(1));
    tipText.setAttribute('y', (ty + 15).toFixed(1));
    hoverGroup.style.display = '';
  });
  hitRect.addEventListener('mouseleave', () => {
    hoverGroup.style.display = 'none';
  });
  svg.appendChild(hitRect);
}

/**
 * Draw a log-log chart for S-N curves with CAFL threshold, Infinite Life Region,
 * and active operating stress range marker.
 */
function drawLogLogChart(selector, data, options = {}) {
  const svg = $(selector);
  if (!svg || data.length === 0) return;
  svg.innerHTML = '';

  const vb = svg.viewBox.baseVal;
  const W = vb.width;
  const H = vb.height;
  const pad = { top: 22, right: 24, bottom: 36, left: 64 };
  const cw = W - pad.left - pad.right;
  const ch = H - pad.top - pad.bottom;

  // Filter out null N values (infinite life region)
  const validData = data.filter((d) => d.N !== null && d.N > 0);
  if (validData.length === 0) {
    drawChartMessage(selector, 'All data below fatigue threshold');
    return;
  }

  const logX = validData.map((d) => Math.log10(d.deltaSigma));
  const logY = validData.map((d) => Math.log10(d.N));

  let xMin = Math.min(...logX);
  let xMax = Math.max(...logX);
  let yMin = Math.min(...logY);
  let yMax = Math.max(...logY);

  let logThreshold = null;
  let logNAtThreshold = null;
  if (options.threshold && options.threshold > 0) {
    logThreshold = Math.log10(options.threshold);
    xMin = Math.min(xMin, logThreshold - 0.15);
    xMax = Math.max(xMax, logThreshold + 0.15);
    if (options.A && options.m) {
      logNAtThreshold = Math.log10(options.A / Math.pow(options.threshold, options.m));
      yMax = Math.max(yMax, logNAtThreshold + 0.1);
    }
  }

  if (options.operatingStress && options.operatingStress > 0) {
    const logOpX = Math.log10(options.operatingStress);
    xMin = Math.min(xMin, logOpX - 0.08);
    xMax = Math.max(xMax, logOpX + 0.08);
    if (options.operatingN && Number.isFinite(options.operatingN) && options.operatingN > 0) {
      const logOpY = Math.log10(options.operatingN);
      yMin = Math.min(yMin, logOpY - 0.1);
      yMax = Math.max(yMax, logOpY + 0.1);
    }
  }

  const scaleX = (v) => pad.left + ((v - xMin) / (xMax - xMin || 1)) * cw;
  const scaleY = (v) => pad.top + ch - ((v - yMin) / (yMax - yMin || 1)) * ch;

  // Shaded Infinite Life Region left of CAFL
  if (logThreshold !== null) {
    const tx = scaleX(logThreshold);
    const regionW = Math.max(0, tx - pad.left);
    if (regionW > 0) {
      svg.appendChild(el('rect', {
        x: pad.left, y: pad.top, width: regionW.toFixed(2), height: ch,
        fill: cssVar('--success'), opacity: 0.10,
      }));
      const regionLbl = el('text', {
        x: (pad.left + regionW / 2).toFixed(1),
        y: pad.top + ch - 12,
        'text-anchor': 'middle',
        class: 'chart-label',
        fill: cssVar('--success'),
        'font-weight': '600',
      });
      regionLbl.textContent = regionW > 110 ? 'Infinite Life Region' : 'Infinite Life';
      svg.appendChild(regionLbl);
    }
  }

  // Grid
  for (let i = 0; i <= 4; i++) {
    const gy = pad.top + (i / 4) * ch;
    svg.appendChild(el('line', { x1: pad.left, y1: gy, x2: W - pad.right, y2: gy, class: 'chart-grid-line' }));
    const val = Math.pow(10, yMax - (i / 4) * (yMax - yMin));
    const label = el('text', { x: pad.left - 6, y: gy + 4, 'text-anchor': 'end', class: 'chart-label' });
    label.textContent = formatSci(val);
    svg.appendChild(label);
  }

  for (let i = 0; i <= 4; i++) {
    const gx = pad.left + (i / 4) * cw;
    const val = Math.pow(10, xMin + (i / 4) * (xMax - xMin));
    const label = el('text', { x: gx, y: H - pad.bottom + 16, 'text-anchor': 'middle', class: 'chart-label' });
    label.textContent = formatNum(val);
    svg.appendChild(label);
  }

  // Axes
  svg.appendChild(el('line', { x1: pad.left, y1: pad.top, x2: pad.left, y2: H - pad.bottom, class: 'chart-axis' }));
  svg.appendChild(el('line', { x1: pad.left, y1: H - pad.bottom, x2: W - pad.right, y2: H - pad.bottom, class: 'chart-axis' }));

  // Vertical CAFL threshold line
  if (logThreshold !== null) {
    const tx = scaleX(logThreshold);
    svg.appendChild(el('line', { x1: tx, y1: pad.top, x2: tx, y2: H - pad.bottom, class: 'chart-threshold' }));
    const label = el('text', { x: tx + 6, y: pad.top + 12, class: 'chart-label', fill: cssVar('--danger'), 'font-weight': '600' });
    label.textContent = `CAFL ${options.threshold} MPa`;
    svg.appendChild(label);

    // Horizontal constant-amplitude endurance plateau extending left from CAFL
    if (logNAtThreshold !== null) {
      const pyPlateau = scaleY(logNAtThreshold);
      svg.appendChild(el('line', {
        x1: pad.left, y1: pyPlateau.toFixed(2), x2: tx.toFixed(2), y2: pyPlateau.toFixed(2),
        stroke: cssVar('--success'), 'stroke-width': 2, 'stroke-dasharray': '5 3',
      }));
    }
  }

  // Data path (starting at exact CAFL knee when available)
  let pathD = '';
  if (logThreshold !== null && logNAtThreshold !== null) {
    pathD = `M${scaleX(logThreshold).toFixed(2)},${scaleY(logNAtThreshold).toFixed(2)} `;
    for (let i = 0; i < validData.length; i++) {
      pathD += `L${scaleX(logX[i]).toFixed(2)},${scaleY(logY[i]).toFixed(2)} `;
    }
  } else {
    for (let i = 0; i < validData.length; i++) {
      const px = scaleX(logX[i]);
      const py = scaleY(logY[i]);
      pathD += (i === 0 ? 'M' : 'L') + px.toFixed(2) + ',' + py.toFixed(2) + ' ';
    }
  }
  svg.appendChild(el('path', { d: pathD, class: 'chart-line' }));

  // Data points
  for (let i = 0; i < validData.length; i += Math.max(1, Math.floor(validData.length / 15))) {
    svg.appendChild(el('circle', {
      cx: scaleX(logX[i]), cy: scaleY(logY[i]), r: 3, class: 'chart-dot',
    }));
  }

  // Active operating stress range marker
  if (options.operatingStress && options.operatingStress > 0) {
    const opX = scaleX(Math.log10(options.operatingStress));
    const isFiniteLife = options.operatingN && Number.isFinite(options.operatingN) && options.operatingN > 0;
    const opY = isFiniteLife
      ? scaleY(Math.log10(options.operatingN))
      : (logNAtThreshold !== null ? scaleY(logNAtThreshold) : pad.top + ch * 0.35);
    const opColor = isFiniteLife ? cssVar('--warning') : cssVar('--success');

    svg.appendChild(el('line', {
      x1: opX.toFixed(2), y1: opY.toFixed(2), x2: opX.toFixed(2), y2: H - pad.bottom,
      stroke: opColor, 'stroke-width': 1.2, 'stroke-dasharray': '3 3', opacity: 0.75,
    }));
    svg.appendChild(el('circle', {
      cx: opX.toFixed(2), cy: opY.toFixed(2), r: 6,
      fill: opColor, stroke: '#fff', 'stroke-width': 2,
    }));
    const anchor = opX > W - pad.right - 140 ? 'end' : 'start';
    const dx = anchor === 'end' ? -10 : 10;
    const opText = el('text', {
      x: (opX + dx).toFixed(1),
      y: Math.max(pad.top + 26, opY - 8).toFixed(1),
      'text-anchor': anchor,
      class: 'chart-label',
      fill: opColor,
      'font-weight': '600',
    });
    opText.textContent = options.operatingLabel || `${options.operatingStress.toFixed(1)} MPa`;
    svg.appendChild(opText);
  }

  // Labels
  if (options.xLabel) {
    const label = el('text', { x: W / 2, y: H - 4, 'text-anchor': 'middle', class: 'chart-label' });
    label.textContent = options.xLabel;
    svg.appendChild(label);
  }
  if (options.yLabel) {
    const label = el('text', {
      x: 14, y: H / 2, 'text-anchor': 'middle', class: 'chart-label',
      transform: `rotate(-90 14 ${H / 2})`,
    });
    label.textContent = options.yLabel;
    svg.appendChild(label);
  }
}

/**
 * Draw a bar chart.
 */
function drawBarChart(selector, data, options = {}) {
  const svg = $(selector);
  if (!svg || data.length === 0) return;
  svg.innerHTML = '';

  const vb = svg.viewBox.baseVal;
  const W = vb.width;
  const H = vb.height;

  if (options.horizontal) {
    drawHorizontalBars(svg, data, W, H, options);
  } else {
    drawVerticalBars(svg, data, W, H, options);
  }
}

function drawVerticalBars(svg, data, W, H, options) {
  const pad = { top: 20, right: 20, bottom: 36, left: 48 };
  const cw = W - pad.left - pad.right;
  const ch = H - pad.top - pad.bottom;

  const maxVal = Math.max(...data.map((d) => d.value), 1);
  const barWidth = cw / data.length;

  // Grid
  for (let i = 0; i <= 4; i++) {
    const gy = pad.top + (i / 4) * ch;
    svg.appendChild(el('line', { x1: pad.left, y1: gy, x2: W - pad.right, y2: gy, class: 'chart-grid-line' }));
    const val = maxVal * (1 - i / 4);
    const label = el('text', { x: pad.left - 6, y: gy + 4, 'text-anchor': 'end', class: 'chart-label' });
    label.textContent = formatNum(val);
    svg.appendChild(label);
  }

  // Bars
  data.forEach((d, i) => {
    const barH = (d.value / maxVal) * ch;
    const x = pad.left + i * barWidth + barWidth * 0.15;
    const y = pad.top + ch - barH;
    svg.appendChild(el('rect', {
      x: x.toFixed(2), y: y.toFixed(2),
      width: (barWidth * 0.7).toFixed(2), height: barH.toFixed(2),
      fill: d.color || cssVar('--accent'),
      rx: 3,
    }));

    // Value label
    const valLabel = el('text', {
      x: (x + barWidth * 0.35).toFixed(2), y: (y - 4).toFixed(2),
      'text-anchor': 'middle', class: 'chart-label',
    });
    valLabel.textContent = d.displayValue || formatNum(d.value);
    svg.appendChild(valLabel);

    // X label
    const xLabel = el('text', {
      x: (pad.left + i * barWidth + barWidth / 2).toFixed(2),
      y: H - pad.bottom + 16, 'text-anchor': 'middle', class: 'chart-label',
    });
    xLabel.textContent = d.label;
    svg.appendChild(xLabel);
  });

  // Axes
  svg.appendChild(el('line', { x1: pad.left, y1: pad.top, x2: pad.left, y2: H - pad.bottom, class: 'chart-axis' }));
  svg.appendChild(el('line', { x1: pad.left, y1: H - pad.bottom, x2: W - pad.right, y2: H - pad.bottom, class: 'chart-axis' }));

  if (options.yLabel) {
    const label = el('text', {
      x: 14, y: H / 2, 'text-anchor': 'middle', class: 'chart-label',
      transform: `rotate(-90 14 ${H / 2})`,
    });
    label.textContent = options.yLabel;
    svg.appendChild(label);
  }
}

function drawHorizontalBars(svg, data, W, H, options) {
  const rowHeight = 24;
  const dynamicH = Math.max(180, data.length * rowHeight + 24);
  svg.setAttribute('viewBox', `0 0 ${W} ${dynamicH}`);

  const pad = { top: 12, right: 48, bottom: 12, left: 150 };
  const cw = W - pad.left - pad.right;
  const ch = dynamicH - pad.top - pad.bottom;

  const maxVal = Math.max(...data.map((d) => d.value), 0.01);
  const barH = ch / data.length;

  data.forEach((d, i) => {
    const barW = (d.value / maxVal) * cw;
    const y = pad.top + i * barH + barH * 0.16;

    svg.appendChild(el('rect', {
      x: pad.left, y: y.toFixed(2),
      width: barW.toFixed(2), height: (barH * 0.68).toFixed(2),
      fill: d.color || cssVar('--accent'),
      rx: 3,
    }));

    // Label
    const label = el('text', {
      x: pad.left - 8, y: (y + barH * 0.34 + 4).toFixed(2),
      'text-anchor': 'end', class: 'chart-label',
    });
    label.textContent = d.label;
    svg.appendChild(label);

    // Value
    const valLabel = el('text', {
      x: (pad.left + barW + 6).toFixed(2), y: (y + barH * 0.34 + 4).toFixed(2),
      class: 'chart-label',
    });
    valLabel.textContent = formatNum(d.value);
    svg.appendChild(valLabel);
  });
}

/**
 * Draw accelerometer trace with pothole markers.
 */
function drawAccelChart(selector, distance, accel, potholes) {
  const svg = $(selector);
  if (!svg || distance.length === 0) return;
  svg.innerHTML = '';

  const vb = svg.viewBox.baseVal;
  const W = vb.width;
  const H = vb.height;
  const pad = { top: 20, right: 20, bottom: 36, left: 56 };
  const cw = W - pad.left - pad.right;
  const ch = H - pad.top - pad.bottom;

  const xMin = 0;
  const xMax = Math.max(...distance);
  const yMin = Math.min(...accel) - 0.1;
  const yMax = Math.max(...accel) + 0.1;

  const scaleX = (x) => pad.left + ((x - xMin) / (xMax - xMin || 1)) * cw;
  const scaleY = (y) => pad.top + ch - ((y - yMin) / (yMax - yMin || 1)) * ch;

  // Grid
  for (let i = 0; i <= 4; i++) {
    const gy = pad.top + (i / 4) * ch;
    svg.appendChild(el('line', { x1: pad.left, y1: gy, x2: W - pad.right, y2: gy, class: 'chart-grid-line' }));
    const val = yMax - (i / 4) * (yMax - yMin);
    const label = el('text', { x: pad.left - 6, y: gy + 4, 'text-anchor': 'end', class: 'chart-label' });
    label.textContent = val.toFixed(2);
    svg.appendChild(label);
  }

  for (let i = 0; i <= 6; i++) {
    const gx = pad.left + (i / 6) * cw;
    const val = (i / 6) * xMax;
    const label = el('text', { x: gx, y: H - pad.bottom + 16, 'text-anchor': 'middle', class: 'chart-label' });
    label.textContent = val.toFixed(0);
    svg.appendChild(label);
  }

  // 1g reference line
  const gy1 = scaleY(1.0);
  svg.appendChild(el('line', { x1: pad.left, y1: gy1, x2: W - pad.right, y2: gy1, stroke: cssVar('--chart-axis'), 'stroke-width': 0.5, 'stroke-dasharray': '2 2' }));

  // Axes
  svg.appendChild(el('line', { x1: pad.left, y1: pad.top, x2: pad.left, y2: H - pad.bottom, class: 'chart-axis' }));
  svg.appendChild(el('line', { x1: pad.left, y1: H - pad.bottom, x2: W - pad.right, y2: H - pad.bottom, class: 'chart-axis' }));

  // Acceleration trace using min-max bucket decimation so sharp spikes are never missed
  let pathD = '';
  const nPts = distance.length;
  if (nPts <= 600) {
    for (let i = 0; i < nPts; i++) {
      const px = scaleX(distance[i]);
      const py = scaleY(accel[i]);
      pathD += (i === 0 ? 'M' : 'L') + px.toFixed(2) + ',' + py.toFixed(2) + ' ';
    }
  } else {
    const buckets = 300;
    let first = true;
    for (let b = 0; b < buckets; b++) {
      const start = Math.floor((b * nPts) / buckets);
      const end = Math.min(nPts, Math.floor(((b + 1) * nPts) / buckets));
      if (start >= end) continue;
      let minIdx = start;
      let maxIdx = start;
      for (let i = start + 1; i < end; i++) {
        if (accel[i] < accel[minIdx]) minIdx = i;
        if (accel[i] > accel[maxIdx]) maxIdx = i;
      }
      const idxs = minIdx === maxIdx ? [minIdx] : (minIdx < maxIdx ? [minIdx, maxIdx] : [maxIdx, minIdx]);
      for (const idx of idxs) {
        const px = scaleX(distance[idx]);
        const py = scaleY(accel[idx]);
        pathD += (first ? 'M' : 'L') + px.toFixed(2) + ',' + py.toFixed(2) + ' ';
        first = false;
      }
    }
  }
  svg.appendChild(el('path', { d: pathD, class: 'chart-line', stroke: cssVar('--accent'), 'stroke-width': 1 }));

  // Pothole markers placed on actual accel[p.peakIdx]
  for (const p of potholes) {
    const px = scaleX(p.distance);
    const actualAccel = (p.peakIdx !== undefined && accel[p.peakIdx] !== undefined)
      ? accel[p.peakIdx]
      : (1.0 + p.peakG);
    const py = scaleY(actualAccel);
    const dotClass = p.severity === 'Severe' ? 'chart-dot-severe' : p.severity === 'Moderate' ? 'chart-dot-moderate' : 'chart-dot-low';

    // Vertical marker line
    svg.appendChild(el('line', {
      x1: px, y1: pad.top, x2: px, y2: H - pad.bottom,
      stroke: p.severity === 'Severe' ? cssVar('--danger') : p.severity === 'Moderate' ? cssVar('--warning') : cssVar('--success'),
      'stroke-width': 1, 'stroke-dasharray': '4 2', opacity: 0.6,
    }));

    // Marker dot
    svg.appendChild(el('circle', { cx: px, cy: py, r: 6, class: dotClass }));
    svg.appendChild(el('circle', { cx: px, cy: py, r: 3, fill: '#fff' }));
  }

  // Labels
  const xLabel = el('text', { x: W / 2, y: H - 4, 'text-anchor': 'middle', class: 'chart-label' });
  xLabel.textContent = 'Distance (m)';
  svg.appendChild(xLabel);

  const yLabel = el('text', {
    x: 14, y: H / 2, 'text-anchor': 'middle', class: 'chart-label',
    transform: `rotate(-90 14 ${H / 2})`,
  });
  yLabel.textContent = 'Acceleration (g)';
  svg.appendChild(yLabel);

  // Legend
  const legendY = pad.top + 10;
  const severities = [
    { label: 'Severe', color: cssVar('--danger') },
    { label: 'Moderate', color: cssVar('--warning') },
    { label: 'Low', color: cssVar('--success') },
  ];
  let lx = W - pad.right - 180;
  for (const s of severities) {
    svg.appendChild(el('circle', { cx: lx, cy: legendY, r: 4, fill: s.color }));
    const label = el('text', { x: lx + 8, y: legendY + 4, class: 'chart-label' });
    label.textContent = s.label;
    svg.appendChild(label);
    lx += 60;
  }
}

// ---------------------------------------------------------------------------
// Utility Functions
// ---------------------------------------------------------------------------

function formatNum(v) {
  if (v === 0) return '0';
  const abs = Math.abs(v);
  if (abs >= 1e6) return (v / 1e6).toFixed(1) + 'M';
  if (abs >= 1e3) return (v / 1e3).toFixed(1) + 'k';
  if (abs >= 100) return v.toFixed(0);
  if (abs >= 1) return v.toFixed(1);
  if (abs >= 0.01) return v.toFixed(2);
  return v.toExponential(1);
}

function formatSci(v) {
  if (v >= 1e6) return '10^' + Math.round(Math.log10(v));
  if (v >= 1000) return (v / 1000).toFixed(0) + 'k';
  return formatNum(v);
}

function showError(containerId, message) {
  const container = document.getElementById(containerId);
  if (!container) return;
  container.innerHTML = '';
  const item = h('div', { className: 'result-item' });
  item.appendChild(h('div', { className: 'result-label' }, 'Error'));
  const val = h('div', { className: 'result-value result-fail' }, String(message));
  val.style.fontSize = '14px';
  item.appendChild(val);
  container.appendChild(item);
}

function renderAllCharts() {
  if (state.beamResult) renderBeamCharts();
  if (state.fatigueResult) renderFatigueCharts();
  if (state.pavementResult) renderPavementCharts();
  if (state.optimizerResult) renderOptimizerCharts();
}

// ---------------------------------------------------------------------------
// Guided Demo
// ---------------------------------------------------------------------------

const DEMO_STEPS = [
  {
    title: 'Welcome to BridgePulse',
    text: 'BridgePulse is an offline-first structural health and roadway diagnostics workbench. Every computation runs locally in your browser with zero external dependencies. Let us walk through a complete infrastructure assessment.',
    action: null,
  },
  {
    title: 'Step 1: Choose a Scenario',
    text: 'Select a preset scenario from the bar above. Try "Aging Rural Truss Bridge" to see a structure with significant deterioration, or "Interstate Steel Girder Overpass" for a well-maintained asset. Each preset configures all four analysis modules.',
    action: () => switchTab('beam'),
  },
  {
    title: 'Step 2: Beam & Deflection Analysis',
    text: 'The Beam tab solves the Euler-Bernoulli beam equation for your span. You will see shear force, bending moment, deflection, and stress diagrams. The AASHTO L/800 deflection check turns green when the bridge passes. Try changing the span length or adding point loads.',
    action: () => { switchTab('beam'); solveBeamTab(); },
  },
  {
    title: 'Step 3: Fatigue Life Prediction',
    text: 'The Fatigue tab uses AASHTO S-N curves and Palmgren-Miner damage accumulation to predict remaining service life. Category E details (old riveted connections) fail fastest. Adjust the ADTT and growth rate to see sensitivity.',
    action: () => { switchTab('fatigue'); solveFatigueTab(); },
  },
  {
    title: 'Step 4: Pavement & Pothole Scan',
    text: 'The Pavement tab processes accelerometer data to detect potholes and estimate the International Roughness Index (IRI). The synthetic trace generator creates deterministic road profiles. Try the "Urban Arterial Pothole Corridor" preset for severe deterioration.',
    action: () => { switchTab('pavement'); solvePavementTab(); },
  },
  {
    title: 'Step 5: Budget Optimization',
    text: 'The Optimizer tab prioritizes repairs across a portfolio of assets under a fixed budget. The benefit-cost ratio (BCR) method ranks assets by risk-weighted benefit per dollar. The knapsack method finds the mathematically optimal subset.',
    action: () => { switchTab('optimizer'); solveOptimizerTab(); },
  },
  {
    title: 'Step 6: Export & Report',
    text: 'Every tab supports CSV and JSON export. The Print Inspection Report button generates a professional printable summary combining all four analyses. All exports are generated locally - no data leaves your machine.',
    action: () => switchTab('optimizer'),
  },
  {
    title: 'Demo Complete',
    text: 'You have seen all four BridgePulse modules: beam analysis, fatigue life prediction, pavement scanning, and budget optimization. Everything runs offline with deterministic algorithms. Try loading different presets and adjusting parameters to explore.',
    action: null,
  },
];

function initDemo() {
  $('#demo-btn').addEventListener('click', () => {
    // Clean restart: hide overlay, reset to step 1, then show fresh.
    // No timers are used anywhere in the demo flow, so no stale callbacks.
    $('#demo-overlay').classList.add('hidden');
    state.demoStep = 0;
    showDemoStep();
    $('#demo-overlay').classList.remove('hidden');
  });

  $('#demo-close').addEventListener('click', () => {
    $('#demo-overlay').classList.add('hidden');
  });

  $('#demo-next').addEventListener('click', () => {
    if (state.demoStep < DEMO_STEPS.length - 1) {
      state.demoStep++;
      showDemoStep();
    } else {
      $('#demo-overlay').classList.add('hidden');
    }
  });

  $('#demo-prev').addEventListener('click', () => {
    if (state.demoStep > 0) {
      state.demoStep--;
      showDemoStep();
    }
  });

  // Close on Escape key
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      $('#demo-overlay').classList.add('hidden');
    }
  });
}

function showDemoStep() {
  const step = DEMO_STEPS[state.demoStep];
  $('#demo-title').textContent = step.title;
  $('#demo-text').textContent = step.text;
  $('#demo-step').textContent = `Step ${state.demoStep + 1} of ${DEMO_STEPS.length}`;
  $('#demo-prev').style.visibility = state.demoStep === 0 ? 'hidden' : 'visible';
  $('#demo-next').textContent = state.demoStep === DEMO_STEPS.length - 1 ? 'Finish' : 'Next';

  if (step.action) {
    step.action();
  }
}

// ---------------------------------------------------------------------------
// Initialization
// ---------------------------------------------------------------------------

function init() {
  initTheme();
  initTabs();
  initPresets();
  initBeamTab();
  initFatigueTab();
  initPavementTab();
  initOptimizerTab();
  initDemo();

  // Load default preset
  loadPreset(state.activePreset);
}

// Run on DOM ready
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init);
} else {
  init();
}
