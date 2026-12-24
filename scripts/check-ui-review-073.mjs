// Roadmap 073: responsive layout, keyboard-only use, visible focus and WCAG 2.1 A/AA (axe-core,
// including colour contrast) for the admin core views and the public start page.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright';

const require = createRequire(import.meta.url);
const axePath = require.resolve('axe-core/axe.min.js');
const origin = 'http://127.0.0.1:3133';
const browserOrigin = 'http://localhost:3133';
const email = process.env.BDA_ADMIN_EMAIL;
const password = process.env.BDA_TEST_ADMIN_PASSWORD;
if (
  process.env.BDA_DB_TEST !== '1' ||
  !email?.endsWith('.invalid') ||
  !password?.startsWith('SYNTHETIC-') ||
  !process.env.BDA_ADMIN_PASSWORD_HASH
) {
  throw new Error('073 refuses to run with real credentials or a non-CI database');
}
const dbUrl = new URL(process.env.DATABASE_URL ?? '');
if (!['localhost', '127.0.0.1'].includes(dbUrl.hostname) || dbUrl.pathname !== '/bda_test') {
  throw new Error('073 can only use the disposable local bda_test database');
}

const out = resolve('.tmp-ui-review-073-qa');
mkdirSync(out, { recursive: true });
const server = spawn(
  'pnpm',
  ['--filter', '@bluedotatlas/web', 'start', '--hostname', '127.0.0.1', '--port', '3133'],
  { env: { ...process.env, NODE_ENV: 'production' }, stdio: ['ignore', 'pipe', 'pipe'] },
);
let output = '';
server.stdout.on('data', (c) => { output = (output + String(c)).slice(-1200); });
server.stderr.on('data', (c) => { output = (output + String(c)).slice(-1200); });

const viewports = [
  { name: 'desktop-1440', width: 1440, height: 900, colorScheme: 'dark' },
  { name: 'tablet-1024', width: 1024, height: 768, colorScheme: 'light' },
  { name: 'tablet-768', width: 768, height: 1024, colorScheme: 'dark' },
];

/** WCAG 2.1 A/AA via axe; returns violations with impact serious/critical (others are logged). */
async function audit(page, label) {
  await page.addScriptTag({ path: axePath });
  const result = await page.evaluate(async () => {
    // eslint-disable-next-line no-undef
    const r = await axe.run(document, {
      runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] },
    });
    return r.violations.map((v) => ({
      id: v.id,
      impact: v.impact,
      help: v.help,
      nodes: v.nodes.slice(0, 3).map((n) => n.target.join(' ')),
    }));
  });
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  return { label, violations: result, overflow };
}

/** Presses Tab until the focused element matches, recording whether every stop shows focus. */
async function tabTo(page, describe, match, maxTabs = 60) {
  const stops = [];
  for (let i = 0; i < maxTabs; i++) {
    await page.keyboard.press('Tab');
    const info = await page.evaluate(() => {
      const el = document.activeElement;
      if (!el || el === document.body) return null;
      const css = getComputedStyle(el);
      const visible =
        (css.outlineStyle !== 'none' && parseFloat(css.outlineWidth) > 0) ||
        (css.boxShadow && css.boxShadow !== 'none');
      return {
        tag: el.tagName.toLowerCase(),
        text: (el.getAttribute('aria-label') || el.textContent || el.getAttribute('name') || '')
          .trim()
          .replace(/\s+/g, ' ')
          .slice(0, 60),
        id: el.id,
        rel: el.getAttribute('rel'),
        visible,
      };
    });
    if (!info) continue;
    stops.push(info);
    if (match(info)) return { stops, found: info };
  }
  throw new Error('Keyboard: could not reach ' + describe + ' after ' + maxTabs + ' tabs: ' +
    JSON.stringify(stops.slice(-8)));
}

const report = { pages: [], keyboard: [], invisibleFocus: [] };
let browser;
try {
  let ready = false;
  for (let attempt = 0; attempt < 90; attempt++) {
    if (server.exitCode !== null) throw new Error('Local production Next.js exited: ' + output);
    try {
      if ((await fetch(origin + '/admin/login')).status === 200) { ready = true; break; }
    } catch { /* startup */ }
    await delay(500);
  }
  assert.ok(ready, 'Local production server was not ready');

  browser = await chromium.launch({ headless: true, channel: 'chrome' });

  // 1. Keyboard-only flow on desktop: sign in, open a project's studio, edit, move between steps.
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    colorScheme: 'dark',
    reducedMotion: 'reduce',
  });
  const page = await context.newPage();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  const recordStops = (r) => {
    for (const s of r.stops) if (!s.visible) report.invisibleFocus.push(s);
  };

  await page.goto(browserOrigin + '/admin/login');
  recordStops(await tabTo(page, 'email field', (s) => s.tag === 'input' && /email/i.test(s.id + s.text)));
  await page.keyboard.type(email);
  await page.keyboard.press('Tab');
  await page.keyboard.type(password);
  await page.keyboard.press('Enter');
  await page.waitForURL('**/admin');
  // Wait until the dashboard is rendered and idle; Tab presses before that land nowhere.
  await page.getByRole('heading', { name: 'Dashboard', exact: true }).waitFor();
  await page.waitForLoadState('networkidle');
  report.keyboard.push('sign in with Tab/typing/Enter');

  // 159: create a project with the keyboard; it opens the production wizard.
  recordStops(await tabTo(page, 'create video button', (s) => s.tag === 'button' && /Create New Video/.test(s.text)));
  await page.keyboard.press('Enter');
  await page.waitForURL(/\/admin\/projects\/[0-9a-f-]{36}\/produce\/topic$/);
  const projectId = page.url().split('/').at(-3);
  await page.getByText('Admin · Production wizard').waitFor();
  await page.waitForLoadState('networkidle');
  report.keyboard.push('create a draft from the dashboard with Enter; the wizard opens');

  recordStops(await tabTo(page, 'wizard step Title', (s) => s.tag === 'a' && /^2\s*Title$/.test(s.text)));
  await page.keyboard.press('Enter');
  await page.waitForURL('**/produce/title');
  recordStops(await tabTo(page, 'title field', (s) => s.tag === 'input' && s.id === 'guided-title'));
  await page.keyboard.press('Control+A');
  await page.keyboard.type('Keyboard review project 073');
  await page.keyboard.press('Enter');
  await page.waitForURL('**/produce/research');
  await page.getByRole('heading', { name: 'Keyboard review project 073', level: 1 }).waitFor();
  report.keyboard.push('wizard step 2: type the title, Enter saves and moves on');

  recordStops(await tabTo(page, 'expert view link', (s) => s.tag === 'a' && s.text === 'Expert view'));
  await page.keyboard.press('Enter');
  await page.waitForURL('**/studio/new-video');
  await page.getByRole('heading', { name: 'New Video' }).first().waitFor();
  await page.waitForLoadState('networkidle');
  report.keyboard.push('open the expert view from the wizard');

  recordStops(await tabTo(page, 'next step link', (s) => s.tag === 'a' && s.rel === 'next', 120));
  await page.keyboard.press('Enter');
  await page.waitForURL('**/studio/news-sources');
  report.keyboard.push('next step with Enter');

  await page.keyboard.press('Shift+Tab');
  recordStops(await tabTo(page, 'sidebar Video Production', (s) => s.tag === 'a' && /^07\s*Video Production/.test(s.text), 120));
  await page.keyboard.press('Enter');
  await page.waitForURL('**/studio/video-production');
  report.keyboard.push('jump to step 7 from the sidebar');

  // Disabled controls are skipped by Tab but stay readable (contrast audited below).
  assert.deepEqual(report.invisibleFocus, [], 'every focus stop must show a visible focus indicator');
  assert.deepEqual(pageErrors, []);
  await context.close();

  // 2. Responsive layout and WCAG audit on every core view and viewport.
  const views = [
    { name: 'public-home', path: '/', signedIn: false },
    { name: 'login', path: '/admin/login', signedIn: false },
    { name: 'dashboard', path: '/admin', signedIn: true },
    { name: 'projects', path: '/admin/projects', signedIn: true },
    { name: 'project-detail', path: '/admin/projects/' + projectId, signedIn: true },
    { name: 'studio-step-1', path: '/admin/projects/' + projectId + '/studio/new-video', signedIn: true, wait: 'New Video' },
    { name: 'studio-sources', path: '/admin/projects/' + projectId + '/studio/news-sources', signedIn: true, wait: 'Source register' },
    { name: 'studio-video', path: '/admin/projects/' + projectId + '/studio/video-production', signedIn: true, wait: 'Video Production' },
    { name: 'wizard-topic', path: '/admin/projects/' + projectId + '/produce/topic', signedIn: true, wait: '1. Topic' },
    { name: 'wizard-research', path: '/admin/projects/' + projectId + '/produce/research', signedIn: true, wait: '3. Research' },
    { name: 'source-health', path: '/admin/sources', signedIn: true, wait: 'Source health' },
    { name: 'ui-states', path: '/admin/ui-states', signedIn: true },
  ];
  for (const vp of viewports) {
    const anon = await browser.newContext({ viewport: vp, colorScheme: vp.colorScheme, reducedMotion: 'reduce' });
    const admin = await browser.newContext({ viewport: vp, colorScheme: vp.colorScheme, reducedMotion: 'reduce' });
    const signin = await admin.newPage();
    await signin.goto(browserOrigin + '/admin/login');
    await signin.locator('input[name="email"]').fill(email);
    await signin.locator('input[name="password"]').fill(password);
    await signin.getByRole('button', { name: 'Sign in' }).click();
    await signin.waitForURL('**/admin');
    await signin.close();
    for (const view of views) {
      const p = await (view.signedIn ? admin : anon).newPage();
      await p.goto(browserOrigin + view.path);
      await p.getByRole('heading', { level: 1 }).first().waitFor();
      if (view.wait) await p.getByRole('heading', { name: view.wait }).first().waitFor();
      await p.waitForLoadState('networkidle');
      const result = await audit(p, view.name + '@' + vp.name);
      report.pages.push(result);
      if (vp.name !== 'desktop-1440' || view.name.startsWith('studio'))
        await p.screenshot({ path: resolve(out, view.name + '-' + vp.name + '.png'), fullPage: true });
      await p.close();
    }
    await anon.close();
    await admin.close();
  }

  const blocking = report.pages.flatMap((r) =>
    r.violations
      .filter((v) => v.impact === 'serious' || v.impact === 'critical')
      .map((v) => r.label + ': ' + v.id + ' (' + v.impact + ') ' + v.nodes.join(', ')),
  );
  const overflowing = report.pages.filter((r) => r.overflow > 0).map((r) => r.label + ': +' + r.overflow + 'px');
  writeFileSync(resolve(out, 'results.json'), JSON.stringify({ ...report, blocking, overflowing }, null, 2) + '\n');
  assert.deepEqual(overflowing, [], 'no horizontal scrolling at 1440/1024/768');
  assert.deepEqual(blocking, [], 'no serious or critical WCAG 2.1 A/AA violations');
  const minor = report.pages.reduce((n, r) => n + r.violations.length, 0);
  console.log(
    '073 UI review PASS: keyboard-only flow (' + report.keyboard.length + ' tasks, visible focus at every stop), ' +
      report.pages.length + ' page audits across 1440/1024/768 without overflow, 0 serious/critical axe violations' +
      (minor ? ' (' + minor + ' minor/moderate logged)' : '') + '.',
  );
} finally {
  await browser?.close();
  server.kill('SIGTERM');
}
