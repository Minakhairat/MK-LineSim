# MK LineSim — MK Tech

Industrial Layout Design, Digital Factory Modeling & Real-Time Discrete-Event Production Simulation Platform.

## Features

- **Synchronized 2D SVG & 3D Three.js Workspaces**: Shared physical coordinate system in meters (`m`, `cm`, `mm`).
- **Discrete Event Simulation (DES) Engine**: Deterministic min-heap priority queue running in a Web Worker, enforcing finite buffers, conveyor spacing/speed, worker travel times, shift breaks, and optional machine breakdowns.
- **Factory & Automatic Line Layout Generator**: Supports Straight, U-Shaped, L-Shaped, Parallel, and Loop production lines with constraint checking.
- **Offline-First Persistence**: IndexedDB project and custom equipment storage + versioned JSON import/export.
- **Analytics, What-If Scenarios, CAD & Reports**: Chart.js dashboards, side-by-side scenario testing, 2D AutoCAD DXF, 3D SolidWorks/Autodesk Inventor STL & OBJ CAD exports, PDF engineering reports, 3D PNG snapshots, and CSV event traces.
- **Bilingual UI**: Full English (LTR) and Arabic (RTL) interface with Light & Dark themes.

## Local Development

```bash
npm install
npm run dev
```

## Production Build

```bash
npm run build
```

## Automated Testing

```bash
npm run lint           # TypeScript strict check
npm test               # Full Node engine, maths, import/export & work-order regression suite
npm run build          # Production Vite + PWA bundle
npm run test:browser   # Headless Chromium browser CI suite (3D, AI build, Arabic, mobile 44px, CAD import gates)
```

## Validation Status, Independent Review & Modelling Limits

### Validation Status
- **Bottled water line (34,000 bottles/h):** 29,656/h modelled against 29,502/h measured (**+0.52 %**), availability 87.41 % vs 86.81 %, with the filler identified as the bottleneck as published.
- **Pharmaceutical packaging line (calibration only, not a blind prediction):** 48.5 % modelled against 53.2 % measured availability (**−4.7 pp**), reached by sweeping unpublished buffer sizes.
- **Automotive assembly line:** agrees with a separate simulation model to −0.17 %, which demonstrates model-to-model agreement rather than physical factory validation.
- **No plant-level empirical validation exists:** every figure MK LineSim produces is a statement about internal model consistency, not about agreement with a physical factory.

### No Independent Engineering Review
Nothing in the automated test suite substitutes for a production engineer signing off the routing model, operator model, and buffer policy against measured plant data. Until independently reviewed and calibrated, MK LineSim is a scenario-comparison instrument, not a consultancy sign-off tool.

### Modelling Limits the Program Cannot Express
- **Reentrant flow:** returning a unit to an earlier station by route (as opposed to the configurable per-unit rework pass counter).
- **Buffer-driven speed control:** lines that slow smoothly as downstream buffers fill instead of stopping.
- **Paced lines:** lines whose takt is set by a moving conveyor or synchronous indexing table rather than machine cycle and buffer state.
- **Conveyor accumulation:** modelled via discrete pitch, capacity, and entry delay rather than continuous belt accumulation density and back-pressure.
- **Operator travel and contention:** operators are modelled as shared resources with travel times, not decomposed labour-content task sets for formal work-content balancing.
- **Multi-product changeover at scale (no campaign sequencing):** sequencing supports per-unit product lists and mix rules; campaign runs ("run A for 500 units, change over, run B") cannot be expressed.

## Deploying to GitHub Pages

1. Push this repository to GitHub with `main` as the default branch.
2. In your GitHub repository go to **Settings → Pages → Build and deployment** and set **Source** to **GitHub Actions**.
3. The included `.github/workflows/deploy.yml` workflow builds `dist/` and publishes the app automatically on every push to `main`.

---
© 2026 **MK Tech — MK LineSim**. Eng. Mina Khairat. All rights reserved.
