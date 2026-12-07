/*
 * Headless smoke test: drives the whole A→F journey in a real Chromium page
 * and fails on any page error. Also checks that App.dispose() releases GPU
 * geometries / textures.
 *
 * NOTE: headless Chromium renders with SwiftShader (software WebGL). This
 * validates logic, shader compilation and resource handling — it is NOT a
 * measurement of real-GPU visual quality or frame rate.
 *
 * Usage:
 *   npm run build && npx vite preview --port 4173 &
 *   node scripts/smoke.cjs [url] [outDir]
 * Requires the `playwright` package (npm i -D playwright && npx playwright install chromium).
 */
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const url = process.argv[2] || 'http://localhost:4173/';
const outDir = process.argv[3] || path.join(process.cwd(), 'smoke-shots');
const SHOTS = [
  ['CRUISE', 3], ['DISCOVERY', 3], ['CHARGE', 4], ['OPENING', 2.5],
  ['TUNNEL', 3], ['ARRIVAL', 2], ['ARRIVAL', 6],
];
const ORDER = ['CRUISE', 'DISCOVERY', 'CHARGE', 'OPENING', 'TUNNEL', 'ARRIVAL'];

(async () => {
  fs.mkdirSync(outDir, { recursive: true });
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || undefined,
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
  });
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });

  await page.goto(url);
  await page.waitForFunction(() => window.__wormhole, null, { timeout: 180000 });
  await page.evaluate(() => {
    window.__wormhole.play();
    window.__wormhole.startDemo();
    window.__wormhole.app.setPaused(true);
    const st = document.createElement('style');
    st.textContent = '.overlay { display: none !important; }';
    document.head.appendChild(st);
  });

  for (const [phase, t] of SHOTS) {
    const reached = await page.evaluate(([phase, t, order]) => {
      const a = window.__wormhole.app;
      const seq = a.sequence;
      const idx = (p) => order.indexOf(p);
      for (let g = 0; g < 20000; g++) {
        if (!seq.active) break;
        if (seq.phase === 'DISCOVERY' && seq.timeline.time > 5) seq.timeline.complete();
        if (idx(seq.phase) > idx(phase) || (seq.phase === phase && seq.timeline.time >= t)) break;
        seq.update(1 / 60);
        a.rig.update(1 / 60);
      }
      return seq.phase;
    }, [phase, t, ORDER]);
    await page.waitForTimeout(600);
    const file = path.join(outDir, `${phase}-${t}.png`);
    await page.screenshot({ path: file });
    console.log(`reached ${reached} @ ${t}s -> ${file}`);
    if (reached !== phase) errors.push(`expected ${phase}, got ${reached}`);
  }

  const mem = await page.evaluate(() => {
    const a = window.__wormhole.app;
    const before = { ...a.engine.renderer.info.memory };
    const renderer = a.engine.renderer;
    a.dispose();
    return { before, after: { ...renderer.info.memory } };
  });
  console.log('GPU memory before dispose', JSON.stringify(mem.before), 'after', JSON.stringify(mem.after));
  if (mem.after.geometries > 2 || mem.after.textures > 2) errors.push('resources leaked after dispose: ' + JSON.stringify(mem.after));

  await browser.close();
  if (errors.length) {
    console.error('SMOKE FAILED:\n' + errors.join('\n'));
    process.exit(1);
  }
  console.log('SMOKE OK');
})();
