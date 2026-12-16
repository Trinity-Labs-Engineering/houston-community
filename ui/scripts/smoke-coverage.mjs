import { decodedMappings, TraceMap } from '@jridgewell/trace-mapping';

// V8 reports nested function/block ranges. A zero-count inner range overrides
// its executed outer range; simply unioning positive ranges overstates usage.
export function executedSources(source, functions, sourceMap) {
  const map = new TraceMap(sourceMap);
  const ranges = functions.flatMap((fn) => fn.ranges)
    .sort((a, b) => a.startOffset - b.startOffset || b.endOffset - a.endOffset);
  const used = new Set();
  const stack = [];
  let nextRange = 0;
  let lineStart = 0;
  for (const segments of decodedMappings(map)) {
    for (const segment of segments) {
      const offset = lineStart + segment[0];
      while (nextRange < ranges.length && ranges[nextRange].startOffset <= offset) {
        const range = ranges[nextRange++];
        while (stack.length && stack.at(-1).endOffset <= range.startOffset) stack.pop();
        if (range.endOffset > offset) stack.push(range);
      }
      while (stack.length && stack.at(-1).endOffset <= offset) stack.pop();
      if (segment.length >= 4 && stack.at(-1)?.count > 0) {
        const file = map.sources[segment[1]].replace(/^(\.\.\/)+/, '');
        if (!file.includes('node_modules/')) used.add(file);
      }
    }
    const newline = source.indexOf('\n', lineStart);
    if (newline === -1) break;
    lineStart = newline + 1;
  }
  return [...used].sort();
}
