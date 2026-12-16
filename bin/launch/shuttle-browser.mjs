// Chromium's private debugging pipe belongs to this one paired Houston launch.
// The paired gateway can sample the Houston tab and send touchscreen gestures.
import { gzipSync } from 'node:zlib';
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createConnection } from 'node:net';
import { createInterface } from 'node:readline';

const [socketPath, executable, ...args] = process.argv.slice(2);
const hostScript = readFileSync(new URL('./shuttle-document.js', import.meta.url), 'utf8');
const gateway = createConnection(socketPath);
const paired = await new Promise(resolve => {
  gateway.once('connect', () => resolve(true));
  gateway.once('error', () => resolve(false));
});
const browser = spawn(executable, paired ? ['--remote-debugging-pipe', ...args] : args, {
  stdio: paired ? ['inherit', 'inherit', 'inherit', 'pipe', 'pipe'] : 'inherit',
});
for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, () => browser.kill(sig));
browser.once('exit', code => process.exit(code ?? 0));
browser.once('error', () => process.exit(1));
if (!paired) await new Promise(() => {}); // Ordinary launch after a stale invitation.
let nextId = 0, buffer = '', session, touching = false, dimensions;
const pending = new Map();
function call(method, params = {}, sessionId) {
  return new Promise((resolve, reject) => {
    const id = ++nextId;
    const timer = setTimeout(() => { pending.delete(id); reject(Error('Houston display timed out.')); }, 3500);
    pending.set(id, message => {
      clearTimeout(timer);
      if (message.error) reject(Error(message.error.message));
      else resolve(message.result);
    });
    browser.stdio[3].write(JSON.stringify({ id, method, params, sessionId }) + '\0');
  });
}
browser.stdio[3].on('error', () => {});
browser.stdio[4].setEncoding('utf8').on('data', chunk => {
  buffer += chunk;
  let end;
  while ((end = buffer.indexOf('\0')) >= 0) {
    const msg = JSON.parse(buffer.slice(0, end));
    buffer = buffer.slice(end + 1);
    if (pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); }
  }
});
const evaluate = async expression => {
  const value = await call('Runtime.evaluate', { expression, returnByValue: true }, session);
  if (value.exceptionDetails) throw Error('Houston interface is loading.');
  return value.result.value;
};
const origin = new URL(args.find(arg => /^https?:\/\//.test(arg))).origin;
async function attach() {
  const { targetInfos } = await call('Target.getTargets');
  const target = targetInfos.find(t => t.type === 'page' && t.url.startsWith(origin + '/?'));
  if (!target) throw Error('Waiting for Houston…');
  ({ sessionId: session } = await call('Target.attachToTarget', { targetId: target.targetId, flatten: true }));
  await evaluate(hostScript);
}
async function touch(type, point) {
  await call('Input.dispatchTouchEvent', { type, touchPoints: point ? [{ x: point.x, y: point.y, id: 1 }] : [] }, session);
}
async function update(events) {
  if (!session) await attach();
  if (events?.length && await evaluate('location.origin') !== origin) throw Error('Houston has closed.');
  if (!Array.isArray(events) || events.length > 32) throw Error('Invalid gesture batch.');
  for (const e of events) {
    if (e.type === 'cancel' || e.type === 'up') {
      if (touching) await touch(e.type === 'up' ? 'touchEnd' : 'touchCancel');
      touching = false;
      continue;
    }
    if (!dimensions || !Number.isFinite(e.x) || !Number.isFinite(e.y) ||
        e.x < 0 || e.x >= dimensions[0] || e.y < 0 || e.y >= dimensions[1]) continue;
    if (e.type === 'down' && !touching) {
      const hit = await evaluate('window.__shuttleDocument?.hit(' + JSON.stringify(e.x) + ',' + JSON.stringify(e.y) + ')');
      if (!hit || hit !== e.target) continue;
      await touch('touchStart', e);
      touching = true;
    } else if (e.type === 'move' && touching) await touch('touchMove', e);
    else if (e.type === 'wheel' && !touching && [e.dx, e.dy].every(n => Number.isFinite(n) && Math.abs(n) <= 2000)) {
      await call('Input.dispatchMouseEvent', { type: 'mouseWheel', x: e.x, y: e.y, deltaX: e.dx, deltaY: e.dy }, session);
    }
  }
  const view = await evaluate('window.__shuttleDocument?.sample()');
  if (!view) { session = undefined; dimensions = undefined; throw Error('Reconnecting to Houston…'); }
  if (view.size) dimensions = view.size;
  return { view };
}
gateway.on('error', () => gateway.destroy());
try {
  for await (const line of createInterface({ input: gateway })) {
    let result;
    try {
      result = await update(JSON.parse(line).events);
    } catch (error) { result = { error: error.message }; }
    let body = JSON.stringify(result);
    if (Buffer.byteLength(body) > 16 * 1024) {
      body = JSON.stringify({ surfaceGzip: gzipSync(body, { level: 1 }).toString('base64') });
    }
    if (!gateway.destroyed) gateway.write(body + '\n');
  }
} catch { /* Houston stays open if the controller disconnects. */ }
if (session) {
  try {
    if (touching) await touch('touchCancel');
    await evaluate('window.__shuttleDocument?.stop()');
    await call('Target.detachFromTarget', { sessionId: session });
  } catch { /* The user may have already closed Houston. */ }
}
