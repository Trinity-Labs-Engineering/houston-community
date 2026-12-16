export function scopeSvgMarkup(markup: string, scope: string): string {
  const ids = new Set<string>();
  let scoped = markup.replace(/\sid="([^"]+)"/g, (match, id: string) => {
    ids.add(id);
    return match.replace(`id="${id}"`, `id="${scope}-${id}"`);
  });
  scoped = scoped.replace(/url\(#([^)]+)\)/g, (match, id: string) => (
    ids.has(id) ? `url(#${scope}-${id})` : match
  ));
  scoped = scoped.replace(/((?:href|xlink:href)=")#([^"]+)(")/g, (match, start: string, id: string, end: string) => (
    ids.has(id) ? `${start}#${scope}-${id}${end}` : match
  ));
  scoped = scoped.replace(/(aria-(?:labelledby|describedby)=")([^"]+)(")/g, (_match, start: string, value: string, end: string) => (
    `${start}${value.split(/\s+/).map((id) => ids.has(id) ? `${scope}-${id}` : id).join(' ')}${end}`
  ));
  return scoped;
}
