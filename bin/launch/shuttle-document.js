// Installed only in the paired Houston tab. Read the rendered document without mounting
// another editor or subscribing another writer to Houston's persistence hooks.
(() => {
  if (window.__shuttleDocument) return;
  const ids = new WeakMap();
  let sequence = 0;
  const id = node => {
    if (!ids.has(node)) ids.set(node, ++sequence);
    return ids.get(node);
  };
  const visibleNode = node => node.nodeType === 3 || (node.nodeType === 1 &&
    !['SCRIPT', 'STYLE', 'LINK', 'IFRAME', 'OBJECT', 'EMBED', 'META', 'BASE', 'NOSCRIPT'].includes(node.tagName.toUpperCase()));
  const kids = node => Array.from(node.childNodes).filter(visibleNode);
  const attributes = el => Array.from(el.attributes, a => [a.name, a.value]);
  const known = new WeakSet();
  const pack = node => {
    const key = id(node);
    if (known.has(node)) return key;
    known.add(node);
    if (node.nodeType === 3) return [key, node.data];
    return [key, node.localName, node.namespaceURI, attributes(node), kids(node).map(pack)];
  };
  // Consume records in the observer callback as well as those queued in the same task.
  const textChanges = new Set();
  const attrChanges = new Map();
  const branches = new Set();
  const removed = new Set();
  function mark(records) {
    for (const record of records) {
      for (const node of record.removedNodes) removed.add(node);
      if (record.type === 'childList') branches.add(record.target);
      else if (record.type === 'characterData') textChanges.add(record.target);
      else {
        const names = attrChanges.get(record.target) ?? new Set();
        names.add(record.attributeName);
        attrChanges.set(record.target, names);
      }
    }
  }
  const observer = new MutationObserver(mark);
  observer.observe(document.body, { childList: true, subtree: true, attributes: true, characterData: true });
  let styles = [];
  let properties = new Map();
  let needsSnapshot = true;
  let size = '';
  let documentStyle = '';
  function sample() {
    mark(observer.takeRecords());
    const result = {};
    const dimensions = [innerWidth, innerHeight];
    if (size !== String(dimensions)) { size = String(dimensions); result.size = dimensions; }
    const sheets = Array.from(document.styleSheets).filter(s => !s.disabled);
    if (sheets.length !== styles.length || sheets.some((s, i) => styles[i] !== s)) {
      styles = sheets;
      result.css = sheets.map(sheet => {
        try {
          return Array.from(sheet.cssRules, r => r.cssText).join('\n').replace(/url\(\s*(["']?)([^)"']+)\1\s*\)/g, (original, _, path) => {
            if (path.startsWith('#') || path.startsWith('data:')) return original;
            const url = new URL(path, sheet.href || location.href);
            return url.origin === location.origin ? 'url("/houston' + url.pathname + '")' : 'none';
          });
        } catch { return ''; }
      }).join('\n');
    }
    const rootAttrs = JSON.stringify(attributes(document.documentElement));
    if (documentStyle !== rootAttrs) { documentStyle = rootAttrs; result.html = JSON.parse(rootAttrs); }
    if (needsSnapshot) {
      result.root = pack(document.body);
      for (const node of document.body.querySelectorAll('*')) {
        if (node.scrollTop || node.scrollLeft) scrolls.add(node);
      }
      needsSnapshot = false;
    } else {
      // Snapshot final child ordering. Reparented elements keep their identity.
      const parents = Array.from(branches).filter(n => n.isConnected && known.has(n));
      if (parents.length) result.children = parents.map(n => [id(n), kids(n).map(pack)]);
      const updates = [];
      for (const node of textChanges) if (node.isConnected && known.has(node)) updates.push([id(node), node.data]);
      for (const [node, names] of attrChanges) {
        if (node.isConnected && known.has(node)) {
          updates.push([id(node), Array.from(names, name => [name, node.getAttribute(name)])]);
        }
      }
      if (updates.length) result.update = updates;
    }
    const forgotten = [];
    function forget(node) {
      if (!known.delete(node)) return;
      forgotten.push(id(node));
      for (const child of node.childNodes) forget(child);
    }
    for (const node of removed) if (!node.isConnected) forget(node);
    if (forgotten.length) result.forget = forgotten;
    removed.clear();
    branches.clear();
    textChanges.clear();
    attrChanges.clear();
    const values = [];
    const live = new Map();
    for (const el of document.querySelectorAll('input,select,textarea')) {
      if (el.type === 'password') continue;
      const key = id(el), value = [el.value, !!el.checked];
      live.set(key, value);
      if (properties.get(key)?.[0] !== value[0] || properties.get(key)?.[1] !== value[1]) values.push([key, ...value]);
    }
    properties = live;
    if (values.length) result.values = values;
    if (scrolls.size) {
      result.scroll = Array.from(scrolls).filter(n => n.isConnected).map(n => [id(n), n.scrollLeft, n.scrollTop]);
      scrolls.clear();
    }
    return result;
  }
  const scrolls = new Set();
  const onScroll = e => scrolls.add(e.target === document ? document.scrollingElement : e.target);
  document.addEventListener('scroll', onScroll, true);
  window.__shuttleDocument = {
    sample,
    hit: (x, y) => { const el = document.elementFromPoint(x, y); return el ? id(el.closest('button,input,select,textarea,[role="button"],[role="slider"],[role="switch"],[role="tab"]') ?? el) : 0; },
    stop: () => { observer.disconnect(); document.removeEventListener('scroll', onScroll, true); delete window.__shuttleDocument; },
  };
})()
