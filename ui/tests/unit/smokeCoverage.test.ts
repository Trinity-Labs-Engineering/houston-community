import { describe, expect, it } from 'vitest';
import { executedSources } from '../../scripts/smoke-coverage.mjs';

describe('smoke coverage source attribution', () => {
  const map = {
    version: 3,
    names: [],
    sources: ['../../src/App.tsx', '../../src/Unvisited.tsx', '../../src/Visited.tsx', '../../node_modules/react/index.js'],
    // Generated columns 0, 10, 20, 30, 40 mapped to App, Unvisited,
    // Visited, Unvisited, and a dependency, respectively.
    mappings: [[[0, 0, 0, 0], [10, 1, 0, 0], [20, 2, 0, 0], [30, 1, 0, 0], [40, 3, 0, 0]]],
  };

  it('excludes uncalled functions inside an evaluated bundle but includes executed inner functions', () => {
    const functions = [
      { ranges: [{ startOffset: 0, endOffset: 50, count: 1 }] },
      { ranges: [{ startOffset: 10, endOffset: 40, count: 0 }] },
      { ranges: [{ startOffset: 20, endOffset: 30, count: 1 }] },
    ];
    expect(executedSources('x'.repeat(50), functions, map)).toEqual(['src/App.tsx', 'src/Visited.tsx']);
  });

  it('does not treat loaded but unexecuted code as usage', () => {
    expect(executedSources('x'.repeat(50), [{ ranges: [{ startOffset: 0, endOffset: 50, count: 0 }] }], map)).toEqual([]);
  });

  it('handles multiline bundles and excludes the end offset', () => {
    const multiline = { ...map, mappings: [[[0, 0, 0, 0]], [[0, 2, 0, 0], [3, 1, 0, 0]]] };
    expect(executedSources('first\nsecond', [{ ranges: [{ startOffset: 6, endOffset: 9, count: 1 }] }], multiline)).toEqual(['src/Visited.tsx']);
  });
});
