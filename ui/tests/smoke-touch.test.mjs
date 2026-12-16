import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { chromium } from '@playwright/test';

test('records startup, touch navigation and a lazy source, then leaves Chromium running', { timeout: 30_000 }, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'houston-smoke-test-'));
  const output = path.join(directory, 'session.jsonl');
  const server = createServer((request, response) => {
    if (request.url === '/app.js') {
      response.setHeader('Content-Type', 'text/javascript');
      response.end(`document.querySelector('button').onclick = () => { document.querySelector('main').dataset.houstonScreen = JSON.stringify({view:'tuner'}); import('/lazy.js'); };\n//# sourceMappingURL=app.js.map`);
    } else if (request.url === '/lazy.js') {
      response.setHeader('Content-Type', 'text/javascript');
      response.end('window.lazyWasUsed = true;\n//# sourceMappingURL=lazy.js.map');
    } else if (request.url?.endsWith('.map')) {
      response.setHeader('Content-Type', 'application/json');
      response.end(JSON.stringify({ version: 3, names: [], sources: [request.url === '/app.js.map' ? '../../src/App.tsx' : '../../src/Tuner.tsx'], mappings: 'AAAA' }));
    } else {
      response.setHeader('Content-Type', 'text/html');
      response.end('<main data-houston-screen=\'{"view":"home"}\'><button aria-label="Tuner">Tuner</button></main><script type="module" src="/app.js"></script>');
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const url = `http://127.0.0.1:${server.address().port}`;
  const reservation = createServer();
  reservation.listen(0, '127.0.0.1');
  await once(reservation, 'listening');
  const debugPort = reservation.address().port;
  await new Promise((resolve) => reservation.close(resolve));
  let browser;
  let child;
  try {
    browser = await chromium.launch({
      executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
      args: [`--remote-debugging-port=${debugPort}`],
    });
    const context = await browser.newContext({ hasTouch: true });
    const page = await context.newPage();
    await page.goto(url);
    child = spawn(process.execPath, ['scripts/smoke-touch.mjs', '--cdp', `http://127.0.0.1:${debugPort}`, '--url', url, '--output', output, '--duration', '3']);
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => { stdout += chunk; });
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    const exit = once(child, 'exit');
    await page.waitForFunction(() => typeof window.__stopHoustonSmoke === 'function', null, { timeout: 10_000 }).catch((error) => {
      throw new Error(`${error.message}\n${stdout}\n${stderr}`);
    });
    await page.getByRole('button', { name: 'Tuner' }).tap();
    const [code] = await exit;
    assert.equal(code, 0, `${stdout}\n${stderr}`);
    const events = (await readFile(output, 'utf8')).trim().split('\n').map(JSON.parse);
    assert(events.some((event) => event.type === 'file' && event.file === 'src/App.tsx'));
    assert(events.some((event) => event.type === 'file' && event.file === 'src/Tuner.tsx'));
    assert(events.some((event) => event.type === 'screen' && event.screen.view === 'home'));
    assert(events.some((event) => event.type === 'screen' && event.screen.view === 'tuner'));
    assert(events.some((event) => event.type === 'touch' && event.control === 'Tuner'));
    assert.equal(events.at(-1).type, 'session-end');
    assert.equal(await page.evaluate(() => window.lazyWasUsed), true);
  } finally {
    child?.kill();
    await browser?.close();
    await new Promise((resolve) => server.close(resolve));
    await rm(directory, { recursive: true, force: true });
  }
});
