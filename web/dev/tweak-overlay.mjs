/**
 * Dev-only DOM click-to-tweak inspector overlay.
 * Mounted strictly OUTSIDE <main> inside document.body so it never interferes with
 * production composition layers (#page, #shell, #caption, .brand) or CDP font checks on main.
 */

export function buildTweakOverlayScript({ initialOverrides = null, pageId = null, initialSelect = null, saveMode = 'binding' } = {}) {
  const config = JSON.stringify({
    initialOverrides: initialOverrides ?? { schema: 'LayoutOverrides/v1', pages: {} },
    pageId,
    initialSelect,
    saveMode,
  })
  return `(() => {
    const cfg = ${config};
    document.getElementById('mv-dev-tweak')?.remove();
    document.getElementById('mv-dev-tweak-box')?.remove();
    document.getElementById('mv-dev-tweak-style')?.remove();

    const style = document.createElement('style');
    style.id = 'mv-dev-tweak-style';
    style.textContent = [
      '#mv-dev-tweak-box{position:fixed;pointer-events:none;z-index:2147483645;border:2px solid #f29f3d;',
      'box-shadow:0 0 0 2px rgba(242,159,61,0.28),inset 0 0 0 1px rgba(255,255,255,0.45);border-radius:8px;display:none}',
      '#mv-dev-tweak-box-tag{position:absolute;left:-2px;top:-26px;padding:2px 8px;border-radius:6px 6px 0 0;',
      'background:#f29f3d;color:#141d29;font:800 12px/1.4 ui-monospace,SFMono-Regular,Menlo,monospace;white-space:nowrap}',
      '#mv-dev-tweak{position:fixed;top:min(290px,max(12px,calc(100vh - 340px)));right:18px;width:308px;max-height:calc(100vh - 24px);overflow-y:auto;z-index:2147483646;',
      'background:rgba(18,27,39,0.94);color:#f4efe4;border:1.5px solid #3c5470;border-radius:14px;',
      'box-shadow:0 14px 36px rgba(0,0,0,0.45);padding:14px;display:flex;flex-direction:column;gap:10px;',
      'font:600 13px/1.35 system-ui,-apple-system,sans-serif}',
      '#mv-dev-tweak .tw-head{display:flex;align-items:center;justify-content:space-between;gap:8px;',
      'border-bottom:1px solid #2e4259;padding-bottom:8px}',
      '#mv-dev-tweak .tw-title{font-weight:900;letter-spacing:.04em;color:#f29f3d;font-size:12px}',
      '#mv-dev-tweak .tw-page{font:700 11px ui-monospace,Menlo,monospace;color:#93aec9}',
      '#mv-dev-tweak .tw-chips{display:flex;flex-wrap:wrap;gap:5px;max-height:76px;overflow:auto}',
      '#mv-dev-tweak .tw-chip{border:1px solid #39506b;background:#1c2b3d;color:#d6e3f0;',
      'border-radius:999px;padding:3px 9px;font:700 11px ui-monospace,Menlo,monospace;cursor:pointer}',
      '#mv-dev-tweak .tw-chip.active{background:#f29f3d;color:#141d29;border-color:#f29f3d}',
      '#mv-dev-tweak .tw-grid{display:grid;grid-template-columns:76px 1fr;gap:7px 8px;align-items:center}',
      '#mv-dev-tweak label{color:#a8bfd6;font-size:12px;font-weight:700}',
      '#mv-dev-tweak .tw-ctrl{display:flex;align-items:center;gap:4px}',
      '#mv-dev-tweak input{width:74px;background:#101925;color:#fff;border:1px solid #3c5470;',
      'border-radius:6px;padding:4px 6px;font:700 12px ui-monospace,Menlo,monospace;text-align:right}',
      '#mv-dev-tweak button.tw-step{background:#23354a;color:#e7eff7;border:1px solid #3c5470;',
      'border-radius:6px;padding:4px 7px;font:800 11px ui-monospace,Menlo,monospace;cursor:pointer}',
      '#mv-dev-tweak .tw-actions{display:flex;align-items:center;justify-content:space-between;gap:8px;padding-top:6px;border-top:1px solid #2e4259}',
      '#mv-dev-tweak button.tw-btn{flex:1;border-radius:8px;padding:7px 10px;font-weight:800;font-size:12px;cursor:pointer;border:1px solid #3c5470;background:#223449;color:#eef4fa}',
      '#mv-dev-tweak button.tw-btn.primary{background:#3bc1a8;color:#0f2027;border-color:#3bc1a8}',
      '#mv-dev-tweak .tw-status{font:700 11px ui-monospace,Menlo,monospace;color:#7ee0c6;min-height:15px}'
    ].join('');
    document.head.append(style);

    const box = document.createElement('div');
    box.id = 'mv-dev-tweak-box';
    const boxTag = document.createElement('span');
    boxTag.id = 'mv-dev-tweak-box-tag';
    box.append(boxTag);
    document.body.append(box);

    const panel = document.createElement('aside');
    panel.id = 'mv-dev-tweak';
    panel.innerHTML =
      '<div class="tw-head"><span class="tw-title">DOM TWEAK · DRAFT</span><span class="tw-page" id="mv-tw-page"></span></div>' +
      '<div class="tw-chips" id="mv-tw-chips"></div>' +
      '<div class="tw-grid">' +
        '<label for="mv-tweak-x">X Offset</label><div class="tw-ctrl"><button type="button" class="tw-step" data-field="x" data-delta="-10">-10</button><input id="mv-tweak-x" type="number" step="1" min="-960" max="960"><button type="button" class="tw-step" data-field="x" data-delta="10">+10</button></div>' +
        '<label for="mv-tweak-y">Y Offset</label><div class="tw-ctrl"><button type="button" class="tw-step" data-field="y" data-delta="-10">-10</button><input id="mv-tweak-y" type="number" step="1" min="-540" max="540"><button type="button" class="tw-step" data-field="y" data-delta="10">+10</button></div>' +
        '<label for="mv-tweak-font">Font Size</label><div class="tw-ctrl"><button type="button" class="tw-step" data-field="fontSize" data-delta="-2">-2</button><input id="mv-tweak-font" type="number" step="1" min="12" max="240"><button type="button" class="tw-step" data-field="fontSize" data-delta="2">+2</button></div>' +
        '<label for="mv-tweak-spacing">Spacing</label><div class="tw-ctrl"><button type="button" class="tw-step" data-field="spacing" data-delta="-2">-2</button><input id="mv-tweak-spacing" type="number" step="1" min="0" max="160"><button type="button" class="tw-step" data-field="spacing" data-delta="2">+2</button></div>' +
      '</div>' +
      '<div class="tw-actions"><button type="button" class="tw-btn" id="mv-tweak-reset">Reset Node</button><button type="button" class="tw-btn primary" id="mv-tweak-save">Save JSON</button></div>' +
      '<div class="tw-status" id="mv-tweak-status">Click any [data-node-id] element</div>';
    document.body.append(panel);

    const overrides = {
      schema: 'LayoutOverrides/v1',
      pages: structuredClone(cfg.initialOverrides?.pages ?? {})
    };
    const baselines = new WeakMap();
    let selectedId = null;

    function activePageRoot() {
      return document.querySelector('#page > .mv-dom-page:not([hidden])');
    }
    function activePageId() {
      const root = activePageRoot();
      return root?.dataset.instanceId || root?.dataset.pageId || cfg.pageId || 'page';
    }
    function scale() {
      return Math.min(innerWidth / 1920, innerHeight / 1080);
    }
    function nodeEl(id) {
      const root = activePageRoot();
      if (!root || !id) return null;
      return root.querySelector('[data-node-id="' + CSS.escape(id) + '"]');
    }
    function captureBase(el) {
      if (el.__mvOverrideBaseline) {
        baselines.set(el, el.__mvOverrideBaseline);
        return el.__mvOverrideBaseline;
      }
      if (baselines.has(el)) return baselines.get(el);
      const base = {
        translate: el.style.translate,
        fontSize: el.style.fontSize,
        gap: el.style.gap,
        padding: el.style.padding,
        letterSpacing: el.style.letterSpacing,
        spacingVar: el.style.getPropertyValue('--mv-node-spacing'),
      };
      baselines.set(el, base);
      el.__mvOverrideBaseline = base;
      return base;
    }
    function applyLive(id, entry) {
      const el = nodeEl(id);
      if (!el) return;
      const base = captureBase(el);
      const s = scale();
      if (!entry || !Object.keys(entry).length) {
        el.style.translate = base.translate;
        el.style.fontSize = base.fontSize;
        el.style.gap = base.gap;
        el.style.padding = base.padding;
        el.style.letterSpacing = base.letterSpacing;
        if (base.spacingVar) el.style.setProperty('--mv-node-spacing', base.spacingVar);
        else el.style.removeProperty('--mv-node-spacing');
        delete el.dataset.mvOverridden;
        updateBox();
        return;
      }
      if (entry.x !== undefined || entry.y !== undefined) {
        el.style.translate = ((entry.x ?? 0) * s) + 'px ' + ((entry.y ?? 0) * s) + 'px';
      } else el.style.translate = base.translate;
      if (entry.fontSize !== undefined) el.style.fontSize = (entry.fontSize * s) + 'px';
      else el.style.fontSize = base.fontSize;
      if (entry.spacing !== undefined) {
        const px = (entry.spacing * s) + 'px';
        el.style.setProperty('--mv-node-spacing', px);
        if (el.namespaceURI === 'http://www.w3.org/2000/svg') el.style.letterSpacing = px;
        else if (getComputedStyle(el).display.includes('flex') || getComputedStyle(el).display.includes('grid')) {
          el.style.gap = px; el.style.padding = base.padding;
        } else {
          el.style.padding = px; el.style.gap = base.gap;
        }
      } else {
        if (base.spacingVar) el.style.setProperty('--mv-node-spacing', base.spacingVar);
        else el.style.removeProperty('--mv-node-spacing');
        el.style.gap = base.gap; el.style.padding = base.padding; el.style.letterSpacing = base.letterSpacing;
      }
      el.dataset.mvOverridden = '1';
      updateBox();
    }
    function updateBox() {
      const el = nodeEl(selectedId);
      if (!el) { box.style.display = 'none'; return; }
      const r = el.getBoundingClientRect();
      box.style.display = 'block';
      box.style.left = r.left + 'px';
      box.style.top = r.top + 'px';
      box.style.width = r.width + 'px';
      box.style.height = r.height + 'px';
      const entry = overrides.pages[activePageId()]?.[selectedId] ?? {};
      const parts = ['#' + selectedId];
      if (entry.x || entry.y) parts.push('(' + (entry.x ?? 0) + ',' + (entry.y ?? 0) + ')');
      if (entry.fontSize) parts.push(entry.fontSize + 'px');
      if (entry.spacing !== undefined) parts.push('gap:' + entry.spacing);
      boxTag.textContent = parts.join(' ');
    }
    function refreshChips() {
      const root = activePageRoot();
      const pageId = activePageId();
      document.getElementById('mv-tw-page').textContent = pageId;
      const chips = document.getElementById('mv-tw-chips');
      chips.replaceChildren();
      if (!root) return;
      const seen = new Set();
      for (const el of root.querySelectorAll('[data-node-id]')) {
        const id = el.dataset.nodeId;
        if (!id || seen.has(id) || el.dataset.tweakable === 'false') continue;
        seen.add(id);
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'tw-chip' + (id === selectedId ? ' active' : '');
        btn.dataset.chipId = id;
        btn.textContent = id;
        btn.addEventListener('click', () => select(id));
        chips.append(btn);
      }
    }
    function syncInputs() {
      const pageId = activePageId();
      const entry = overrides.pages[pageId]?.[selectedId] ?? {};
      const el = nodeEl(selectedId);
      const s = scale();
      const computedFont = el ? Math.round(parseFloat(getComputedStyle(el).fontSize) / s) : '';
      document.getElementById('mv-tweak-x').value = entry.x ?? 0;
      document.getElementById('mv-tweak-y').value = entry.y ?? 0;
      document.getElementById('mv-tweak-font').value = entry.fontSize ?? computedFont;
      document.getElementById('mv-tweak-spacing').value = entry.spacing ?? '';
    }
    function select(id) {
      selectedId = id;
      refreshChips();
      syncInputs();
      updateBox();
      document.getElementById('mv-tweak-status').textContent = id ? 'Selected: ' + id : 'Click any [data-node-id] element';
    }
    function setStatus(msg) {
      document.getElementById('mv-tweak-status').textContent = msg;
    }
    async function persist() {
      const clean = { schema: 'LayoutOverrides/v1', pages: {} };
      for (const [pid, nodes] of Object.entries(overrides.pages)) {
        const cleanNodes = {};
        for (const [nid, row] of Object.entries(nodes)) {
          if (row && Object.keys(row).length) cleanNodes[nid] = { ...row };
        }
        if (Object.keys(cleanNodes).length) clean.pages[pid] = cleanNodes;
      }
      const json = JSON.stringify(clean);
      if (typeof window.__mvPersistLayoutOverrides === 'function') {
        window.__mvPersistLayoutOverrides(json);
        setStatus('Saved layoutOverrides.json');
      } else if (cfg.saveMode === 'http') {
        const res = await fetch('/api/overrides', { method: 'POST', headers: { 'content-type': 'application/json' }, body: json });
        setStatus(res.ok ? 'Saved layoutOverrides.json' : 'Save failed');
      }
      return clean;
    }
    function updateField(field, rawValue, autoPersist = true) {
      if (!selectedId) return null;
      const pid = activePageId();
      overrides.pages[pid] ??= {};
      const entry = { ...(overrides.pages[pid][selectedId] ?? {}) };
      if (rawValue === '' || rawValue === null || rawValue === undefined) {
        delete entry[field];
      } else {
        const num = Number(rawValue);
        if (!Number.isFinite(num)) return null;
        entry[field] = num;
      }
      if (Object.keys(entry).length) overrides.pages[pid][selectedId] = entry;
      else delete overrides.pages[pid][selectedId];
      applyLive(selectedId, entry);
      syncInputs();
      if (autoPersist) void persist();
      return entry;
    }

    document.addEventListener('click', event => {
      if (panel.contains(event.target)) return;
      const stack = document.elementsFromPoint(event.clientX, event.clientY);
      const root = activePageRoot();
      if (!root) return;
      for (const hit of stack) {
        if (!root.contains(hit)) continue;
        const target = hit.closest('[data-node-id]');
        if (target && root.contains(target) && target.dataset.tweakable !== 'false') {
          select(target.dataset.nodeId);
          return;
        }
      }
    }, true);

    const fieldIds = { x: 'mv-tweak-x', y: 'mv-tweak-y', fontSize: 'mv-tweak-font', spacing: 'mv-tweak-spacing' };
    for (const [field, id] of Object.entries(fieldIds)) {
      document.getElementById(id).addEventListener('change', e => updateField(field, e.target.value, true));
    }
    for (const btn of panel.querySelectorAll('.tw-step')) {
      btn.addEventListener('click', () => {
        if (!selectedId) return;
        const field = btn.dataset.field;
        const delta = Number(btn.dataset.delta);
        const input = document.getElementById(fieldIds[field]);
        const cur = input.value === '' ? 0 : Number(input.value);
        updateField(field, cur + delta, true);
      });
    }
    function resetNode() {
      if (!selectedId) return null;
      const pid = activePageId();
      if (overrides.pages[pid]) delete overrides.pages[pid][selectedId];
      applyLive(selectedId, null);
      syncInputs();
      return persist();
    }
    document.getElementById('mv-tweak-reset').addEventListener('click', () => { void resetNode(); });
    document.getElementById('mv-tweak-save').addEventListener('click', () => { void persist(); });

    refreshChips();
    if (cfg.initialSelect) select(cfg.initialSelect);

    window.__mvDevTweak = {
      select,
      set(patch, autoPersist = true) {
        if (!selectedId) throw Error('no node selected');
        for (const [k, v] of Object.entries(patch)) updateField(k, v, false);
        if (autoPersist) return persist();
        return overrides;
      },
      reset: () => resetNode() ?? persist(),
      save: persist,
      state() {
        return { pageId: activePageId(), selectedId, overrides: structuredClone(overrides) };
      }
    };
  })()`
}
