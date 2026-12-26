# BridgePulse

Offline-first Structural Health & Roadway Infrastructure Diagnostics Workbench for the Smart Infrastructure Hackathon.

## Problem

Municipal infrastructure agencies face a critical challenge: aging bridges and roadways deteriorate faster than limited maintenance budgets can address. Traditional inspection methods are expensive, infrequent, and reactive. BridgePulse provides a deterministic, offline-first computational workbench that enables engineers to:

- Analyze bridge beam structural response under traffic loads
- Predict fatigue life using AASHTO S-N curves and Palmgren-Miner damage accumulation
- Detect potholes and estimate road roughness from accelerometer data
- Optimize maintenance spending across a multi-asset portfolio under budget constraints

All computations run entirely in the browser with zero external dependencies. No data leaves the machine.

## Features

### 1. Beam & Deflection Analysis
- Euler-Bernoulli beam solver for simply-supported and cantilevered spans
- Exact closed-form shear V(x), bending moment M(x), flexural stress sigma(x) = M*c/I, and deflection delta(x) (downward-negative sign convention for both support types)
- Live SVG beam elevation schematic with supports, UDL and axle loads, exaggerated total and live-load deflected shapes, and reaction forces/moments
- Uniform dead load plus multiple moving point (axle) loads
- AASHTO LRFD live-load deflection limit check: L/800 for simply-supported spans and L/300 for cantilevers
- Fundamental natural frequency: simply-supported `f1 = (pi / (2*L^2)) * sqrt(E*I/m_bar)`, cantilever `f1 = (1.8751^2 / (2*pi*L^2)) * sqrt(E*I/m_bar)` (~`0.5596/L^2 * sqrt(E*I/m_bar)`), with E converted from kN/m^2 to N/m^2 for unit consistency with mass in kg/m
- One-click Beam-to-Fatigue handoff sending the live-load cyclic stress range (excluding static dead load)
- Interactive SVG diagrams with hover crosshairs for shear, moment, deflection, and stress

### 2. Fatigue Life Prediction
- Basquin S-N law: N = A / (Delta_sigma)^m
- AASHTO steel bridge detail categories A through E with published LRFD SI constants (Table 6.6.1.2.5-1)
- Palmgren-Miner cumulative damage: D = sum(n_i / N_i), with status based on current total cumulative damage including prior damage D0
- Remaining service life estimation with annual ADTT traffic growth sensitivity
- Log-log S-N curve visualization with CAFL threshold marker, shaded Infinite Life Region, and active operating stress point
- Bounded deterministic synthetic traffic spectrum generation (largest-remainder scaling preserves exact annual cycle count)

### 3. Pavement & Pothole Scan
- Deterministic synthetic Z-axis accelerometer trace generation (seeded PRNG)
- CSV import for real accelerometer data plus a one-click Load Sample CSV demo button
- High-pass gravity removal filter
- RMS roughness index with windowed analysis
- Peak-threshold pothole detection with event clustering and exact peak index tracking
- Severity classification: Low / Moderate / Severe
- International Roughness Index (IRI) estimation in m/km, plus ASTM E1926 rectified-slope quarter-car profile simulator
- Accelerometer trace visualization using min-max bucket decimation so sharp spikes are preserved

### 4. Budget Optimizer
- Multi-asset maintenance prioritization across bridge and road portfolios
- Benefit-cost ratio (BCR) greedy optimization and 0/1 Knapsack dynamic programming with side-by-side benefit comparison badge
- Configurable Risk, Safety, and Delay objective weights
- Risk-weighted life extension and safety margin maximization
- Pareto frontier visualization (budget vs benefit)
- Portfolio risk assessment and risk reduction calculation

### 5. Presets & Export
- Four realistic infrastructure scenarios:
  - Interstate Steel Girder Overpass
  - Aging Rural Truss Bridge
  - Urban Arterial Pothole Corridor
  - Heavy Freight Route Fatigue Audit
- CSV and JSON export for all analysis modules
- Printable HTML inspection report with inline CSS
- One-click Guided Demo walkthrough

## Architecture

```
bridgepulse-smartinfra/
├── index.html              # Main application shell
├── styles.css              # Light/dark theme, engineering aesthetic
├── package.json            # Node.js project config (test/check scripts)
├── LICENSE                 # MIT License
├── .nojekyll               # GitHub Pages zero-byte marker
├── js/
│   ├── app.js              # UI controller, SVG chart rendering, demo system
│   └── engine/
│       ├── beam.js         # Euler-Bernoulli beam solver + mulberry32 PRNG
│       ├── fatigue.js      # S-N curves, Miner damage, remaining life
│       ├── pavement.js     # Accelerometer processing, pothole detection, IRI
│       ├── optimizer.js    # BCR greedy + knapsack DP portfolio optimization
│       ├── presets.js      # Four realistic infrastructure scenarios
│       └── export.js       # CSV/JSON export, printable inspection report
├── tests/
│   ├── beam.test.js        # Beam solver tests
│   ├── fatigue.test.js     # Fatigue engine tests
│   ├── pavement.test.js    # Pavement engine tests
│   ├── optimizer.test.js   # Optimizer engine tests
│   └── presets-export.test.js  # Presets and export tests
└── scripts/
    └── check.js            # Verification: syntax, URLs, paths, dashes
```

## Engineering Equations

### Beam Solver (Euler-Bernoulli)

Simply-supported beam with UDL `w` and point loads `P_i` at `a_i`:

- Reactions: `R_A + R_B = w*L + sum(P_i)`
- Shear: `V(x) = R_A - w*x - sum(P_i * H(x - a_i))`
- Moment: `M(x) = R_A*x - w*x^2/2 - sum(P_i * <x - a_i>)`
- Stress: `sigma(x) = M(x) * c / I`
- Deflection (Macaulay): `EI * y(x) = R_A*x^3/6 - w*x^4/24 - sum(P_i * <x-a_i>^3/6) + C1*x`
- Midspan moment (center load): `M_mid = P*L/4 + w*L^2/8`
- Midspan deflection: `delta_mid = P*L^3/(48*EI) + 5*w*L^4/(384*EI)`
- Deflection limit: `delta_live <= L/800` for simply-supported highway spans (AASHTO LRFD, applied to live load only)
- Natural frequency: `f1 = (pi / (2*L^2)) * sqrt(E*I / m_bar)` with E in N/m^2 (Pa); the solver converts the user-provided kN/m^2 value by multiplying by 1000

Cantilever beam (fixed at x=0):

- Fixed-end moment: `M_A = w*L^2/2 + sum(P_i * a_i)`
- Moment: `M(x) = -w*(L-x)^2/2 - sum(P_i * (a_i - x))` for `a_i >= x`
- Free-end deflection (UDL, downward-negative): `delta(L) = -w*L^4/(8*EI)`
- Free-end deflection (point load, downward-negative): `delta(L) = -P*L^3/(3*EI)`
- Deflection limit: `delta_live <= L/300` for cantilevers (AASHTO LRFD, applied to live load only)
- Natural frequency (mode 1, `beta1*L = 1.87510407`): `f1 = (1.87510407^2 / (2*pi*L^2)) * sqrt(E*I / m_bar)` (~`0.5596 / L^2 * sqrt(E*I / m_bar)`) with E converted to N/m^2

### Fatigue (Basquin + Palmgren-Miner)

- S-N law: `N_i = A / (Delta_sigma_i)^m` where m = 3.0 for all AASHTO categories
- Threshold: `N = Infinity` when `Delta_sigma <= threshold` (infinite life region)
- Miner damage: `D = sum(n_i / N_i)`
- Failure criterion: `D >= 1.0`
- Remaining life with growth: `D(t) = D_0 + sum(D_annual * (1+g)^t)`
- AASHTO LRFD SI constants (Table 6.6.1.2.5-1, A in MPa^3, m=3.0, threshold in MPa per Table 6.6.1.2.3-1):
  - A: A=8.20e12, threshold=165
  - B: A=3.93e12, threshold=110
  - C: A=1.44e12, threshold=69
  - D: A=7.20e11, threshold=48
  - E: A=3.60e11, threshold=31

### Pavement (IRI + Pothole Detection)

- High-pass filter: `y[i] = alpha * (y[i-1] + x[i] - x[i-1])` where `alpha = RC/(RC+dt)`
- RMS roughness: `RMS = sqrt(sum(x_i^2) / N)`
- Pothole detection: `|a_filtered| >= threshold` with clustering by `minClusterDist`
- Severity: Low (< 0.5g), Moderate (0.5-1.0g), Severe (>= 1.0g)
- IRI estimate: `IRI = 80.0 * RMS(g) * sqrt(speed/15)` clamped to [0.5, 20] m/km. This is a simplified empirical estimator calibrated so the preset scenarios land in realistic IRI bands; real IRI measurement requires quarter-car simulation (also implemented as `computeIRIFromProfile`)
- Quarter-car IRI (ASTM E1926 rectified slope): `IRI = (1/L) * integral(|z_s_dot - z_u_dot| dt) * 1000` (m/km)

### Optimizer (BCR + Knapsack)

- Benefit-Cost Ratio: `BCR = (w_risk * riskScore * lifeExt + w_safety * safetyImprovement * (log10(traffic)/5) * 100 + w_delay * userDelayCost * lifeExt) / repairCost` (default weights `w_risk=1.0`, `w_safety=1.0`, `w_delay=0.5`)
- Greedy: sort by BCR descending, select until budget exhausted
- Knapsack DP: `dp[i][c] = max(dp[i-1][c], dp[i-1][c-cost_i] + benefit_i)`
- Portfolio risk: `risk = sum(riskScore * (100-condition)/100 * traffic) / sum(traffic)`

## Installation & Usage

No build step is required, but the app uses ES modules, so it must be served over HTTP (opening `index.html` via `file://` will not work in most browsers). From the project folder:

```bash
python3 -m http.server 8000
# or: npx serve
```

Then open `http://localhost:8000` in any modern browser. A hosted copy is also available at https://aariv.xyz/bridgepulse/.

For development and testing:

```bash
# Run 392 deterministic unit tests
npm test

# Run 36 verification checks (syntax, URLs, paths, dashes)
npm run check
```

Requires Node.js >= 18.0.0 for testing only. The application itself runs entirely in the browser.

## Testing

- **392 deterministic unit tests** via `node --test` (Node.js built-in test runner)
- Zero `Math.random()` anywhere in engine or application code
- Seeded PRNG (mulberry32) for all synthetic data generation
- Tests cover:
  - Exact beam closed-form formulas (midspan moment `PL/4 + wL^2/8`, midspan deflection `PL^3/(48EI) + 5wL^4/(384EI)`)
  - Equilibrium verification (`R_A + R_B = total load`)
  - Miner's rule linearity and failure threshold `D >= 1`
  - Pothole peak detection recall/precision metrics
  - Budget optimizer feasibility (never exceeds budget)
  - CSV/JSON export determinism
  - Preset engine integration

## Verification

`npm run check` verifies:

1. `node --check` syntax on all JavaScript files
2. Zero external runtime URLs (no CDNs, no Google Fonts, no external fetch)
3. Zero `Math.random()` in engine and application code
4. `.nojekyll` file exists and is 0 bytes
5. Zero user home directory paths in tracked files
6. Zero em dashes or en dashes in README.md and DEVPOST_SUBMISSION_PACK.md
7. AI-assisted development disclosure present in documentation
8. All required files exist

## Determinism

All computations are fully deterministic:

- No `Math.random()` anywhere in the codebase
- Synthetic data uses seeded mulberry32 PRNG
- Same inputs always produce identical outputs
- Test suite verifies determinism across multiple runs

## Browser Support

- Chrome/Edge 90+
- Firefox 90+
- Safari 14+
- Any browser with ES modules and SVG support

## Sustainability & Asset Life Extension

Preventive maintenance and early intervention extend the service life of bridges and pavements, deferring or avoiding premature demolition and replacement. BridgePulse supports this with engineering evidence rather than unverified environmental claims:

- Fatigue damage accumulation shows when steel details approach critical damage, so repairs can be scheduled before failure rather than after
- Early pothole detection catches deterioration when localized repair is far cheaper than full reconstruction
- The budget optimizer directs limited funds toward the assets where intervention extends service life the most

Every year of service life extended avoids the material, energy, and waste impacts of early replacement. BridgePulse deliberately does not estimate CO2 or embodied-carbon figures; it provides the remaining-life, condition, and risk inputs that asset managers need to make those trade-offs.

## AI-Assisted Development Disclosure

This project was developed solo by draarivpatel-ui with AI-assisted development tools. The AI assistant helped with:

- Implementing engineering formulas from published standards (AASHTO LRFD, Euler-Bernoulli beam theory, Basquin's law, Palmgren-Miner rule)
- Writing deterministic test cases
- Creating the user interface and SVG chart rendering
- Writing documentation

All structural and fatigue calculations use established, published formulas from civil engineering standards, with exact published AASHTO LRFD SI constants. One estimator is intentionally simplified and is disclosed as such: the accelerometer-based IRI estimate is an empirical calibration, not a quarter-car simulation (a quarter-car estimator is also implemented separately). Correctness is verified by the automated test suite (392 deterministic tests plus 36 checks via `npm run check`), not by manual review claims.

## License

MIT License. See LICENSE file for details.

## Links

- Live app: https://aariv.xyz/bridgepulse/
- Repository: https://github.com/draarivpatel-ui/bridgepulse

## Hackathon

Built for the Smart Infrastructure Hackathon (https://smart-infrastructure.devpost.com/).
