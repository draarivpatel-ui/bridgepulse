# BridgePulse: Devpost Submission Pack

Smart Infrastructure Hackathon Entry

## Project Name

BridgePulse

## Tagline

Offline-first structural health and roadway infrastructure diagnostics workbench. Zero external dependencies. Fully deterministic.

## Problem Statement

Municipal infrastructure agencies manage thousands of bridges and road miles with limited budgets. Current inspection methods are expensive, infrequent, and reactive. Agencies need computational tools that can:

1. Assess structural capacity of bridges under traffic loads
2. Predict remaining fatigue life of steel details
3. Identify roadway deterioration from sensor data
4. Optimize maintenance spending across entire asset portfolios

Existing solutions require expensive software licenses, cloud connectivity, or specialized hardware. Small municipalities and rural counties are underserved.

## Solution

BridgePulse is a zero-dependency, offline-first web application that runs entirely in the browser. It provides four integrated diagnostic modules:

### Module 1: Beam & Deflection Analysis
Euler-Bernoulli beam solver computing exact closed-form shear, moment, stress, and deflection for simply-supported and cantilevered spans under uniform and point loads, paired with a live SVG beam elevation schematic. Includes AASHTO LRFD live-load deflection verification (L/800 for simply-supported spans, L/300 for cantilevers), exact mode-1 natural frequency for both support types in consistent SI units, and one-click live-load cyclic stress range handoff to the Fatigue tab.

### Module 2: Fatigue Life Prediction
Basquin S-N curve analysis with AASHTO detail categories A through E, CAFL threshold line and shaded Infinite Life Region, and active operating stress marker. Palmgren-Miner cumulative damage model with remaining service life estimation, bounded deterministic traffic spectrum sampling, and ADTT growth sensitivity analysis.

### Module 3: Pavement & Pothole Scan
Accelerometer signal processing with high-pass gravity removal, RMS roughness calculation, peak-threshold pothole detection with severity classification, International Roughness Index (IRI) estimation, and ASTM E1926 quarter-car profile IRI. Supports synthetic trace generation, CSV import, and one-click Sample CSV loading.

### Module 4: Budget Optimizer
Multi-asset maintenance prioritization using benefit-cost ratio (BCR) greedy algorithm and 0/1 knapsack dynamic programming with side-by-side benefit comparison and adjustable Risk/Safety/Delay weights. Maximizes risk-weighted life extension under capital budget constraints. Includes Pareto frontier analysis.

## Innovation

1. **Zero external dependencies**: No CDNs, no external fonts, no cloud APIs. The entire application is self-contained HTML/CSS/ES modules with SVG rendering.

2. **Fully deterministic**: Zero Math.random() anywhere. All synthetic data uses seeded mulberry32 PRNG. Same inputs always produce identical outputs, enabling reproducible analysis.

3. **Offline-first**: Works without internet connection. All computation happens locally in the browser. No data leaves the machine.

4. **Engineering rigor**: All structural and fatigue formulas from published standards (AASHTO LRFD, Euler-Bernoulli beam theory, Basquin's law, Palmgren-Miner rule), using exact published AASHTO LRFD SI constants. 392 deterministic unit tests verify correctness.

5. **Accessible**: Runs on any device with a modern browser. No installation, no accounts, no subscriptions.

## Technical Architecture

```
Frontend:  HTML5 + CSS3 + ES Modules + SVG (zero frameworks)
Engine:    Pure JavaScript modules (beam, fatigue, pavement, optimizer)
Tests:     Node.js built-in test runner (node --test), 392 tests
Build:     None required. Serve the folder over HTTP (python3 -m http.server or npx serve); ES modules do not load via file://
```

### File Structure
```
index.html              Application shell with tab navigation
styles.css              Light/dark theme with CSS custom properties
LICENSE                 MIT License
js/app.js               UI controller and SVG chart rendering
js/engine/beam.js       Euler-Bernoulli solver + mulberry32 PRNG
js/engine/fatigue.js    S-N curves + Palmgren-Miner damage
js/engine/pavement.js   Signal processing + pothole detection + IRI
js/engine/optimizer.js  BCR greedy + knapsack DP
js/engine/presets.js    Four realistic scenarios
js/engine/export.js     CSV/JSON export + printable report
tests/                  392 deterministic unit tests
scripts/check.js        Automated verification (syntax, URLs, paths, dashes)
```

## Engineering Equations

### Beam Theory (Euler-Bernoulli)
- Bending moment (simply-supported, center load): M = PL/4 + wL^2/8
- Deflection (simply-supported, center load): delta = -PL^3/(48EI) - 5wL^4/(384EI)
- Cantilever free-end deflection (downward-negative): delta = -PL^3/(3EI) - wL^4/(8EI)
- Flexural stress: sigma = M*c/I (live-load stress range excludes static dead load)
- Natural frequency (simply-supported): f1 = (pi/(2*L^2)) * sqrt(EI/m_bar)
- Natural frequency (cantilever mode 1, beta1*L = 1.87510407): f1 = (1.87510407^2/(2*pi*L^2)) * sqrt(EI/m_bar) (~0.5596/L^2 * sqrt(EI/m_bar)), with E converted from kN/m^2 to N/m^2
- AASHTO live-load deflection limit: delta_live <= L/800 (simply-supported), delta_live <= L/300 (cantilever)

### Fatigue Analysis
- Basquin S-N law: N = A/(Delta_sigma)^m (m=3.0 for AASHTO)
- Miner cumulative damage: D = sum(n_i/N_i)
- Failure criterion: D >= 1.0, evaluated on current total cumulative damage including prior damage D0
- AASHTO LRFD SI constants (Table 6.6.1.2.5-1): A = 8.20e12 (Cat A) down to 3.60e11 (Cat E) MPa^3; thresholds 165 MPa (Cat A) down to 31 MPa (Cat E)

### Pavement Analysis
- High-pass filter: y[i] = alpha*(y[i-1] + x[i] - x[i-1])
- IRI estimate: IRI = 80.0 * RMS(g) * sqrt(speed/15), a simplified empirical calibration (disclosed as such; an ASTM E1926 quarter-car simulator `IRI = (1/L) * integral(|z_s_dot - z_u_dot| dt) * 1000` is also implemented)
- Pothole severity: Low (<0.5g), Moderate (0.5-1.0g), Severe (>=1.0g)

### Portfolio Optimization
- Benefit-Cost Ratio: BCR = (w_risk * riskScore * lifeExt + w_safety * safetyImprovement * (log10(traffic)/5) * 100 + w_delay * userDelayCost * lifeExt) / repairCost (defaults w_risk=1.0, w_safety=1.0, w_delay=0.5)
- Knapsack DP: dp[i][c] = max(dp[i-1][c], dp[i-1][c-cost_i] + benefit_i)

## Testing & Verification

- **392 deterministic unit tests** passing (0 failures)
- **36 automated checks** passing via `npm run check`
- Test coverage includes:
  - Exact closed-form beam formula verification
  - Equilibrium checks (R_A + R_B = total load)
  - Miner's rule linearity and failure threshold
  - Pothole detection precision/recall metrics
  - Budget optimizer feasibility (never exceeds budget)
  - CSV/JSON export determinism
  - Preset integration across all engines
  - Zero external URL verification
  - Zero Math.random() verification

## Target Users

- Municipal public works departments
- County bridge inspection teams
- Rural road maintenance agencies
- Civil engineering students and educators
- Infrastructure asset managers

## Future Work

- Real accelerometer hardware integration via Web Serial API
- GIS map visualization for asset portfolios
- Multi-language support for international deployment
- Export to standard bridge management system formats (AASHTOware BrM)
- Machine learning-based deterioration forecasting (trained locally)

## Sustainability & Asset Life Extension

Preventive maintenance and early intervention extend bridge and pavement service life, deferring or avoiding premature demolition and replacement. BridgePulse contributes engineering evidence for this: fatigue damage tracking shows when details approach critical damage so repairs can be scheduled proactively; early pothole detection catches deterioration when localized repair is far cheaper than reconstruction; and the budget optimizer targets funds where intervention extends life the most. Every year of extended service life avoids the material, energy, and waste impacts of early replacement. BridgePulse deliberately does not publish CO2 or embodied-carbon estimates; it supplies the remaining-life, condition, and risk inputs for those decisions.

## AI-Assisted Development Disclosure

This project was developed solo by draarivpatel-ui with AI-assisted development tools. The AI assistant contributed to:

- Implementation of engineering formulas from published standards and textbooks
- Writing deterministic unit tests
- Creating the user interface and data visualizations
- Writing technical documentation

All structural and fatigue calculations use established, published formulas from civil engineering standards (AASHTO LRFD Bridge Design Specifications, Euler-Bernoulli beam theory, Basquin's fatigue law, Palmgren-Miner damage rule) with exact published AASHTO LRFD SI constants. One estimator is intentionally simplified and disclosed as such: the accelerometer-based IRI estimate is an empirical calibration rather than a full quarter-car simulation (a quarter-car estimator is also implemented). Computational correctness is verified by the automated 392-test suite and the 36 checks in `npm run check`.

## Links

- Hackathon: https://smart-infrastructure.devpost.com/
- Live app: https://aariv.xyz/bridgepulse/
- Repository: https://github.com/draarivpatel-ui/bridgepulse

## Team

Built by draarivpatel-ui for the Smart Infrastructure Hackathon.
