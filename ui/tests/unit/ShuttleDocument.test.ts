import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, expect, it } from 'vitest';

const recorder = readFileSync(resolve('../bin/launch/shuttle-document.js'), 'utf8');
const display = () => (window as any).__shuttleDocument;
afterEach(() => { display()?.stop(); document.body.replaceChildren(); });

it('sends changed attributes once and restores detached subtrees when reused', () => {
  const el = document.createElement('img');
  el.setAttribute('src', '/assets/fuzz.png');
  document.body.replaceChildren(el);
  window.eval(recorder);
  const initial = display().sample();
  const key = initial.root[4][0][0];
  el.setAttribute('style', 'opacity: 0.5');
  expect(display().sample()).toEqual({ update: [[key, [['style', 'opacity: 0.5']]]] });
  expect(display().sample()).toEqual({});
  el.remove();
  expect(display().sample().forget).toContain(key);
  document.body.append(el);
  const restored = display().sample().children[0][1][0];
  expect(restored[0]).toBe(key);
  expect(restored[3]).toContainEqual(['src', '/assets/fuzz.png']);
});
