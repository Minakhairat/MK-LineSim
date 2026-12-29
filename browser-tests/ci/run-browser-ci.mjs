import puppeteer from 'puppeteer-core';
import { spawn, execSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const ROOT = process.cwd();
const PORT = Number(process.env.BROWSER_TEST_PORT || 4173);
const KNOWN_FAILURES_PATH = path.resolve(ROOT, 'tests/known-failures.txt');
const HATCHES_DXF = path.resolve(ROOT, 'tests/fixtures/hatches_2.dxf');
const SAMPLE_DWG = path.resolve(ROOT, 'tests/fixtures/sample_2000.dwg');
const PLANT_PDF = path.resolve(ROOT, 'tests/fixtures/plant_floorplan.pdf');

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
      const exact = btns.find((b) => b.innerText.trim() === txt && !b.disabled);
      const partial = btns.find((b) => b.innerText.includes(txt) && !b.disabled);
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

  async function waitForFullShiftDone(pg, timeoutMs = 30000) {
    const end = Date.now() + timeoutMs;
    while (Date.now() < end) {
      const txt = await pg.evaluate(() => document.querySelector('[data-testid="sim-clock-display"]')?.textContent || '');
      if (txt.includes('08:00:00 / 08:00:00')) return true;
      await sleep(400);
    }
    return false;
  }

  // -------------------------------------------------------------------------
  // G-14: First-load budget (CDP real wire bytes + decoded budget + no lazy vendor chunks)
  // -------------------------------------------------------------------------
  await runCheck('G-14', 'first-load-budget', async () => {
    const { pg } = await newCleanPage();
    const cdp = await pg.createCDPSession();
    await cdp.send('Network.enable');

    const reqUrlById = new Map();
    const compressedIds = new Set();
    let totalWireBytes = 0;
    const loadedUrls = [];
    let totalDecodedBytes = 0;

    cdp.on('Network.requestWillBeSent', (ev) => {
      if (ev.request?.url) reqUrlById.set(ev.requestId, ev.request.url);
    });
    cdp.on('Network.responseReceived', (ev) => {
      const enc = (ev.response?.headers?.['content-encoding'] || ev.response?.headers?.['Content-Encoding'] || '').toLowerCase();
      if (enc.includes('gzip') || enc.includes('br') || enc.includes('deflate')) {
        compressedIds.add(ev.requestId);
      }
    });
    cdp.on('Network.loadingFinished', (ev) => {
      const u = reqUrlById.get(ev.requestId) || '';
      if (u.startsWith(BASE_URL)) {
        totalWireBytes += Number(ev.encodedDataLength || 0);
      }
    });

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
      }
    });

    await openFreshApp(pg);
    await cdp.detach().catch(() => {});
    const forbidden = loadedUrls.filter((u) => /vendor-(three|pdf|pdfjs|charts|cad)/i.test(u));
    await pg.close();

    if (forbidden.length > 0) {
      throw new Error(`Lazy vendor chunk loaded on first paint: ${forbidden.join(', ')}`);
    }
    if (loadedUrls.length === 0 || loadedUrls.length > 25) {
      throw new Error(`Unexpected first-load resource count: ${loadedUrls.length} (expected 1..25)`);
    }
    const decodedKb = totalDecodedBytes / 1024;
    const wireKb = totalWireBytes / 1024;
    if (decodedKb < 100 || decodedKb > 1800) {
      throw new Error(`Decoded first-load bundle out of budget: ${decodedKb.toFixed(0)}KB (expected 100..1800KB)`);
    }
    const isCompressed = compressedIds.size > 0;
    const wireBudgetKb = isCompressed ? 550 : 1850;
    if (wireKb < 50 || wireKb > wireBudgetKb) {
      throw new Error(`Wire bytes out of budget: ${wireKb.toFixed(0)}KB (expected 50..${wireBudgetKb}KB, compressed=${isCompressed})`);
    }
    return `resources=${loadedUrls.length}, decoded=${decodedKb.toFixed(0)}KB, wire=${wireKb.toFixed(0)}KB`;
  });

  // -------------------------------------------------------------------------
  // G-15: No API key in localStorage; sessionStorage empty when no key entered
  // -------------------------------------------------------------------------
  await runCheck('G-15', 'no-api-key-in-storage', async () => {
    const { pg } = await newCleanPage();
    await openFreshApp(pg);
    await pg.click('[data-testid="ai-architect-open"]');
    await sleep(700);
    const initialStorage = await pg.evaluate(() => ({
      localKey: window.localStorage.getItem('mk_linesim_gemini_api_key'),
      sessionLen: window.sessionStorage.length,
    }));
    if (initialStorage.localKey !== null) {
      await pg.close();
      throw new Error(`Found API key in localStorage before input: ${initialStorage.localKey}`);
    }
    if (initialStorage.sessionLen !== 0) {
      await pg.close();
      throw new Error(`Expected empty sessionStorage when no key entered, got length=${initialStorage.sessionLen}`);
    }
    // Switch to Gemini tab, type a dummy key, verify it STILL never lands in localStorage
    const geminiBtn = await pg.$('[data-testid="ai-mode-gemini"]');
    if (geminiBtn) {
      await geminiBtn.click();
      await sleep(300);
      const keyInput = await pg.$('[data-testid="ai-gemini-key-input"]');
      if (keyInput) {
        await keyInput.type('AIzaSyTestKeyNeverPersistToLocalStorage');
        await sleep(300);
      }
    }
    const localAfterType = await pg.evaluate(() => window.localStorage.getItem('mk_linesim_gemini_api_key'));
    await pg.close();
    if (localAfterType !== null) {
      throw new Error(`API key leaked into localStorage after typing: ${localAfterType}`);
    }
    return 'localStorage key=null (before & after key entry), sessionStorage empty when unused';
  });

  // -------------------------------------------------------------------------
  // G-16: Run-in-progress beforeunload guard (LIVE browser event test, not regex)
  // -------------------------------------------------------------------------
  await runCheck('G-16', 'run-in-progress-guard', async () => {
    const { pg } = await newCleanPage();
    await openFreshApp(pg);

    const checkBeforeUnload = async () =>
      pg.evaluate(() => {
        const ev = new Event('beforeunload', { cancelable: true });
        window.dispatchEvent(ev);
        return ev.defaultPrevented;
      });

    const preventedWhileIdle = await checkBeforeUnload();
    if (preventedWhileIdle) {
      await pg.close();
      throw new Error('beforeunload should NOT block navigation while simulation is idle');
    }

    // Start live playback simulation
    await clickButtonByText(pg, 'Start');
    await sleep(300);
    const preventedWhileRunning = await checkBeforeUnload();
    if (!preventedWhileRunning) {
      await pg.close();
      throw new Error('beforeunload guard did NOT prevent navigation while simulation was running');
    }

    // Stop simulation and verify guard disarms
    await pg.click('button[title="Stop"], button[aria-label="Stop"]');
    await sleep(300);
    const preventedAfterStop = await checkBeforeUnload();
    await pg.close();
    if (preventedAfterStop) {
      throw new Error('beforeunload guard stayed armed after simulation stopped');
    }
    return 'beforeunload live-verified: idle=false, running=true, stopped=false';
  });

  // -------------------------------------------------------------------------
  // B-02: 3D sample project renders cleanly with >= 15 real animation frames
  // -------------------------------------------------------------------------
  await runCheck('B-02', '3d-sample-project-renders', async () => {
    const { pg, pageErrors } = await newCleanPage();
    await openFreshApp(pg);
    await clickButtonByText(pg, '3D View');
    await sleep(1800);
    const body = await pg.evaluate(() => document.body.innerText);
    if (body.includes('Runtime Recovery') || pageErrors.length > 0) {
      await pg.close();
      throw new Error(`3D sample crashed: ${pageErrors.join(' | ') || body.slice(0, 220)}`);
    }
    const canvasInfo = await pg.evaluate(() => {
      const c = document.querySelector('canvas');
      if (!c) return null;
      const r = c.getBoundingClientRect();
      return { w: Math.round(r.width), h: Math.round(r.height) };
    });
    if (!canvasInfo || canvasInfo.w < 200 || canvasInfo.h < 200) {
      await pg.close();
      throw new Error(`3D canvas missing or collapsed: ${JSON.stringify(canvasInfo)}`);
    }
    const stats = await pg.evaluate(async () => {
      const start = performance.now();
      let frames = 0;
      await new Promise((resolve) => {
        const step = () => {
          frames++;
          if (frames >= 30 || performance.now() - start >= 4500) resolve();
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
      throw new Error(`Too few frames drawn on 3D sample (expected >= 15, got ${stats.frames} at ${stats.fps} fps)`);
    }
    return `canvas=${canvasInfo.w}x${canvasInfo.h}, frames=${stats.frames}, fps=${stats.fps}, heap=${stats.heapMb}MB`;
  });

  // -------------------------------------------------------------------------
  // B-01: 3D reference mega-factory (121 objects) draws >= 60 frames without crash
  // -------------------------------------------------------------------------
  await runCheck('B-01', '3d-reference-factory-renders', async () => {
    const { pg, pageErrors } = await newCleanPage();
    await openFreshApp(pg);
    await clickButtonByText(pg, 'Projects');
    await sleep(600);
    await clickButtonByText(pg, 'Reference Mega-Factory');
    await sleep(2200);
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
          if (frames >= 60 || performance.now() - start >= 12000) resolve();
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
    if (stats.frames < 60) {
      throw new Error(`Expected >= 60 frames drawn on Reference Mega-Factory 3D, got ${stats.frames} (${stats.fps} fps)`);
    }
    return `frames=${stats.frames}, fps=${stats.fps}, heap=${stats.heapMb}MB`;
  });

  // -------------------------------------------------------------------------
  // B-03: AI build prompts (chip + 100-stage EN + Arabic) build cleanly & render 3D
  // -------------------------------------------------------------------------
  await runCheck('B-03', 'ai-build-prompt-does-not-crash', async () => {
    const { pg, pageErrors } = await newCleanPage();
    await openFreshApp(pg);
    await pg.click('[data-testid="ai-architect-open"]');
    await sleep(900);

    const waitForAiIdle = async (timeoutMs = 20000) => {
      const end = Date.now() + timeoutMs;
      while (Date.now() < end) {
        const busy = await pg.evaluate(() => Boolean(document.querySelector('[data-testid="ai-upload-cad-btn"]')?.disabled));
        if (!busy) return;
        await sleep(250);
      }
      throw new Error('AI Architect stayed busy past timeout');
    };

    const sendPromptAndWaitCard = async (text) => {
      await waitForAiIdle();
      const prevCount = await pg.evaluate(() => document.querySelectorAll('[data-testid="ai-build-result"]').length);
      await pg.evaluate(() => {
        const ta = document.querySelector('[data-testid="ai-prompt-input"], textarea');
        if (ta) {
          ta.focus();
          ta.select();
        }
      });
      await pg.keyboard.press('Backspace');
      await pg.type('[data-testid="ai-prompt-input"], textarea', text);
      await sleep(200);
      await pg.click('[data-testid="ai-build-button"]');
      await sleep(300);
      await waitForAiIdle(60000);
      await sleep(300);
      return pg.evaluate((prev) => {
        const cards = [...document.querySelectorAll('[data-testid="ai-build-result"]')];
        return { count: cards.length, grew: cards.length > prev, text: cards.length ? cards[cards.length - 1].innerText : '' };
      }, prevCount);
    };

    // 1. Built-in chip: "Build 40m Cooler Belt (39 stages, 48 ops)"
    await clickButtonByText(pg, 'Build 40m Cooler Belt');
    await sleep(300);
    await waitForAiIdle(40000);

    // 2. Large multi-line English prompt
    const enRes = await sendPromptAndWaitCard(
      'Build a 180x90 m factory with 4 production lines, 25 stages per line, 120 workers, 3 shifts, target 12000 units per shift'
    );
    const mEn = enRes.text.match(/(\d+)\s*(?:machines|stages|ماكينة|مرحلة)/i);
    const enStageCount = mEn ? Number(mEn[1]) : 0;
    if (!enRes.grew || enStageCount < 50) {
      await pg.close();
      throw new Error(`English multi-line prompt built too few stages (${enStageCount}, grew=${enRes.grew}): "${enRes.text.slice(0, 140)}"`);
    }

    // 3. Large 100-stage Arabic prompt
    const arRes = await sendPromptAndWaitCard(
      'مصنع 180 في 90 متر، 4 خطوط إنتاج، 25 مرحلة لكل خط، 120 عامل، 3 ورديات، المستهدف 12000 وحدة في الوردية'
    );
    const mAr = arRes.text.match(/(\d+)\s*(?:machines|stages|ماكينة|مرحلة)/i);
    const arStageCount = mAr ? Number(mAr[1]) : 0;
    if (!arRes.grew || arStageCount < 90) {
      await pg.close();
      throw new Error(`Arabic 100-stage prompt built too few stages (${arStageCount}, grew=${arRes.grew}): "${arRes.text.slice(0, 140)}"`);
    }

    const headerAfterBuild = await pg.evaluate(() => document.querySelector('header')?.innerText || '');
    await pg.evaluate(() => {
      const closeBtn = document.querySelector('[data-testid="ai-architect-close"]');
      if (closeBtn) closeBtn.click();
    });
    await sleep(400);
    await clickButtonByText(pg, '3D View').catch(() => {});
    await sleep(2200);
    const body = await pg.evaluate(() => document.body.innerText);
    await pg.close();
    if (body.includes('Runtime Recovery') || pageErrors.length > 0) {
      throw new Error(`AI build prompt crashed workspace: ${pageErrors.join(' | ') || 'Runtime Recovery shown'}`);
    }
    if (/Desert Air Cooler Assembly Line/i.test(headerAfterBuild)) {
      throw new Error(`AI build did not replace project in header: "${headerAfterBuild.slice(0, 100)}"`);
    }
    return `3 prompts (40m chip + EN[${enStageCount} stages] + AR[${arStageCount} stages]) rendered in 3D cleanly`;
  });

  // -------------------------------------------------------------------------
  // B-04: Clicking TWO different project card bodies via real mouse opens each
  // -------------------------------------------------------------------------
  await runCheck('B-04', 'library-card-opens-project', async () => {
    const { pg, pageErrors } = await newCleanPage();
    await openFreshApp(pg);
    await clickButtonByText(pg, 'Projects');
    await sleep(600);
    // Create Blank + capture its exact title, then open Reference Mega-Factory so 3 distinct projects exist
    await clickButtonByText(pg, 'Create Blank');
    await sleep(800);
    const blankTitle = await pg.evaluate(() => {
      const visibleCards = [...document.querySelectorAll('[data-testid^="project-card-"]')].filter((el) => {
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0;
      });
      const active = visibleCards.find((c) => c.className.includes('border-red-600'));
      return active?.querySelector('.font-semibold')?.textContent?.trim() || '';
    });
    if (!blankTitle) {
      await pg.close();
      throw new Error('Could not read active blank project title after Create Blank');
    }
    await clickButtonByText(pg, 'Reference Mega-Factory');
    await sleep(2200);

    const clickCardByName = async (targetName) => {
      const visibleCardCount = await pg.evaluate(() =>
        [...document.querySelectorAll('[data-testid^="project-card-"]')].filter((el) => {
          const r = el.getBoundingClientRect();
          return r.width > 0 && r.height > 0;
        }).length
      );
      if (visibleCardCount === 0) {
        await clickButtonByText(pg, 'Projects');
        await sleep(500);
      }
      // App.tsx mounts ProjectsModule in both mobile drawer (hidden on desktop) and desktop sidebar:
      // scroll and click the VISIBLE card body using real Puppeteer mouse coordinates.
      const box = await pg.evaluate((name) => {
        const visibleCards = [...document.querySelectorAll('[data-testid^="project-card-"]')].filter((el) => {
          const r = el.getBoundingClientRect();
          return r.width > 0 && r.height > 0;
        });
        const card = visibleCards.find((c) => c.innerText.includes(name));
        if (!card) return null;
        card.scrollIntoView({ block: 'center', inline: 'nearest' });
        const r = card.getBoundingClientRect();
        return { x: r.left + r.width * 0.35, y: r.top + r.height * 0.5 };
      }, targetName);
      if (!box) throw new Error(`Visible project card matching "${targetName}" not found`);
      await sleep(200);
      await pg.mouse.click(box.x, box.y);
      await sleep(1000);
      const header = await pg.evaluate(() => document.querySelector('header')?.innerText || '');
      const hasWorkspace = await pg.evaluate(() => Boolean(document.querySelector('svg, canvas')));
      return { header, hasWorkspace };
    };

    const first = await clickCardByName('Desert Air Cooler Assembly Line');
    if (!/Desert Air Cooler Assembly Line/i.test(first.header) || !first.hasWorkspace) {
      await pg.close();
      throw new Error(`First card click failed: header="${first.header.slice(0, 80)}", workspace=${first.hasWorkspace}`);
    }

    const second = await clickCardByName(blankTitle);
    await pg.close();
    if (!second.header.includes(blankTitle) || !second.hasWorkspace || pageErrors.length > 0) {
      throw new Error(`Second card click failed: expected "${blankTitle}", header="${second.header.slice(0, 80)}", workspace=${second.hasWorkspace}, errs=${pageErrors.join('|')}`);
    }
    return `Real mouse click on 2 different project card bodies ("Desert Air Cooler" & "${blankTitle}") opened both cleanly`;
  });

  // -------------------------------------------------------------------------
  // B-05: Save and reload roundtrip preserves exact KPI figure & library count
  // -------------------------------------------------------------------------
  await runCheck('B-05', 'save-and-reload-roundtrip', async () => {
    const { pg } = await newCleanPage();
    await openFreshApp(pg);
    await pg.click('button[title="Run Full Shift"], button[aria-label="Run Full Shift"]');
    const done = await waitForFullShiftDone(pg, 30000);
    if (!done) {
      await pg.close();
      throw new Error('Run Full Shift did not complete within 30s');
    }
    await sleep(600);
    await clickButtonByText(pg, 'Analytics');
    await sleep(900);
    const extractGoodUnits = () =>
      pg.evaluate(() => {
        // Find the KPI card whose label starts with "Good Units" and read its bold numeric value sibling
        const labels = [...document.querySelectorAll('div, span, p')].filter(
          (el) => el.childElementCount === 0 && /^Good Units(\s*\(|$)/i.test((el.textContent || '').trim())
        );
        for (const lbl of labels) {
          const card = lbl.parentElement;
          if (!card) continue;
          const m = card.innerText.match(/Good Units[^\n]*\n\s*(\d[\d.,]*(?:\s*±\s*[\d.]+)?)/i);
          if (m) return m[1].trim();
        }
        return null;
      });
    const goodBefore = await extractGoodUnits();
    const numericGood = goodBefore ? Number(goodBefore.split(/\s/)[0].replace(/,/g, '')) : 0;
    if (!goodBefore || numericGood < 200) {
      await pg.close();
      throw new Error(`Could not capture realistic Good Units (>=200) before reload: "${goodBefore}"`);
    }

    await clickButtonByText(pg, 'Projects');
    await sleep(500);
    const countBefore = await pg.evaluate(() => document.querySelectorAll('[data-testid^="project-card-"]').length);

    await pg.reload({ waitUntil: 'networkidle0', timeout: 30000 });
    await pg.waitForSelector('header', { timeout: 15000 });
    await sleep(800);

    await clickButtonByText(pg, 'Projects');
    await sleep(500);
    const countAfter = await pg.evaluate(() => document.querySelectorAll('[data-testid^="project-card-"]').length);

    await clickButtonByText(pg, 'Analytics');
    await sleep(900);
    const goodAfter = await extractGoodUnits();
    await pg.close();

    if (countAfter !== countBefore || countAfter < 1) {
      throw new Error(`Project library count changed across reload: before=${countBefore}, after=${countAfter}`);
    }
    if (goodAfter !== goodBefore) {
      throw new Error(`Good Units KPI did not survive reload verbatim: before=${goodBefore}, after=${goodAfter}`);
    }
    return `Good Units="${goodAfter}" and library count=${countAfter} survived reload verbatim`;
  });

  // -------------------------------------------------------------------------
  // B-06: Arabic toggle renders Arabic text in header & nav at 1600x813 and 390x844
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
        headerText: document.querySelector('header')?.innerText || '',
        headerAria: [...document.querySelectorAll('header [aria-label], header [title]')]
          .map((el) => `${el.getAttribute('aria-label') || ''} ${el.getAttribute('title') || ''}`)
          .join(' '),
        navText: [...document.querySelectorAll('nav, aside')].map((el) => el.innerText).join(' '),
        mainText: document.querySelector('main')?.innerText || '',
      }));
      await pg.close();
      const hasArHeaderText = /[\u0600-\u06FF]/.test(state.headerText);
      const hasArHeaderAria = /[\u0600-\u06FF]/.test(state.headerAria);
      const hasArNav = /[\u0600-\u06FF]/.test(state.navText);
      const hasArMain = /[\u0600-\u06FF]/.test(state.mainText);
      const headerOk = w >= 768 ? hasArHeaderText : hasArHeaderAria || hasArHeaderText;
      if (state.lang !== 'ar' || state.dir !== 'rtl' || !headerOk || !hasArNav || !hasArMain) {
        throw new Error(
          `At ${w}x${h}: lang="${state.lang}", dir="${state.dir}", headerText=${hasArHeaderText}, headerAria=${hasArHeaderAria}, nav=${hasArNav}, main=${hasArMain}`
        );
      }
    }
    return 'lang=ar, dir=rtl, Arabic text verified in header, nav & main at 1600x813 and 390x844';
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
  // B-08: UI uploads DWG + PDF + DXF -> partial blocked -> written acceptance -> flagged label
  // -------------------------------------------------------------------------
  await runCheck('B-08', 'import-through-the-ui-blocks-a-partial-plant', async () => {
    const { pg } = await newCleanPage();
    await openFreshApp(pg);
    await pg.click('[data-testid="ai-architect-open"]');
    await sleep(800);

    const waitForCadIdle = async (timeoutMs = 20000) => {
      const end = Date.now() + timeoutMs;
      while (Date.now() < end) {
        const busy = await pg.evaluate(() => Boolean(document.querySelector('[data-testid="ai-upload-cad-btn"]')?.disabled));
        if (!busy) return;
        await sleep(250);
      }
      throw new Error('CAD importer stayed busy past timeout');
    };

    const uploadAndReadReply = async (filePath) => {
      await waitForCadIdle();
      const prevCount = await pg.evaluate(() => document.querySelectorAll('[data-testid="ai-build-result"]').length);
      const input = await pg.$('[data-testid="ai-upload-cad-input"]');
      if (!input) throw new Error('CAD upload input not found');
      await input.uploadFile(filePath);
      await sleep(300);
      await waitForCadIdle(25000);
      await sleep(300);
      return pg.evaluate((prev) => {
        const cards = [...document.querySelectorAll('[data-testid="ai-build-result"]')];
        const modal = document.querySelector('[data-testid="ai-architect-modal"]');
        return {
          grew: cards.length > prev,
          cardText: cards.length ? cards[cards.length - 1].innerText : '',
          tailText: modal ? modal.innerText.slice(-500) : '',
        };
      }, prevCount);
    };

    // 1. Real AutoCAD 2000 binary DWG
    const dwgRes = await uploadAndReadReply(SAMPLE_DWG);
    if (!dwgRes.grew || !/\d+\s*(?:machines|stages)/i.test(dwgRes.cardText + dwgRes.tailText)) {
      await pg.close();
      throw new Error(`DWG upload did not produce build card (grew=${dwgRes.grew}): "${dwgRes.tailText.slice(0, 220)}"`);
    }

    // 2. Real vector PDF floorplan
    const pdfRes = await uploadAndReadReply(PLANT_PDF);
    if (!pdfRes.grew || !/\d+\s*(?:machines|stages)/i.test(pdfRes.cardText + pdfRes.tailText)) {
      await pg.close();
      throw new Error(`PDF upload did not produce build card (grew=${pdfRes.grew}): "${pdfRes.tailText.slice(0, 220)}"`);
    }

    // 3. Partial DXF (hatches_2.dxf) -> must block Run Full Shift until accepted in writing
    const dxfRes = await uploadAndReadReply(HATCHES_DXF);
    if (!dxfRes.grew || !/\d+\s*(?:machines|stages)/i.test(dxfRes.cardText + dxfRes.tailText)) {
      await pg.close();
      throw new Error(`DXF upload did not produce build card (grew=${dxfRes.grew}): "${dxfRes.tailText.slice(0, 220)}"`);
    }

    await pg.evaluate(() => {
      const closeBtn = document.querySelector('[data-testid="ai-architect-close"]');
      if (closeBtn) closeBtn.click();
    });
    await sleep(500);

    await pg.click('button[title="Run Full Shift"], button[aria-label="Run Full Shift"]');
    await sleep(1000);
    const blockedDialog = await pg.$('[data-testid="sim-blocked-dialog"]');
    const dialogText = blockedDialog ? await pg.evaluate((el) => el.innerText, blockedDialog) : '';
    if (!blockedDialog) {
      await pg.close();
      throw new Error(`Partial DXF import (hatches_2.dxf) was NOT blocked on Run Full Shift. Card="${dxfRes.cardText.slice(0, 140)}"`);
    }

    // Click "Open Validation" inside the blocked dialog, accept partial import in writing, then run!
    await clickButtonByText(pg, 'Open Validation');
    await sleep(700);
    await clickButtonByText(pg, 'Accept Partial Import in Writing');
    await sleep(700);

    await pg.click('button[title="Run Full Shift"], button[aria-label="Run Full Shift"]');
    const done = await waitForFullShiftDone(pg, 30000);
    if (!done) {
      await pg.close();
      throw new Error('Run Full Shift failed to finish after written partial-import acceptance');
    }
    await sleep(600);
    await clickButtonByText(pg, 'Analytics');
    await sleep(900);
    const analyticsText = await pg.evaluate(() => document.body.innerText);
    await pg.close();

    if (!/Demonstration on flagged geometry|Accepted partial import drops/i.test(analyticsText)) {
      throw new Error('Analytics did NOT label post-acceptance run as "Demonstration on flagged geometry"');
    }
    return `DWG+PDF+DXF uploaded; blocked (${dialogText.slice(0, 45).replace(/\s+/g, ' ')}) -> accepted in writing -> flagged label verified`;
  });

  // -------------------------------------------------------------------------
  // B-09: Demand warning reads accurately & NOT under layout-geometry heading
  // -------------------------------------------------------------------------
  await runCheck('B-09', 'demand-warning-reads-correctly', async () => {
    const { pg } = await newCleanPage();
    await openFreshApp(pg);
    await clickButtonByText(pg, 'Validation');
    await sleep(900);
    const check = await pg.evaluate(() => {
      const text = document.body.innerText;
      const hasCode = /DEMAND_EXCEEDS_CAPACITY/i.test(text);
      const hasContradiction = /exceeds\s+theoretical\s+line\s+capacity\s*\([0-9,]+\s*units\)\s*and\/or/i.test(text);
      // Verify the element containing DEMAND_EXCEEDS_CAPACITY is NOT inside a layout-geometry section
      const codeEl = [...document.querySelectorAll('*')].find(
        (el) => el.childElementCount === 0 && /DEMAND_EXCEEDS_CAPACITY/i.test(el.textContent || '')
      );
      let underGeometryHeading = false;
      if (codeEl) {
        let cur = codeEl.parentElement;
        for (let depth = 0; cur && depth < 5; depth++, cur = cur.parentElement) {
          const headings = [...cur.querySelectorAll('h1, h2, h3, h4, summary')].map((h) => h.textContent || '');
          if (headings.some((h) => /layout geometry warnings|overlap\/clearance/i.test(h))) {
            underGeometryHeading = true;
            break;
          }
        }
      }
      return { hasCode, hasContradiction, underGeometryHeading };
    });
    await pg.close();
    if (!check.hasCode) {
      throw new Error('DEMAND_EXCEEDS_CAPACITY not shown on sample project');
    }
    if (check.hasContradiction) {
      throw new Error('Contradictory "exceeds theoretical line capacity (...) and/or arrival limit" wording still present');
    }
    if (check.underGeometryHeading) {
      throw new Error('DEMAND_EXCEEDS_CAPACITY was wrongly filed under a layout geometry heading');
    }
    return 'DEMAND_EXCEEDS_CAPACITY verified with accurate limit wording outside geometry heading';
  });

  // -------------------------------------------------------------------------
  // B-10: Recovery screen rendered LIVE in Chromium via ?__force_crash=1
  // -------------------------------------------------------------------------
  await runCheck('B-10', 'recovery-screen-is-actionable', async () => {
    const { pg } = await newCleanPage();
    await pg.goto(`${BASE_URL}?__force_crash=1`, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await pg.waitForSelector('[data-testid="runtime-recovery-screen"]', { timeout: 15000 });
    await sleep(400);

    const initial = await pg.evaluate(() => {
      const root = document.querySelector('[data-testid="runtime-recovery-screen"]');
      const text = root?.innerText || '';
      const buttons = [...(root?.querySelectorAll('button') || [])].map((b) => b.innerText.trim());
      return { text, buttons };
    });

    // Must be single-language (English default -> zero Arabic characters mixed into sentences/buttons)
    if (/[\u0600-\u06FF]/.test(initial.text)) {
      await pg.close();
      throw new Error(`Mixed Arabic/English text found on live English Recovery Screen: "${initial.text.slice(0, 160)}"`);
    }
    if (!/survive|preserved/i.test(initial.text)) {
      await pg.close();
      throw new Error(`Live Recovery Screen missing Reload safety reassurance: "${initial.text.slice(0, 160)}"`);
    }
    if (/deletes?.*local project library/i.test(initial.text)) {
      await pg.close();
      throw new Error('Clear Cache confirmation warning should appear AFTER clicking Clear Cache, not before');
    }

    // Click Clear Cache -> warning + confirm button MUST appear before wiping anything
    await clickButtonByText(pg, 'Clear Cache');
    await sleep(300);
    const afterClearClick = await pg.evaluate(() => {
      const root = document.querySelector('[data-testid="runtime-recovery-screen"]');
      return {
        text: root?.innerText || '',
        buttons: [...(root?.querySelectorAll('button') || [])].map((b) => b.innerText.trim()),
      };
    });
    await pg.close();

    if (!/deletes?.*local project library|delete.*library/i.test(afterClearClick.text)) {
      throw new Error(`Live Recovery Screen did not show Clear Cache library deletion warning: "${afterClearClick.text.slice(0, 200)}"`);
    }
    if (!afterClearClick.buttons.some((b) => /cancel/i.test(b))) {
      throw new Error(`Live Recovery Screen missing Cancel button after Clear Cache click: ${JSON.stringify(afterClearClick.buttons)}`);
    }
    return `Live DOM recovery screen verified: single-language, Reload reassurance, 2-step Clear Cache warning (${afterClearClick.buttons.join(' | ')})`;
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
