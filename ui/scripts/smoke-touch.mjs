#!/usr/bin/env node
import { chromium } from '@playwright/test';
import { appendFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';
import { executedSources } from './smoke-coverage.mjs';

const { values } = parseArgs({ options: {
  cdp: { type: 'string', default: 'http://127.0.0.1:9222' },
  url: { type: 'string', default: 'http://127.0.0.1:5173' },
  output: { type: 'string', default: `smoke-touch-${new Date().toISOString().replaceAll(':', '-')}.jsonl` },
  duration: { type: 'string', default: '0' },
  help: { type: 'boolean', default: false },
} });
if (values.help) {
  console.log('npm run smoke:touch -- [--cdp URL] [--url HOUSTON_URL] [--output FILE] [--duration SECONDS]\nConnects to device Chromium, reloads Houston once, then records until Ctrl-C or browser exit.\nBuild with npm run build:smoke first. Start Chromium with --remote-debugging-port=9222.');
  process.exit(0);
}
const duration = Number(values.duration);
if (!Number.isFinite(duration) || duration < 0) throw new Error('--duration must be a nonnegative number');
const target = new URL(values.url);
mkdirSync(path.dirname(path.resolve(values.output)), { recursive: true });
const log = (type, detail = {}) => appendFileSync(values.output, `${JSON.stringify({ at: new Date().toISOString(), type, ...detail })}\n`);
let stopped = false;
process.on('SIGINT', () => { stopped = true; });
process.on('SIGTERM', () => { stopped = true; });
console.log('Waiting up to 60 seconds for Houston Chromium; start bin/ui.sh with --remote-debugging-port=9222.');
let browser;
const deadline = Date.now() + 60_000;
while (!stopped && Date.now() < deadline) {
  try {
    browser = await chromium.connectOverCDP(values.cdp, { timeout: 1500 });
    break;
  } catch { await delay(500); }
}
if (!browser) throw new Error('Could not connect to Chromium. Check --cdp and its remote debugging port.');
let page;
while (!stopped && Date.now() < deadline) {
  page = browser.contexts().flatMap((context) => context.pages()).find((candidate) => {
    try { return new URL(candidate.url()).origin === target.origin; } catch { return false; }
  });
  if (page) break;
  await delay(200);
}
if (!page) {
  await browser.close(); // Disconnects this CDP client; does not close device Chromium.
  throw new Error(`No Houston tab found at ${target.origin}`);
}

const client = await page.context().newCDPSession(page);
const scripts = new Map();
const seenFiles = new Set();
const loadedScripts = new Set();
let mappedScripts = 0;
let observerScript;
let collecting = false;
client.on('Debugger.scriptParsed', (event) => {
  if (!event.url.startsWith(`${target.origin}/`)) return;
  scripts.set(event.scriptId, { url: event.url, mapURL: event.sourceMapURL });
});
client.on('Runtime.bindingCalled', (event) => {
  if (event.name !== '__houstonSmokeEvent') return;
  try {
    const { type, ...detail } = JSON.parse(event.payload);
    log(type, detail);
  } catch { /* Ignore unrelated or incomplete binding messages. */ }
});
page.on('pageerror', (error) => log('page-error', { message: error.message }));
page.on('close', () => { stopped = true; });
browser.on('disconnected', () => { stopped = true; });

async function collect() {
  const { result } = await client.send('Profiler.takePreciseCoverage');
  for (const entry of result) {
    const script = scripts.get(entry.scriptId);
    if (!script || !entry.functions.some((fn) => fn.ranges.some((range) => range.count > 0))) continue;
    if (!loadedScripts.has(script.url)) {
      loadedScripts.add(script.url);
      log('script', { url: script.url, sourceMap: script.mapURL || null });
    }
    if (script.map === undefined) {
      script.map = null;
      try {
        if (!script.mapURL) throw new Error('No source map: build with npm run build:smoke');
        const mapURL = new URL(script.mapURL, script.url);
        if (mapURL.origin !== target.origin) throw new Error('Source map is not served by Houston');
        const response = await fetch(mapURL, { signal: AbortSignal.timeout(5000) });
        if (!response.ok) throw new Error(`Source map HTTP ${response.status}`);
        script.map = await response.json();
        script.source = (await client.send('Debugger.getScriptSource', { scriptId: entry.scriptId })).scriptSource;
        mappedScripts++;
      } catch (error) {
        script.map = null;
        log('unmapped-script', { url: script.url, reason: error.message });
        console.warn(`Cannot map ${script.url}: ${error.message}`);
      }
    }
    if (!script.map) continue;
    for (const file of executedSources(script.source, entry.functions, script.map)) {
      if (seenFiles.has(file)) continue;
      seenFiles.add(file);
      log('file', { file });
    }
  }
}

try {
  await client.send('Page.enable');
  await client.send('Runtime.enable');
  await client.send('Debugger.enable');
  await client.send('Runtime.addBinding', { name: '__houstonSmokeEvent' });
  observerScript = await client.send('Page.addScriptToEvaluateOnNewDocument', { source: `
    (() => {
      let previous;
      const emit = (type, detail) => window.__houstonSmokeEvent(JSON.stringify({ type, ...detail }));
      const report = () => {
        const screen = document.querySelector('[data-houston-screen]')?.getAttribute('data-houston-screen');
        if (screen && screen !== previous) {
          previous = screen;
          emit('screen', { screen: JSON.parse(screen) });
        }
      };
      const observer = new MutationObserver(report);
      observer.observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-houston-screen'] });
      const touch = (event) => {
        const button = event.target.closest?.('button, [role="button"], a');
        emit('touch', { pointer: event.pointerType, control: button?.getAttribute('aria-label') || button?.getAttribute('title') || button?.tagName || event.target.tagName });
      };
      document.addEventListener('pointerup', touch, true);
      window.__stopHoustonSmoke = () => { observer.disconnect(); document.removeEventListener('pointerup', touch, true); };
    })();
  ` });
  await client.send('Profiler.enable');
  await client.send('Profiler.startPreciseCoverage', { callCount: true, detailed: true });
  collecting = true;
  log('session-start', { url: page.url(), note: 'Files show mapped JavaScript execution, not proof that a page was visited. Unseen files are not proof of dead code.' });
  await page.reload({ waitUntil: 'domcontentloaded' });
  console.log(`Recording ${path.resolve(values.output)}. Touch through the app; Ctrl-C stops recording and leaves Houston running.`);
  const end = duration ? Date.now() + duration * 1000 : Infinity;
  while (!stopped && Date.now() < end) {
    await collect();
    await delay(2000);
  }
} finally {
  if (collecting) {
    try { await collect(); } catch (error) { log('coverage-interrupted', { message: error.message }); }
  }
  try {
    await page.evaluate(() => window.__stopHoustonSmoke?.());
    if (observerScript) await client.send('Page.removeScriptToEvaluateOnNewDocument', observerScript);
    await client.send('Runtime.removeBinding', { name: '__houstonSmokeEvent' });
    await client.send('Profiler.stopPreciseCoverage');
    await client.detach();
  } catch { /* Chromium may already have exited; incremental records survive. */ }
  log('session-end', { files: [...seenFiles].sort(), loadedScripts: loadedScripts.size, mappedScripts });
  await browser.close();
  console.log(`Saved ${seenFiles.size} source files to ${values.output}`);
}
