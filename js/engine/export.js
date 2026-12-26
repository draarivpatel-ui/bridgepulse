/**
 * BridgePulse Export Engine
 * CSV/JSON export and printable inspection report generation.
 * Zero external dependencies.
 */

// ---------------------------------------------------------------------------
// CSV Export
// ---------------------------------------------------------------------------

/**
 * Export beam analysis results to CSV.
 */
export function beamToCSV(result) {
  const limitLabel = result.deflectionLimitLabel || (result.supportType === 'cantilever' ? 'L/300' : 'L/800');
  const lines = [];
  lines.push('# BridgePulse Beam Analysis Export');
  lines.push(`# Support Type,${result.supportType}`);
  lines.push(`# Span L (m),${result.L}`);
  lines.push(`# Uniform Load w (kN/m),${result.w}`);
  lines.push(`# Max Moment (kN-m),${result.maxMoment.toFixed(4)}`);
  lines.push(`# Max Shear (kN),${result.maxShear.toFixed(4)}`);
  lines.push(`# Max Stress Total (kN/m^2),${result.maxStress.toFixed(4)}`);
  lines.push(`# Max Stress Live Load (kN/m^2),${(result.liveLoadMaxStress ?? 0).toFixed(4)}`);
  lines.push(`# Max Deflection Total (m),${result.maxDeflection.toFixed(6)}`);
  lines.push(`# Max Deflection Live Load (m),${(result.liveLoadMaxDeflection ?? 0).toFixed(6)}`);
  lines.push(`# AASHTO ${limitLabel} Live Load Limit (m),${result.deflectionLimit.toFixed(6)}`);
  lines.push(`# AASHTO ${limitLabel} Live Load Pass,${result.deflectionPass}`);
  if (result.f1) lines.push(`# Natural Frequency f1 (Hz),${result.f1.toFixed(4)}`);
  lines.push('');
  lines.push('x_m,shear_kN,moment_kNm,stress_kNm2,deflection_m');

  for (let i = 0; i < result.xs.length; i++) {
    lines.push(
      `${result.xs[i].toFixed(4)},${result.shear[i].toFixed(6)},${result.moment[i].toFixed(6)},${result.stress[i].toFixed(6)},${result.deflection[i].toFixed(8)}`
    );
  }

  return lines.join('\n');
}

/**
 * Export fatigue analysis results to CSV.
 */
export function fatigueToCSV(spectrum, category, damageResult) {
  const lines = [];
  lines.push('# BridgePulse Fatigue Analysis Export');
  lines.push(`# AASHTO Category,${category}`);
  lines.push(`# Cumulative Damage D,${damageResult.D.toFixed(6)}`);
  lines.push(`# Failed (D>=1),${damageResult.failed}`);
  lines.push('');
  lines.push('stress_range_MPa,cycles,n_over_N,damage');

  for (const d of damageResult.details) {
    lines.push(
      `${d.deltaSigma.toFixed(2)},${d.n},${d.N === Infinity ? 'Infinity' : d.N.toExponential(4)},${d.damage.toExponential(6)}`
    );
  }

  return lines.join('\n');
}

/**
 * Export pavement analysis results to CSV.
 */
export function pavementToCSV(result) {
  const lines = [];
  lines.push('# BridgePulse Pavement Analysis Export');
  lines.push(`# IRI (m/km),${result.iri.toFixed(3)}`);
  lines.push(`# Condition,${result.condition}`);
  lines.push(`# RMS Acceleration (g),${result.rms.toFixed(6)}`);
  lines.push(`# Pothole Count,${result.potholeCount}`);
  lines.push(`# Low Severity,${result.severityCounts.Low}`);
  lines.push(`# Moderate Severity,${result.severityCounts.Moderate}`);
  lines.push(`# Severe Severity,${result.severityCounts.Severe}`);
  lines.push('');
  lines.push('distance_m,filtered_accel_g');

  for (let i = 0; i < result.distance.length; i++) {
    lines.push(`${result.distance[i].toFixed(4)},${result.filtered[i].toFixed(6)}`);
  }

  lines.push('');
  lines.push('# Detected Potholes');
  lines.push('distance_m,peak_g,severity,width_m');
  for (const p of result.potholes) {
    lines.push(`${p.distance.toFixed(2)},${p.peakG.toFixed(4)},${p.severity},${p.width.toFixed(2)}`);
  }

  return lines.join('\n');
}

/**
 * Export optimizer results to CSV.
 */
export function optimizerToCSV(result) {
  const lines = [];
  lines.push('# BridgePulse Portfolio Optimization Export');
  lines.push(`# Method,${result.method}`);
  lines.push(`# Budget ($M),${result.budget}`);
  lines.push(`# Total Cost ($M),${result.totalCost.toFixed(2)}`);
  lines.push(`# Remaining Budget ($M),${result.remainingBudget.toFixed(2)}`);
  lines.push(`# Utilization,${(result.utilization * 100).toFixed(1)}%`);
  lines.push(`# Assets Selected,${result.assetCount}`);
  lines.push('');
  lines.push('# Selected Assets');
  lines.push('id,name,type,condition,risk_score,repair_cost_M,bcr,life_extension_years');

  for (const a of result.selected) {
    lines.push(
      `${a.id},"${a.name}",${a.type},${a.condition},${a.riskScore},${a.repairCost},${a.bcr.toFixed(4)},${a.lifeExtension}`
    );
  }

  lines.push('');
  lines.push('# Skipped Assets');
  lines.push('id,name,type,condition,risk_score,repair_cost_M,bcr,reason');

  for (const a of result.skipped) {
    lines.push(
      `${a.id},"${a.name}",${a.type},${a.condition},${a.riskScore},${a.repairCost},${a.bcr.toFixed(4)},${a.reason}`
    );
  }

  return lines.join('\n');
}

// ---------------------------------------------------------------------------
// JSON Export
// ---------------------------------------------------------------------------

/**
 * Export any result object to formatted JSON.
 */
export function toJSON(data, pretty = true) {
  return JSON.stringify(data, null, pretty ? 2 : 0);
}

// ---------------------------------------------------------------------------
// Printable Inspection Report
// ---------------------------------------------------------------------------

/**
 * Generate a printable HTML inspection report.
 * Self-contained with inline CSS. No external resources.
 */
export function generateInspectionReport(data) {
  const { preset, beamResult, fatigueResult, pavementResult, optimizerResult, timestamp } = data;

  const date = timestamp || new Date().toISOString();

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>BridgePulse Inspection Report</title>
<style>
  * { margin: 0; padding: 0; box-sizing: border-box; }
  body { font-family: Georgia, 'Times New Roman', serif; line-height: 1.6; color: #1a1a2e; max-width: 800px; margin: 0 auto; padding: 40px 20px; }
  header { border-bottom: 3px solid #2563eb; padding-bottom: 20px; margin-bottom: 30px; }
  h1 { font-size: 28px; color: #1e3a5f; }
  h2 { font-size: 20px; color: #2563eb; margin: 30px 0 15px; border-bottom: 1px solid #ccc; padding-bottom: 5px; }
  .meta { color: #666; font-size: 14px; margin-top: 10px; }
  table { width: 100%; border-collapse: collapse; margin: 15px 0; font-size: 14px; }
  th, td { border: 1px solid #ddd; padding: 8px 12px; text-align: left; }
  th { background: #f0f4f8; font-weight: bold; }
  .pass { color: #16a34a; font-weight: bold; }
  .fail { color: #dc2626; font-weight: bold; }
  .warn { color: #d97706; font-weight: bold; }
  .summary-box { background: #f0f4f8; border-left: 4px solid #2563eb; padding: 15px; margin: 15px 0; }
  footer { margin-top: 40px; padding-top: 20px; border-top: 1px solid #ccc; font-size: 12px; color: #888; text-align: center; }
  @media print { body { padding: 0; } }
</style>
</head>
<body>
<header>
  <h1>BridgePulse Structural Health Inspection Report</h1>
  <div class="meta">Generated: ${date} | Scenario: ${preset?.name || 'Custom Analysis'}</div>
</header>

<div class="summary-box">
  <strong>Executive Summary:</strong> This report presents the structural health and roadway infrastructure diagnostics for ${preset?.name || 'the analyzed asset'}. All computations are performed offline using deterministic engineering algorithms.
</div>

${beamResult ? `
<h2>1. Beam &amp; Deflection Analysis</h2>
<table>
  <tr><th>Parameter</th><th>Value</th><th>Status</th></tr>
  <tr><td>Support Type</td><td>${beamResult.supportType}</td><td></td></tr>
  <tr><td>Span Length</td><td>${beamResult.L} m</td><td></td></tr>
  <tr><td>Max Bending Moment</td><td>${beamResult.maxMoment.toFixed(2)} kN-m</td><td></td></tr>
  <tr><td>Max Shear Force</td><td>${beamResult.maxShear.toFixed(2)} kN</td><td></td></tr>
  <tr><td>Max Flexural Stress</td><td>${(beamResult.maxStress / 1000).toFixed(2)} MPa</td><td></td></tr>
  <tr><td>Max Deflection (Total)</td><td>${(beamResult.maxDeflection * 1000).toFixed(2)} mm</td><td></td></tr>
  <tr><td>Max Deflection (Live Load)</td><td>${((beamResult.liveLoadMaxDeflection ?? 0) * 1000).toFixed(2)} mm</td><td></td></tr>
  <tr><td>AASHTO ${beamResult.deflectionLimitLabel || (beamResult.supportType === 'cantilever' ? 'L/300' : 'L/800')} (Live Load) Limit</td><td>${(beamResult.deflectionLimit * 1000).toFixed(2)} mm</td><td class="${beamResult.deflectionPass ? 'pass' : 'fail'}">${beamResult.deflectionPass ? 'PASS' : 'FAIL'}</td></tr>
  ${beamResult.f1 ? `<tr><td>Fundamental Frequency</td><td>${beamResult.f1.toFixed(3)} Hz</td><td></td></tr>` : ''}
</table>
` : ''}

${fatigueResult ? `
<h2>2. Fatigue Life Analysis</h2>
<table>
  <tr><th>Parameter</th><th>Value</th></tr>
  <tr><td>AASHTO Detail Category</td><td>${fatigueResult.category}</td></tr>
  ${fatigueResult.currentDamage !== undefined ? `<tr><td>Prior Cumulative Damage D0</td><td>${fatigueResult.currentDamage.toFixed(4)}</td></tr>` : ''}
  ${fatigueResult.annualD !== undefined ? `<tr><td>Annual Damage (Miner's D)</td><td>${fatigueResult.annualD.toExponential(3)}</td></tr>` : ''}
  <tr><td>Total Cumulative Damage</td><td>${fatigueResult.D?.toFixed(4) || 'N/A'}</td></tr>
  <tr><td>Failure Status (D &gt;= 1)</td><td class="${fatigueResult.failed ? 'fail' : 'pass'}">${fatigueResult.failed ? 'FAILURE PREDICTED' : 'SAFE'}</td></tr>
  ${fatigueResult.yearsRemaining !== undefined ? `<tr><td>Remaining Service Life</td><td>${fatigueResult.yearsRemaining === Infinity ? 'Infinite (below threshold)' : fatigueResult.yearsRemaining.toFixed(1) + ' years'}</td></tr>` : ''}
</table>
` : ''}

${pavementResult ? `
<h2>3. Pavement &amp; Pothole Analysis</h2>
<table>
  <tr><th>Parameter</th><th>Value</th></tr>
  <tr><td>International Roughness Index (IRI)</td><td>${pavementResult.iri.toFixed(2)} m/km</td></tr>
  <tr><td>Road Condition</td><td class="${pavementResult.condition === 'Good' ? 'pass' : pavementResult.condition === 'Fair' ? 'warn' : 'fail'}">${pavementResult.condition}</td></tr>
  <tr><td>RMS Acceleration</td><td>${pavementResult.rms.toFixed(4)} g</td></tr>
  <tr><td>Total Potholes Detected</td><td>${pavementResult.potholeCount}</td></tr>
  <tr><td>Severe Potholes</td><td class="${pavementResult.severityCounts.Severe > 0 ? 'fail' : 'pass'}">${pavementResult.severityCounts.Severe}</td></tr>
  <tr><td>Moderate Potholes</td><td class="${pavementResult.severityCounts.Moderate > 0 ? 'warn' : 'pass'}">${pavementResult.severityCounts.Moderate}</td></tr>
  <tr><td>Low Severity Potholes</td><td>${pavementResult.severityCounts.Low}</td></tr>
</table>
` : ''}

${optimizerResult ? `
<h2>4. Maintenance Budget Optimization</h2>
<table>
  <tr><th>Parameter</th><th>Value</th></tr>
  <tr><td>Available Budget</td><td>$${optimizerResult.budget.toFixed(1)}M</td></tr>
  <tr><td>Allocated Cost</td><td>$${optimizerResult.totalCost.toFixed(2)}M</td></tr>
  <tr><td>Budget Utilization</td><td>${(optimizerResult.utilization * 100).toFixed(1)}%</td></tr>
  <tr><td>Assets Selected</td><td>${optimizerResult.assetCount}</td></tr>
  <tr><td>Total Benefit</td><td>${optimizerResult.totalBenefit.toFixed(2)}</td></tr>
</table>
<h3>Selected Assets</h3>
<table>
  <tr><th>Asset</th><th>Type</th><th>Cost ($M)</th><th>BCR</th><th>Life Ext. (yr)</th></tr>
  ${optimizerResult.selected.map((a) => `<tr><td>${a.name}</td><td>${a.type}</td><td>${a.repairCost.toFixed(2)}</td><td>${a.bcr.toFixed(2)}</td><td>${a.lifeExtension}</td></tr>`).join('')}
</table>
` : ''}

<footer>
  <p>BridgePulse: Offline-First Structural Health &amp; Roadway Infrastructure Diagnostics</p>
  <p>Smart Infrastructure Hackathon Entry | All computations performed locally with zero external dependencies</p>
  <p>This report was generated with AI-assisted development. All engineering calculations use established published formulas.</p>
</footer>
</body>
</html>`;
}

// ---------------------------------------------------------------------------
// Download Helper (browser only)
// ---------------------------------------------------------------------------

/**
 * Trigger a file download in the browser.
 * No-op in Node.js environment.
 */
export function downloadFile(content, filename, mimeType = 'text/plain') {
  if (typeof document === 'undefined') return false;

  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
  return true;
}
