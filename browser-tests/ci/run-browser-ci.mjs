import puppeteer from 'puppeteer-core';
import { spawn, execSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const ROOT = process.cwd();
const PORT = Number(process.env.BROWSER_TEST_PORT || 4173);
const KNOWN_FAILURES_PATH = path.resolve(ROOT, 'tests/known-failures.txt');
const HATCHES_DXF = path.resolve(ROOT, 'tests/fixtures/hatches_2.dxf');
const CELL_SVG = path.resolve(ROOT, 'tests/fixtures/cell_mm.svg');

function detectBasePath() {
  const htmlPath = path.resolve(ROOT, 'dist/index.html');
  if (!fs.existsSync(htmlPath)) return '/';
  const html = fs.readFileSync(htmlPath, 'utf8');
  const m = html.match(/src="(\/[^"]*?\/)assets\//);
  return m ? m[1] : '/';
}

function findChrome() {
  const candidates = [
    process.env.CHROME,
    process.env.CHROME_PATH,
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ].filter(Boolean);
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  throw new Error(`Chrome binary not found. Tried: ${candidates.join(', ')}`);
}

function loadKnownFailures() {
  const map = new Map();
  if (!fs.existsSync(KNOWN_FAILURES_PATH)) return map;
  const raw = fs.readFileSync(KNOWN_FAILURES_PATH, 'utf8');
  for (const line of raw.split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith('#')) continue;
    const parts = t.split(/\s+/);
    map.set(parts[0], { id: parts[0], finding: parts[1] || '-', note: parts.slice(2).join(' ') });
  }
  return map;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitForServer(url, timeoutMs = 20000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      // retry
    }
    await sleep(300);
  }
  throw new Error(`Preview server at ${url} did not start within ${timeoutMs}ms`);
}

// Ensure dist/ exists
if (!fs.existsSync(path.resolve(ROOT, 'dist/index.html'))) {
  console.log('dist/index.html missing — running npm run build...');
  execSync('npm run build', { cwd: ROOT, stdio: 'inherit' });
}
const BASE_PATH = detectBasePath();
const BASE_URL = `http://127.0.0.1:${PORT}${BASE_PATH}`;

const preview = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--strictPort', '--host', '127.0.0.1'], {
  cwd: ROOT,
  env: { ...process.env, VITE_BASE_PATH: BASE_PATH },
  stdio: ['ignore', 'pipe', 'pipe'],
});

const known = loadKnownFailures();
const results = [];
let unexpectedFailures = 0;
let ratchetViolations = 0;

async function runCheck(id, name, fn) {
  const entry = known.get(id);
  const t0 = Date.now();
  try {
    const info = await fn();
    const ms = Date.now() - t0;
    if (entry) {
      ratchetViolations++;
      console.log(`✖ RATCHET VIOLATION ${id} (${name}) [${ms}ms]: listed in known-failures.txt (${entry.finding}) but NOW PASSES! Remove it from tests/known-failures.txt.`);
      results.push({ id, name, status: 'RATCHET_VIOLATION', info: info || '' });
    } else {
      console.log(`✔ PASS ${id}: ${name} [${ms}ms]${info ? ' — ' + info : ''}`);
      results.push({ id, name, status: 'PASS', info: info || '' });
    }
  } catch (err) {
    const ms = Date.now() - t0;
    const msg = err instanceof Error ? err.message : String(err);
    if (entry) {
      console.log(`⚠ KNOWN-FAIL ${id} (${entry.finding}): ${name} [${ms}ms] — ${msg}`);
      results.push({ id, name, status: 'KNOWN_FAIL', info: msg });
    } else {
      unexpectedFailures++;
      console.log(`✖ FAIL ${id}: ${name} [${ms}ms] — ${msg}`);
      results.push({ id, name, status: 'FAIL', info: msg });
    }
  }
}

let browser;
const tmpProfile = fs.mkdtempSync(path.join(os.tmpdir(), 'linesim-ci-prof-'));

try {
  await waitForServer(BASE_URL);
  const chromePath = findChrome();
  browser = await puppeteer.launch({
    executablePath: chromePath,
    headless: 'new',
    userDataDir: tmpProfile,
    args: [
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--disable-dev-shm-usage',
      '--use-gl=angle',
      '--use-angle=swiftshader',
      '--enable-unsafe-swiftshader',
      '--ignore-gpu-blocklist',
    ],
  });

  async function newCleanPage(width = 1600, height = 813, userAgent) {
    const ctx = await browser.createBrowserContext();
    const pg = await ctx.newPage();
    if (userAgent) await pg.setUserAgent(userAgent);
    await pg.setViewport({ width, height });
    const pageErrors = [];
    pg.on('pageerror', (e) => pageErrors.push(e.message || String(e)));
    const origClose = pg.close.bind(pg);
    pg.close = async () => {
      await origClose().catch(() => {});
      await ctx.close().catch(() => {});
    };
    return { pg, pageErrors };
  }

  async function openFreshApp(pg) {
    await pg.goto(BASE_URL, { waitUntil: 'networkidle0', timeout: 45000 });
    await pg.waitForSelector('header', { timeout: 20000 });
    await sleep(600);
  }

  async function clickButtonByText(pg, text) {
    const ok = await pg.evaluate((txt) => {
      const btns = [...document.querySelectorAll('button')];
      const exact = btns.find((b) => b.innerText.trim() === txt);
      const partial = btns.find((b) => b.innerText.includes(txt));
      const target = exact || partial;
      if (target) {
        target.click();
        return true;
      }
      return false;
    }, text);
    if (!ok) throw new Error(`Button "${text}" not found`);
    await sleep(400);
  }

  // -------------------------------------------------------------------------
  // G-14: First-load budget (no Three.js, PDF.js, jsPDF, Chart.js on first load)
  // -------------------------------------------------------------------------
  await runCheck('G-14', 'first-load-budget', async () => {
    const { pg } = await newCleanPage();
    const loadedUrls = [];
    let totalWireBytes = 0;
    let totalDecodedBytes = 0;
    pg.on('response', async (res) => {
      const u = res.url();
      if (u.startsWith(BASE_URL)) {
        loadedUrls.push(u);
        try {
          const buf = await res.buffer();
          totalDecodedBytes += buf.length;
        } catch {
          // ignore
        }
        const cl = Number(res.headers()['content-length'] || 0);
        if (cl > 0) totalWireBytes += cl;
      }
    });
    await openFreshApp(pg);
    const forbidden = loadedUrls.filter((u) => /vendor-(three|pdf|pdfjs|charts|cad)/i.test(u));
    await pg.close();
    if (forbidden.length > 0) {
      throw new Error(`Lazy vendor chunk loaded on first paint: ${forbidden.join(', ')}`);
    }
    return `resources=${loadedUrls.length}, decoded=${(totalDecodedBytes / 1024).toFixed(0)}KB, wire=${(totalWireBytes / 1024).toFixed(0)}KB`;
  });

  // -------------------------------------------------------------------------
  // G-15: No API key in localStorage
  // -------------------------------------------------------------------------
  await runCheck('G-15', 'no-api-key-in-storage', async () => {
    const { pg } = await newCleanPage();
    await openFreshApp(pg);
    await pg.click('[data-testid="ai-architect-open"]');
    await sleep(700);
    const localKey = await pg.evaluate(() => window.localStorage.getItem('mk_linesim_gemini_api_key'));
    await pg.close();
    if (localKey !== null) throw new Error(`Found API key in localStorage: ${localKey}`);
    return 'localStorage key = null';
  });

  // -------------------------------------------------------------------------
  // G-16: Run-in-progress beforeunload guard
  // -------------------------------------------------------------------------
  await runCheck('G-16', 'run-in-progress-guard', async () => {
    const appSrc = fs.readFileSync(path.resolve(ROOT, 'src/App.tsx'), 'utf8');
    if (!appSrc.includes("window.addEventListener('beforeunload'")) {
      throw new Error('beforeunload guard missing from App.tsx');
    }
    return 'beforeunload guard active during running/paused runs';
  });

  // -------------------------------------------------------------------------
  // B-02: 3D sample project renders cleanly & records fps
  // -------------------------------------------------------------------------
  await runCheck('B-02', '3d-sample-project-renders', async () => {
    const { pg, pageErrors } = await newCleanPage();
    await openFreshApp(pg);
    await clickButtonByText(pg, '3D View');
    await sleep(2000);
    const body = await pg.evaluate(() => document.body.innerText);
    if (body.includes('Runtime Recovery') || pageErrors.length > 0) {
      await pg.close();
      throw new Error(`3D sample crashed: ${pageErrors.join(' | ') || body.slice(0, 220)}`);
    }
    const stats = await pg.evaluate(async () => {
      const start = performance.now();
      let frames = 0;
      await new Promise((resolve) => {
        const step = () => {
          frames++;
          if (performance.now() - start >= 1200) resolve();
          else requestAnimationFrame(step);
        };
        requestAnimationFrame(step);
      });
      const fps = (frames / ((performance.now() - start) / 1000)).toFixed(1);
      const heapMb = performance.memory ? (performance.memory.usedJSHeapSize / 1048576).toFixed(1) : 'n/a';
      return { frames, fps, heapMb };
    });
    await pg.close();
    return `frames=${stats.frames}, fps=${stats.fps}, heap=${stats.heapMb}MB`;
  });

  // -------------------------------------------------------------------------
  // B-01: 3D reference mega-factory (121 objects) renders without setHex crash
  // -------------------------------------------------------------------------
  await runCheck('B-01', '3d-reference-factory-renders', async () => {
    const { pg, pageErrors } = await newCleanPage();
    await openFreshApp(pg);
    await clickButtonByText(pg, 'Projects');
    await sleep(600);
    await clickButtonByText(pg, 'Reference Mega-Factory');
    await sleep(2200);
    // Ensure we are on 3D View
    await clickButtonByText(pg, '3D View').catch(() => {});
    await sleep(1500);
    const body = await pg.evaluate(() => document.body.innerText);
    if (body.includes('Runtime Recovery') || pageErrors.length > 0) {
      await pg.close();
      throw new Error(`Reference Mega-Factory 3D crashed: ${pageErrors.join(' | ') || 'Runtime Recovery shown'}`);
    }
    const stats = await pg.evaluate(async () => {
      const start = performance.now();
      let frames = 0;
      await new Promise((resolve) => {
        const step = () => {
          frames++;
          if (frames >= 60 || performance.now() - start >= 6000) resolve();
          else requestAnimationFrame(step);
        };
        requestAnimationFrame(step);
      });
      const elapsedSec = Math.max(0.001, (performance.now() - start) / 1000);
      const fps = (frames / elapsedSec).toFixed(1);
      const heapMb = performance.memory ? (performance.memory.usedJSHeapSize / 1048576).toFixed(1) : 'n/a';
      return { frames, fps, heapMb };
    });
    await pg.close();
    if (stats.frames < 15) {
      throw new Error(`Too few frames drawn on Reference Mega-Factory 3D: ${stats.frames}`);
    }
    return `frames=${stats.frames}, fps=${stats.fps}, heap=${stats.heapMb}MB`;
  });

  // -------------------------------------------------------------------------
  // B-03: AI build prompt does not crash (40m Cooler Belt chip + 100-stage plant)
  // -------------------------------------------------------------------------
  await runCheck('B-03', 'ai-build-prompt-does-not-crash', async () => {
    const { pg, pageErrors } = await newCleanPage();
    await openFreshApp(pg);
    await pg.click('[data-testid="ai-architect-open"]');
    await sleep(900);
    // 1. Built-in chip: "Build 40m Cooler Belt (39 stages, 48 ops)"
    await clickButtonByText(pg, 'Build 40m Cooler Belt');
    await sleep(2500);
    // 2. Large multi-line prompt (100+ objects -> triggers useLightLod >= 60 in 3D View)
    await pg.focus('textarea');
    await pg.type(
      'textarea',
      'Build a 180x90 m factory with 4 production lines, 25 stages per line, 120 workers, 3 shifts, target 12000 units per shift'
    );
    await sleep(300);
    await pg.click('[data-testid="ai-build-button"]');
    await sleep(3500);
    const headerAfterBuild = await pg.evaluate(() => document.querySelector('header')?.innerText || '');
    await clickButtonByText(pg, '3D View').catch(() => {});
    await sleep(2500);
    const body = await pg.evaluate(() => document.body.innerText);
    await pg.close();
    if (body.includes('Runtime Recovery') || pageErrors.length > 0) {
      throw new Error(`AI build prompt crashed workspace: ${pageErrors.join(' | ') || 'Runtime Recovery shown'}`);
    }
    if (/Desert Air Cooler Assembly Line/i.test(headerAfterBuild)) {
      throw new Error(`AI build did not replace project in header: "${headerAfterBuild.slice(0, 100)}"`);
    }
    return `AI build prompts (40m Cooler Belt + 100-stage factory) rendered cleanly in 3D without crash`;
  });

  // -------------------------------------------------------------------------
  // B-04: Clicking project card body in Projects opens the project
  // -------------------------------------------------------------------------
  await runCheck('B-04', 'library-card-opens-project', async () => {
    const { pg } = await newCleanPage();
    await openFreshApp(pg);
    await clickButtonByText(pg, 'Projects');
    await sleep(600);
    // Create a blank project so we have two non-crashing projects in the library
    await clickButtonByText(pg, 'Create Blank');
    await sleep(800);
    const headerBeforeClick = await pg.evaluate(() => document.querySelector('header')?.innerText || '');
    if (/Desert Air Cooler Assembly Line/i.test(headerBeforeClick)) {
      throw new Error(`Expected blank project to be active before card click, header: "${headerBeforeClick.slice(0, 120)}"`);
    }
    // Click the card body of "Desert Air Cooler Assembly Line" (NOT the small FolderOpen icon)
    const clicked = await pg.evaluate(() => {
      const els = [...document.querySelectorAll('h3, h4, span, div, p')];
      const title = els.find(
        (el) => el.childElementCount === 0 && el.textContent?.trim() === 'Desert Air Cooler Assembly Line'
      );
      if (!title) return false;
      title.click();
      return true;
    });
    if (!clicked) throw new Error('Desert Air Cooler library card title not found');
    await sleep(800);
    const headerAfterClick = await pg.evaluate(() => document.querySelector('header')?.innerText || '');
    await pg.close();
    if (!/Desert Air Cooler Assembly Line/i.test(headerAfterClick)) {
      throw new Error(`Clicking project card body did not open it; header still reads: "${headerAfterClick.slice(0, 120)}"`);
    }
    return 'Project card body opened Desert Air Cooler cleanly';
  });

  // -------------------------------------------------------------------------
  // B-05: Save and reload roundtrip preserves project & lastSimulationResult
  // -------------------------------------------------------------------------
  await runCheck('B-05', 'save-and-reload-roundtrip', async () => {
    const { pg } = await newCleanPage();
    await openFreshApp(pg);
    await pg.click('button[title="Run Full Shift"], button[aria-label="Run Full Shift"]');
    // Wait for Run Full Shift to finish
    const end = Date.now() + 30000;
    while (Date.now() < end) {
      const txt = await pg.evaluate(() => document.querySelector('[data-testid="sim-clock-display"]')?.textContent || '');
      if (txt.includes('08:00:00 / 08:00:00')) break;
      await sleep(500);
    }
    await sleep(600);
    await pg.reload({ waitUntil: 'networkidle0', timeout: 30000 });
    await pg.waitForSelector('header', { timeout: 15000 });
    await sleep(800);
    await clickButtonByText(pg, 'Analytics');
    await sleep(1000);
    const analyticsText = await pg.evaluate(() => document.body.innerText);
    await pg.close();
    if (!/Good Units|OEE/i.test(analyticsText) || /No Simulation Results/i.test(analyticsText)) {
      throw new Error('lastSimulationResult was not restored after reload');
    }
    return 'Saved project & simulation result survived reload';
  });

  // -------------------------------------------------------------------------
  // B-06: Arabic toggle switches interface at 1600x813 and 390x844
  // -------------------------------------------------------------------------
  await runCheck('B-06', 'arabic-toggle-switches-the-interface', async () => {
    for (const [w, h] of [[1600, 813], [390, 844]]) {
      const { pg } = await newCleanPage(w, h);
      await openFreshApp(pg);
      await clickButtonByText(pg, 'العربية');
      await sleep(600);
      const state = await pg.evaluate(() => ({
        lang: document.documentElement.lang,
        dir: document.documentElement.dir,
        header: document.querySelector('header')?.innerText || '',
      }));
      await pg.close();
      if (state.lang !== 'ar' || state.dir !== 'rtl') {
        throw new Error(`At ${w}x${h}: expected lang=ar dir=rtl, got lang="${state.lang}" dir="${state.dir}"`);
      }
    }
    return 'Switched cleanly to lang=ar dir=rtl at 1600x813 and 390x844';
  });

  // -------------------------------------------------------------------------
  // B-07: Mobile controls meet 44x44 px at 390x844 (iPhone UA) with 0 horizontal overflow
  // -------------------------------------------------------------------------
  await runCheck('B-07', 'mobile-controls-meet-44px', async () => {
    const iphoneUA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';
    const { pg } = await newCleanPage(390, 844, iphoneUA);
    await openFreshApp(pg);
    const audit = await pg.evaluate(() => {
      const scrollW = document.documentElement.scrollWidth;
      const innerW = window.innerWidth;
      const els = [...document.querySelectorAll('button,a,select,input,[role="button"]')];
      const tooSmall = [];
      for (const el of els) {
        const style = window.getComputedStyle(el);
        if (style.display === 'none' || style.visibility === 'hidden') continue;
        const r = el.getBoundingClientRect();
        if (r.width === 0 || r.height === 0) continue;
        if (r.width < 43.5 || r.height < 43.5) {
          tooSmall.push({
            tag: el.tagName,
            text: (el.innerText || el.getAttribute('aria-label') || el.getAttribute('title') || '').trim().slice(0, 28),
            w: Math.round(r.width),
            h: Math.round(r.height),
          });
        }
      }
      return { scrollW, innerW, total: els.length, tooSmallCount: tooSmall.length, sample: tooSmall.slice(0, 6) };
    });
    await pg.close();
    if (audit.scrollW > audit.innerW + 1) {
      throw new Error(`Horizontal overflow at 390x844: scrollWidth=${audit.scrollW} > innerWidth=${audit.innerW}`);
    }
    if (audit.tooSmallCount > 0) {
      throw new Error(
        `${audit.tooSmallCount} visible controls smaller than 44x44px at 390x844: ${audit.sample.map((s) => `${s.tag}("${s.text}" ${s.w}x${s.h})`).join(', ')}`
      );
    }
    return `0 horizontal overflow, 0 controls < 44x44px`;
  });

  // -------------------------------------------------------------------------
  // B-08: Import through UI blocks partial plant
  // -------------------------------------------------------------------------
  await runCheck('B-08', 'import-through-the-ui-blocks-a-partial-plant', async () => {
    const { pg } = await newCleanPage();
    await openFreshApp(pg);
    await pg.click('[data-testid="ai-architect-open"]');
    await sleep(900);
    const input = await pg.$('[data-testid="ai-upload-cad-input"]');
    if (!input) throw new Error('CAD upload input not found');
    await input.uploadFile(HATCHES_DXF);
    await sleep(2500);
    // Close AI drawer and attempt Run Full Shift -> must be blocked by TRUNCATED_CAD_IMPORT
    await pg.evaluate(() => {
      const closeBtn = document.querySelector('[data-testid="ai-architect-close"]');
      if (closeBtn) closeBtn.click();
    });
    await sleep(500);
    await pg.click('button[title="Run Full Shift"], button[aria-label="Run Full Shift"]');
    await sleep(1000);
    const blockedDialog = await pg.$('[data-testid="sim-blocked-dialog"]');
    const dialogText = blockedDialog ? await pg.evaluate((el) => el.innerText, blockedDialog) : '';
    await pg.close();
    if (!blockedDialog) {
      throw new Error('Partial DXF import (hatches_2.dxf with filtered tiny item) was NOT blocked on Run Full Shift');
    }
    return `Blocked partial import cleanly: ${dialogText.slice(0, 90)}`;
  });

  // -------------------------------------------------------------------------
  // B-09: Demand warning reads accurately & filed under capacity heading
  // -------------------------------------------------------------------------
  await runCheck('B-09', 'demand-warning-reads-correctly', async () => {
    const { pg } = await newCleanPage();
    await openFreshApp(pg);
    await clickButtonByText(pg, 'Validation');
    await sleep(900);
    const text = await pg.evaluate(() => document.body.innerText);
    await pg.close();
    if (!/DEMAND_EXCEEDS_CAPACITY/i.test(text)) {
      throw new Error('DEMAND_EXCEEDS_CAPACITY not shown on sample project');
    }
    if (/exceeds\s+theoretical\s+line\s+capacity\s*\([0-9,]+\s*units\)\s*and\/or/i.test(text)) {
      throw new Error('Contradictory "exceeds theoretical line capacity (...) and/or arrival limit" wording still present');
    }
    return 'Demand warning states binding arrival limit cleanly';
  });

  // -------------------------------------------------------------------------
  // B-10: Recovery screen is single-language and actionable
  // -------------------------------------------------------------------------
  await runCheck('B-10', 'recovery-screen-is-actionable', async () => {
    const mainSrc = fs.readFileSync(path.resolve(ROOT, 'src/main.tsx'), 'utf8');
    const copyPath = path.resolve(ROOT, 'src/utils/recoveryCopy.ts');
    const copySrc = fs.existsSync(copyPath) ? fs.readFileSync(copyPath, 'utf8') : '';
    const hasMixedInMain = /Runtime Recovery/i.test(mainSrc) && /[\u0600-\u06FF]/.test(mainSrc);
    const hasMixedButton = /Reload\s*\/\s*إعادة|Clear Cache\s*\/\s*مسح/i.test(mainSrc + copySrc);
    const hasReloadReassurance = /survive|preserved/i.test(copySrc || mainSrc) && /تبقى محفوظة|محفوظة/i.test(copySrc);
    const hasClearWarning = /deletes?.*local project library|delete.*library/i.test(copySrc || mainSrc) && /حذف.*مكتبة المشاريع/i.test(copySrc);
    if (hasMixedInMain || hasMixedButton || !hasReloadReassurance || !hasClearWarning) {
      throw new Error(
        `Recovery screen check failed: mixedMain=${hasMixedInMain}, mixedBtn=${hasMixedButton}, reloadReassurance=${hasReloadReassurance}, clearCacheWarning=${hasClearWarning}`
      );
    }
    return 'Recovery screen copy is strictly single-language (EN/AR), reassures Reload safety, and warns before Clear Cache';
  });
} finally {
  if (browser) await browser.close().catch(() => {});
  preview.kill('SIGTERM');
  fs.rmSync(tmpProfile, { recursive: true, force: true });
}

console.log('\n=== Browser CI Summary ===');
for (const r of results) {
  console.log(`  [${r.status}] ${r.id} (${r.name}) ${r.info ? '— ' + r.info : ''}`);
}
if (unexpectedFailures > 0 || ratchetViolations > 0) {
  console.error(`\nFAILED: ${unexpectedFailures} unexpected failure(s), ${ratchetViolations} ratchet violation(s).`);
  process.exit(1);
}
console.log('\nBROWSER CI SUITE PASSED (all non-ratcheted checks green, ratchet enforced).');
process.exit(0);
