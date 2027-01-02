// measure.js: mechanical UI checks, run inside the page.
//
//   agent-browser eval --stdin < measure.js          -> static report for <body>
//   agent-browser eval "acstackMeasure.run({scope: '#panel'})"
//   agent-browser eval "acstackMeasure.snapshot()"   -> record boxes
//   (change state: click, type, toggle)
//   agent-browser eval "acstackMeasure.jiggle({allow: ['.toast']})"
//
// Every finding is {rule, selector, actual, expected}. No dependencies.
(() => {
  const TOL = 0.5; // px rounding slack
  const px = (v) => Math.round(parseFloat(v) * 100) / 100;
  const near = (a, b) => Math.abs(a - b) <= TOL;

  function cssPath(el) {
    if (el.id) return `#${CSS.escape(el.id)}`;
    const tid = el.getAttribute('data-testid');
    const parts = [];
    for (let n = el; n && n.nodeType === 1 && n !== document.body; n = n.parentElement) {
      if (n.id) { parts.unshift(`#${CSS.escape(n.id)}`); break; }
      let part = n.tagName.toLowerCase();
      const cls = [...n.classList].slice(0, 2).map((c) => `.${CSS.escape(c)}`).join('');
      part += cls;
      const p = n.parentElement;
      if (p) {
        const same = [...p.children].filter((c) => c.tagName === n.tagName);
        if (same.length > 1) part += `:nth-of-type(${same.indexOf(n) + 1})`;
      }
      parts.unshift(part);
    }
    const path = parts.join(' > ') || el.tagName.toLowerCase();
    return tid ? `${path} [data-testid="${tid}"]` : path;
  }

  function visible(el) {
    if (!el.getClientRects().length) return false;
    const s = getComputedStyle(el);
    return s.visibility !== 'hidden' && s.display !== 'none';
  }

  function elements(scope) {
    const root = typeof scope === 'string' ? document.querySelector(scope) : scope || document.body;
    if (!root) throw new Error(`measure: no element matches scope ${scope}`);
    return [root, ...root.querySelectorAll('*')].filter((el) =>
      !['SCRIPT', 'STYLE', 'TEMPLATE', 'NOSCRIPT', 'BR'].includes(el.tagName) && !el.ownerSVGElement && visible(el)); // an icon's paths are its own drawing
  }

  // While a modal is open the page behind it is inert and covered, so checks run on the modal layer only.
  // shortcut: the last open modal in DOM order stands in for the top one; nested modals opened out of order are rare.
  function activeLayer(els) {
    const modal = [...document.querySelectorAll('dialog:modal,[aria-modal=true]')].filter(visible).pop();
    if (!modal || modal.contains(els[0])) return els;
    const popups = [...document.querySelectorAll(':popover-open')];
    return els.filter((el) => modal.contains(el) || popups.some((p) => p.contains(el)));
  }

  const ownText = (el) => [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
  // Line boxes of el's own text, so a wide block's empty area never counts as text.
  const textRects = (el) => [...el.childNodes].filter((n) => n.nodeType === 3 && n.textContent.trim()).flatMap((n) => {
    const range = document.createRange();
    range.selectNodeContents(n);
    return [...range.getClientRects()].filter((r) => r.width > 0 && r.height > 0);
  });

  // Tokens: custom properties declared on :root or html, resolved to px through a probe.
  function tokens(spacingAliases) {
    const names = new Set();
    const walk = (rules) => {
      for (const r of rules) {
        if (r.cssRules && !r.selectorText) { walk(r.cssRules); continue; }
        if (!r.selectorText) continue;
        // Short size names can also mean type or width. Only consider those used for spacing.
        // A shorthand containing var() can leave all its CSSOM longhands empty.
        for (const prop of new Set(['padding', 'margin', 'gap', ...r.style])) {
          if (!/^(padding|margin|gap|row-gap|column-gap)(-|$)/.test(prop)) continue;
          const value = r.style.getPropertyValue(prop);
          for (const [, name] of value.matchAll(/var\(\s*(--(?:x*[sl]|sm|md?|lg))\s*[,)]/g)) spacingAliases.add(name);
        }
        if (!/(^|,)\s*(:root|html)\s*(,|$)/.test(r.selectorText)) continue;
        for (const p of r.style) if (p.startsWith('--')) names.add(p);
      }
    };
    for (const sheet of document.styleSheets) {
      try { walk(sheet.cssRules); } catch { /* cross-origin sheet: unreadable */ }
    }
    const rootStyle = getComputedStyle(document.documentElement);
    const probe = document.createElement('div');
    probe.style.cssText = 'position:absolute;visibility:hidden;pointer-events:none';
    document.body.appendChild(probe);
    const out = [];
    for (const name of names) {
      const raw = rootStyle.getPropertyValue(name).trim();
      probe.style.width = '';
      probe.style.width = `var(${name})`;
      const w = getComputedStyle(probe).width;
      // Colors and unitless numbers are not lengths; CSS.supports rejects them.
      const length = CSS.supports('width', raw) && !/^\s*[\d.]+\s*$/.test(raw) && /px$/.test(w) ? px(w) : null;
      out.push({ name, raw, length });
    }
    probe.remove();
    return out;
  }

  function scales(toks) {
    const lengths = (re) => {
      const named = toks.filter((t) => t.length !== null && re.test(t.name)).map((t) => t.length);
      return named.length ? named : null;
    };
    const family = (s) => s.split(',')[0].trim().replace(/^["']|["']$/g, '').toLowerCase();
    const families = toks.filter((t) => /font|family/i.test(t.name) && t.length === null && /[a-z]/i.test(t.raw) && !/weight/i.test(t.name)).map((t) => family(t.raw));
    const weights = toks.filter((t) => /weight/i.test(t.name) && /^\d+$/.test(t.raw)).map((t) => +t.raw);
    // Tailwind v4 declares one --spacing unit; its scale has half steps (p-1.5 is 6px) and 1px (p-px).
    const unit = toks.find((t) => t.name === '--spacing' && t.length);
    // No matching tokens means no token scale: the caller falls back to page frequency,
    // never to unrelated length tokens such as --radius.
    return {
      fontSize: lengths(/font-?size|text|type|fs\b/i),
      spacing: lengths(/^--(?!spacing$).*(space|spacing|gap|pad|margin|inset|gutter|sp-)/i) || (unit ? [{ step: unit.length / 2 }, 1] : null),
      family: families.length ? families : null,
      weight: weights.length ? weights : null,
      familyOf: family,
    };
  }

  // Without tokens, the page's frequent values form the scale (used by 2+ elements).
  // Too few values (a lone component) make no scale: then nothing is judged.
  function frequentScale(values) {
    if (values.length < 10) return [];
    const counts = new Map();
    for (const v of values) counts.set(v, (counts.get(v) || 0) + 1);
    return [...counts].filter(([, c]) => c >= 2).map(([v]) => v);
  }
  // An empty scale (no tokens, nothing repeated) has no baseline to judge against.
  const inScale = (v, scale) => !scale.length || scale.some((s) =>
    s.step ? near(v, Math.round(v / s.step) * s.step) : typeof s === 'number' ? near(v, s) : s === v);
  const showScale = (scale) => scale[0]?.step ? `a multiple of ${scale[0].step}` : `one of ${[...new Set(scale)].sort((a, b) => a - b).join(', ')}`;

  const parsed = new Map(); // a page has few colours, and each parse needs a canvas
  function rgba(color) {
    if (parsed.has(color)) return parsed.get(color);
    const c = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
    c.clearRect(0, 0, 1, 1);
    c.fillStyle = color;
    c.fillRect(0, 0, 1, 1);
    const [r, g, b, a] = c.getImageData(0, 0, 1, 1).data;
    parsed.set(color, [r, g, b, a / 255]);
    return parsed.get(color);
  }
  const lum = ([r, g, b]) => {
    const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
  };
  function background(el) {
    const layers = [];
    for (let n = el; n; n = n.parentElement) {
      const s = getComputedStyle(n);
      if (s.backgroundImage !== 'none') return null; // gradient or image: cannot judge
      const c = rgba(s.backgroundColor);
      if (c[3] > 0) { layers.push(c); if (c[3] >= 1) break; }
    }
    let out = [255, 255, 255];
    for (const [r, g, b, a] of layers.reverse()) out = [r * a + out[0] * (1 - a), g * a + out[1] * (1 - a), b * a + out[2] * (1 - a)];
    return out;
  }

  // Words of the last rendered line of el's own text.
  function lastLineWords(el) {
    const words = [];
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const re = /\S+/g;
      let m;
      while ((m = re.exec(n.textContent))) {
        const range = document.createRange();
        range.setStart(n, m.index);
        range.setEnd(n, m.index + m[0].length);
        const rects = [...range.getClientRects()].filter((r) => r.width > 0);
        if (rects.length) words.push({ word: m[0], top: rects[rects.length - 1].top });
      }
    }
    if (!words.length) return null;
    const tops = [...new Set(words.map((w) => Math.round(w.top)))].sort((a, b) => a - b);
    const lines = [];
    for (const t of tops) if (!lines.length || t - lines[lines.length - 1] > 2) lines.push(t);
    if (lines.length < 2) return null;
    const last = lines[lines.length - 1];
    return words.filter((w) => Math.round(w.top) >= last - 2).map((w) => w.word);
  }

  const INTERACTIVE = 'a[href],button,input:not([type=hidden]),select,textarea,summary,[role=button],[role=link],[role=checkbox],[role=tab],[role=menuitem],[tabindex]:not([tabindex="-1"])';
  const role = (el) => `${el.tagName}|${[...el.classList].sort().join('.')}|${el.getAttribute('role') || ''}`;

  // A solid inset stripe can cross text or a control without moving its box.
  function insetOverlaps(els) {
    const violations = [];
    for (const el of els) {
      const s = getComputedStyle(el);
      const stripe = s.boxShadow.match(/^([^()]+\([^()]+\)) (-?[\d.]+)px 0px 0px 0px inset$/);
      if (!stripe || !+stripe[2] || !rgba(stripe[1])[3]) continue;
      const box = el.getBoundingClientRect();
      const offset = +stripe[2];
      const edge = offset > 0 ? box.left + px(s.borderLeftWidth) : box.right - px(s.borderRightWidth);
      const left = Math.min(edge, edge + offset), right = Math.max(edge, edge + offset);
      for (const child of [el, ...el.querySelectorAll('*')]) {
        if (!visible(child) || +getComputedStyle(child).opacity === 0) continue;
        const rects = child.matches('input,select,textarea,svg') ? [child.getBoundingClientRect()] : textRects(child);
        if (rects.some(r => Math.min(right, r.right) - Math.max(left, r.left) > TOL && r.bottom > box.top && r.top < box.bottom)) {
          violations.push({ rule: 'inset-overlap', selector: cssPath(el), actual: `${Math.abs(offset)}px stripe crosses ${cssPath(child)}`, expected: 'content clear of the inset stripe' });
          break;
        }
      }
    }
    return violations;
  }

  const painted = (s) => s.backgroundImage !== 'none' || rgba(s.backgroundColor)[3] > 0
    || ['Top', 'Right', 'Bottom', 'Left'].some((e) => px(s[`border${e}Width`]) > 0 && rgba(s[`border${e}Color`])[3] > 0);

  // Buttons near each other, whatever their parents: one height side by side, one width in a column.
  // reported: selectors whose height the same-parent check already judged.
  function buttonSizes(els, reported) {
    const layer = (el) => { while (el && !['absolute', 'fixed', 'sticky'].includes(getComputedStyle(el).position)) el = el.parentElement; return el; };
    // Only a painted box has edges to compare. Taller boxes are cards.
    const buttons = els.filter((el) => el.matches('button:not([role]), [role=button], a[href]:not([role])') && el.textContent.trim())
      .map((el) => ({ el, s: getComputedStyle(el), r: el.getBoundingClientRect() }))
      .filter(({ s, r }) => s.display !== 'inline' && r.height <= 56 && painted(s))
      .filter((b, _, all) => !all.some((o) => o !== b && b.el.contains(o.el))) // a clickable row around a button
      .map((b) => ({ ...b, layer: layer(b.el) }));
    const violations = [];
    const add = (rule, b, ref, dim) => violations.push({ rule, selector: cssPath(b.el), actual: `${px(b.r[dim])}px`, expected: `${px(ref.r[dim])}px, as on ${cssPath(ref.el)}` });
    const level = (a, b) => a !== b && a.layer === b.layer && a.r.top < b.r.bottom && b.r.top < a.r.bottom;
    const beside = (a, b) => level(a, b) && Math.max(a.r.left, b.r.left) - Math.min(a.r.right, b.r.right) <= Math.max(a.r.height, b.r.height);
    const twice = (a, b) => Math.max(a.r.width, b.r.width) > 2 * Math.min(a.r.width, b.r.width);
    const shared = (a, b) => { let n = a.el; while (!n.contains(b.el)) n = n.parentElement; return n; };

    // Heights: each run of neighbours against its most common height, the larger on a tie.
    const listRow = (a, b) => twice(a, b) && (a.r.width > b.r.width ? a : b).el.tagName === 'A'; // a link row with an action beside it
    const seen = new Set();
    for (const start of buttons) {
      if (seen.has(start)) continue;
      const row = [start]; seen.add(start);
      for (const a of row) for (const b of buttons) if (!seen.has(b) && beside(a, b) && !listRow(a, b)) { seen.add(b); row.push(b); }
      if (row.some((b) => reported.has(cssPath(b.el)))) continue;
      const count = (b) => row.filter((o) => near(o.r.height, b.r.height)).length;
      const ref = [...row].sort((a, b) => count(b) - count(a) || b.r.height - a.r.height)[0];
      for (const b of row) if (!near(b.r.height, ref.r.height)) add('sibling-height', b, ref, 'height');
    }

    // Widths: only buttons alone on their row. A wrapping group's last lines can hold one button each.
    const inRow = new Set(); const wraps = new Set();
    for (const a of buttons) for (const b of buttons) {
      if (!level(a, b)) continue;
      const box = shared(a, b); const s = getComputedStyle(box);
      // At any distance, a box whose buttons are all level is one row; otherwise it holds columns.
      if (beside(a, b) || buttons.every((o) => o === a || !box.contains(o.el) || level(a, o))) inRow.add(a);
      if (beside(a, b) && (/flex/.test(s.display) ? s.flexWrap !== 'nowrap' : !/grid/.test(s.display))) wraps.add(box);
    }
    const alone = buttons.filter((b) => !inRow.has(b) && ![...wraps].some((w) =>
      [...w.children].some((c) => c.contains(b.el) && c.textContent.trim() === b.el.textContent.trim()))); // a line of the group holds only the button
    for (const a of alone) {
      const gap = (b) => b.r.top - a.r.bottom;
      const below = alone.filter((b) => b !== a && b.layer === a.layer && gap(b) >= 0 && gap(b) <= 2 * a.r.height
        && (near(a.r.left, b.r.left) || near(a.r.right, b.r.right) || near(a.r.left + a.r.right, b.r.left + b.r.right)))
        .sort((x, y) => gap(x) - gap(y))[0];
      // Over twice as wide is a different kind of button, such as a full-width submit.
      if (!below || near(a.r.width, below.r.width) || twice(a, below)) continue;
      const [small, big] = a.r.width < below.r.width ? [a, below] : [below, a];
      add('sibling-width', small, big, 'width');
    }
    return violations;
  }

  // Visually adjacent buttons that are not DOM siblings: nested flex/grid containers with different gaps
  // create uneven spacing between controls that read as peers. Only near differences (within 2x) count;
  // a much larger gap is a deliberate separator or group break.
  function nestedGap(els) {
    const violations = [];
    // Find button-like controls with painted boxes.
    const buttons = els.filter((el) => el.matches('button:not([role]), [role=button], a[href]:not([role])') && el.textContent.trim())
      .map((el) => ({ el, r: el.getBoundingClientRect(), s: getComputedStyle(el) }))
      .filter(({ s, r }) => s.display !== 'inline' && r.height > 0 && r.height <= 56 && painted(s))
      .filter((b, _, all) => !all.some((o) => o !== b && b.el.contains(o.el)));
    if (buttons.length < 3) return violations;

    // Group into visual rows: buttons whose vertical centres are within 4px.
    const rowOf = (b) => Math.round((b.r.top + b.r.bottom) / 8) * 4;
    const byRow = new Map();
    for (const b of buttons) { const k = rowOf(b); byRow.set(k, [...(byRow.get(k) || []), b]); }

    for (const row of byRow.values()) {
      if (row.length < 3) continue;
      // Sort by left edge and check heights are similar (same-role peers).
      const sorted = [...row].sort((a, b) => a.r.left - b.r.left);
      const hs = sorted.map((b) => Math.round(b.r.height));
      const hMode = hs.reduce((a, h) => (hs.filter((x) => x === h).length > hs.filter((x) => x === a).length ? h : a), hs[0]);
      const peers = sorted.filter((b) => Math.abs(Math.round(b.r.height) - hMode) <= 4);
      if (peers.length < 3) continue;

      // Calculate visual gaps between all adjacent buttons in the row.
      const gaps = [];
      let hasNonSibling = false;
      for (let i = 1; i < peers.length; i++) {
        const a = peers[i - 1], b = peers[i];
        const isSibling = a.el.parentElement === b.el.parentElement && a.el.nextElementSibling === b.el;
        if (!isSibling) hasNonSibling = true;
        const gap = Math.round(b.r.left - a.r.right);
        // Only reasonable gaps, not overlapping and not a large deliberate separator (> 48px).
        if (gap >= 4 && gap <= 48) gaps.push({ a, b, gap, isSibling });
      }
      // Only report if at least one pair is not DOM siblings (otherwise uneven-gap covers it).
      if (gaps.length < 2 || !hasNonSibling) continue;

      // Check for uneven gaps.
      const gapVals = gaps.map((g) => g.gap);
      const gMode = gapVals.reduce((a, g) => (gapVals.filter((x) => x === g).length > gapVals.filter((x) => x === a).length ? g : a), gapVals[0]);
      for (const { a, b, gap, isSibling } of gaps) {
        // Report the non-sibling pairs with uneven gaps. Sibling pairs are covered by uneven-gap.
        // Only report near misses (within 2x), not deliberate breaks.
        if (!isSibling && gap !== gMode && gap <= 2 * gMode + 4 && Math.abs(gap - gMode) >= 2) {
          violations.push({
            rule: 'nested-gap',
            selector: cssPath(b.el),
            actual: `${gap}px after ${cssPath(a.el)}`,
            expected: `${gMode}px (the most common gap among visually adjacent controls)`
          });
        }
      }
    }
    return violations;
  }

  // Rows and controls against the host page around the scope: what the page already renders of the
  // same kind sets the row height, control size, radius, and focus ring that new work follows.
  const FIELD = 'input:not([type]),input[type=text],input[type=search],input[type=email],input[type=url],input[type=tel],input[type=number],input[type=password],input[type=date],textarea,[role=searchbox]';
  const MENU = 'select,button[aria-haspopup],[role=button][aria-haspopup],[role=combobox]:not(input)';
  const kindOf = (el) => (el.matches(MENU) ? 'menu' : el.matches(FIELD) ? 'field' : null);
  const mode = (vals) => { const c = new Map(); for (const x of vals) c.set(x, (c.get(x) || 0) + 1); return [...c].sort((a, b) => b[1] - a[1])[0]?.[0]; };
  // All of el's content sits on one line, so its height is padding and line height, not wrapped text.
  const oneLine = (el) => {
    const range = document.createRange(); range.selectNodeContents(el);
    const mids = [...range.getClientRects()].filter((r) => r.width > 0 && r.height > 0).map((r) => r.top + r.height / 2);
    return mids.length > 0 && Math.max(...mids) - Math.min(...mids) <= 4;
  };
  // Focus rings el shows on focus: its own outline, a new shadow, a recoloured border, and the same on a
  // close wrapper, at most 16px taller (a search box's :focus-within frame, not the form around it).
  function rings(el) {
    const h0 = el.getBoundingClientRect().height;
    const wrap = [el];
    for (let n = el.parentElement; n && wrap.length < 4 && n.getBoundingClientRect().height <= h0 + 16; n = n.parentElement) wrap.push(n);
    const read = () => wrap.map((n) => { const s = getComputedStyle(n); return {
      outline: s.outlineStyle !== 'none' && px(s.outlineWidth) > 0 && rgba(s.outlineColor)[3] > 0 ? s.outlineStyle : '',
      shadow: s.boxShadow, border: ['Top', 'Right', 'Bottom', 'Left'].map((e) => s[`border${e}Color`]).join() }; });
    const saved = wrap.map((n) => n.style.transition);
    wrap.forEach((n) => { n.style.transition = 'none'; }); // read the focused end state, not a transition's first frame
    const prev = document.activeElement;
    const a = read(); el.focus({ preventScroll: true }); const b = read();
    el.blur(); if (prev && prev !== document.body) prev.focus?.({ preventScroll: true });
    read(); wrap.forEach((n, i) => { n.style.transition = saved[i]; });
    const out = [];
    b.forEach((x, i) => {
      const who = i ? 'wrapper ' : '';
      if (x.outline && !a[i].outline) out.push(`${who}outline${x.outline === 'auto' ? ' (browser default)' : ''}`);
      if (x.shadow !== a[i].shadow && x.shadow !== 'none') out.push(`${who}shadow`);
      if (x.border !== a[i].border) out.push(`${who}border colour`);
    });
    return out;
  }

  function hostRhythm(els, opts) {
    const v = [];
    const inScope = new Set(els);
    const scoped = els[0] !== document.body;
    const page = scoped ? elements(document.body) : els;
    const box = new Map(); const get = (el) => box.get(el) || box.set(el, { s: getComputedStyle(el), r: el.getBoundingClientRect() }).get(el);
    const chrome = (el) => !!el.closest(CHROME);
    const level = (a, b) => get(a).r.top < get(b).r.bottom && get(b).r.top < get(a).r.bottom;

    // Rows: wide, short, single-line blocks with text that are list items, links, buttons, or padded or
    // painted boxes. Only lists that most rows fill count, so a stack of separate buttons is not one.
    const ROW = 'li,tr,[role=row],[role=option],[role=listitem],[role=treeitem],[role=menuitem]';
    const rows = page.filter((el) => { const { s, r } = get(el);
      return !['inline', 'contents'].includes(s.display) && !el.matches('input,select,textarea') && r.height >= 16 && r.height <= 96 && r.width >= 3 * r.height && el.textContent.trim()
        && (el.matches(ROW) || el.matches(INTERACTIVE) || px(s.paddingTop) + px(s.paddingBottom) > 0 || painted(s)) && oneLine(el); });

    // row-height: elements with the same tag, classes, and font size share one height across the page,
    // such as section headers in different sections. Side by side is sibling-height's job. Without classes
    // the key is only a tag, which elements styled for different places share.
    const byKey = new Map();
    for (const el of rows.filter((x) => x.classList.length)) { const k = `${role(el)}|${get(el).s.fontSize}|${chrome(el)}`; (byKey.get(k) || byKey.set(k, []).get(k)).push(el); }
    const h = (el) => Math.round(get(el).r.height);
    const odd = new Set();
    for (const group of byKey.values()) {
      if (group.length < 2) continue;
      const outside = group.filter((el) => !inScope.has(el));
      const ref = mode((outside.length ? outside : group).map(h));
      const refEl = (outside.length ? outside : group).find((el) => h(el) === ref);
      for (const el of group) {
        if (!inScope.has(el) || el === refEl || level(el, refEl) || Math.abs(get(el).r.height - get(refEl).r.height) <= 1) continue;
        odd.add(el);
        v.push({ rule: 'row-height', selector: cssPath(el), actual: `${px(get(el).r.height)}px`, expected: `${px(get(refEl).r.height)}px, as on ${cssPath(refEl)}, which has the same classes` });
      }
    }

    // Lists: a parent whose visible children are mostly rows, stacked, of any classes (a group header
    // button between task rows still belongs). Separators (an hr, a 1px rule) do not count either way.
    const sep = (el) => el.tagName === 'HR' || get(el).r.height <= 2;
    const isRow = new Set(rows);
    const all = [...new Set(rows.map((el) => el.parentElement).filter(Boolean))].map((p) => {
      const kids = [...p.children].filter((c) => visible(c) && !sep(c));
      return { p, kids, list: kids.filter((c) => isRow.has(c)) };
    }).filter(({ kids, list }) => list.length >= 2 && list.length * 2 > kids.length
      && list.every((a, i) => list.every((b, j) => i === j || !level(a, b))));

    // row-width: most rows fill their list, so a painted one that stops short reads as a partial row. A stack
    // whose items keep their own widths is not a list of rows.
    const filled = all.map((x) => {
      const ps = get(x.p).s;
      const inner = x.p.clientWidth - px(ps.paddingLeft) - px(ps.paddingRight);
      return { ...x, inner, full: x.list.filter((el) => get(el).r.width >= inner - 1) };
    }).filter(({ list, full }) => full.length * 2 > list.length);
    for (const { list, inner, full } of filled) {
      for (const el of list) if (inScope.has(el) && painted(get(el).s) && get(el).r.width < inner - 4) {
        v.push({ rule: 'row-width', selector: cssPath(el), actual: `${px(get(el).r.width)}px of the list's ${px(inner)}px`, expected: `the full width, as ${cssPath(full[0])}` });
      }
    }

    if (!scoped) return v;

    // row-rhythm: a list in the scope against the host page's longest list (the same row tag breaks a
    // tie), sidebars and navigation included. Rows repeat at their pitch (top to next top), so equal
    // heights with a wider gap still break the rhythm. Maybe deliberate (a settings list beside a dense
    // table), so it goes to review with the host named.
    // Pitch counts only neighbours with nothing but separators between them.
    const pitch = ({ kids }) => kids.slice(1).flatMap((el, i) => isRow.has(el) && isRow.has(kids[i]) ? [Math.round(get(el).r.top - get(kids[i]).r.top)] : []);
    const median = (xs) => [...xs].sort((a, b) => a - b)[xs.length >> 1];
    const hostLists = filled.filter((x) => x.list.every((el) => !inScope.has(el)) && pitch(x).length)
      .sort((a, b) => b.list.length - a.list.length);
    for (const x of filled.filter(({ list }) => list.every((el) => inScope.has(el)))) {
      const { p, list } = x;
      const host = hostLists.find((y) => y.list.length === hostLists[0].list.length && y.list[0].tagName === list[0].tagName) || hostLists[0];
      if (!host || list.some((el) => odd.has(el))) continue; // row-height already names the odd row
      const differ = (a, b) => a != null && b != null && Math.abs(a - b) > 4 && Math.max(a, b) / Math.min(a, b) > 1.2;
      const [mine, theirs] = [median(pitch(x)), mode(pitch(host))];
      const [tall, hostTall] = [median(list.map(h)), mode(host.list.map(h))];
      if (differ(mine, theirs) || differ(tall, hostTall)) {
        v.push({ rule: 'row-rhythm', judge: true, selector: cssPath(p), actual: `rows ${tall}px tall${mine == null ? '' : `, repeating every ${mine}px`}`,
          expected: `${hostTall}px rows every ${theirs}px, as ${cssPath(host.p)} on this page` });
      }
    }

    // control-match: each field or dropdown trigger in the scope against the same kind outside it.
    const controls = page.filter((el) => kindOf(el) && get(el).r.width > 0);
    const sig = (el) => { const { s, r } = get(el); return { height: `${px(r.height)}px`, radius: s.borderTopLeftRadius, 'font size': s.fontSize, border: `${s.borderTopWidth} ${s.borderTopStyle}` }; };
    const focusable = (el) => el.matches('input,textarea,select') && !el.disabled;
    const ringCache = new Map(); const ringsOf = (el) => ringCache.get(el) || ringCache.set(el, rings(el)).get(el);
    let probes = 0;
    for (const kind of ['field', 'menu']) {
      const host = controls.filter((el) => kindOf(el) === kind && !inScope.has(el));
      const mine = controls.filter((el) => kindOf(el) === kind && inScope.has(el));
      if (!mine.length) continue;
      const refSig = host.length ? mode(host.map((el) => JSON.stringify(sig(el)))) : null;
      const ref = host.find((el) => JSON.stringify(sig(el)) === refSig);
      const custom = host.find((el) => el.tagName !== 'SELECT');
      const focusRef = host.find(focusable);
      for (const el of mine) {
        if (kind === 'menu' && el.tagName === 'SELECT' && custom) {
          v.push({ rule: 'native-control', selector: cssPath(el), actual: 'a browser-native select', expected: `the page's own dropdown, as ${cssPath(custom)}` });
        }
        if (ref) {
          const a = sig(el); const b = JSON.parse(refSig);
          const diff = Object.keys(a).filter((k) => a[k] !== b[k]);
          if (diff.length) v.push({ rule: 'control-match', judge: true, selector: cssPath(el), actual: diff.map((k) => `${k} ${a[k]}`).join(', '),
            expected: `${diff.map((k) => `${k} ${b[k]}`).join(', ')}, as ${cssPath(ref)} on this page` });
        }
        // focus-ring: a browser ring on top of the app's own is two rings; otherwise follow the host's ring.
        if (opts.focus === false || !focusable(el) || probes++ >= 12) continue;
        const own = ringsOf(el);
        const theirs = focusRef ? ringsOf(focusRef) : null;
        const doubled = own.length > 1 && own.some((x) => x.includes('browser default'));
        if (theirs ? own.join() !== theirs.join() : doubled) {
          v.push({ rule: 'focus-ring', ...(!doubled && { judge: true }), selector: cssPath(el), actual: own.join(' + ') || 'no focus ring',
            expected: theirs ? `${theirs.join(' + ') || 'no ring'}, as ${cssPath(focusRef)} on this page` : 'one focus ring' });
        }
      }
    }
    return v;
  }

  // stacked-toolbar: on a wide screen, toolbar controls split over rows that would fit on one.
  // A bar is a short element whose visible children are all controls (or hold one) on one line.
  function stackedToolbars(els) {
    if (innerWidth < 1024) return [];
    const v = [];
    const inScope = new Set(els);
    const kids = (el) => [...el.children].filter((c) => visible(c) && c.tagName !== 'HR' && c.getBoundingClientRect().height > 2);
    // A control, or a wrapper (a search frame with its icon) whose text all sits inside its controls.
    const bare = (c) => { let t = c.textContent; for (const i of c.querySelectorAll(INTERACTIVE)) t = t.replace(i.textContent, ''); return !t.trim(); };
    const ctl = (c) => c.getBoundingClientRect().height <= 56 && (c.matches(INTERACTIVE) || (!!c.querySelector(INTERACTIVE) && bare(c)));
    const formy = (c) => c.matches('label,fieldset') || !!c.querySelector('label,fieldset');
    const levelR = (a, b) => a.top < b.bottom && b.top < a.bottom;
    const inner = (el) => { const s = getComputedStyle(el); return el.clientWidth - px(s.paddingLeft) - px(s.paddingRight); };
    // The width a control needs: a stretched one (flex-grow, block, width: 100%) at its max-content width.
    const need = (c) => {
      const w0 = c.getBoundingClientRect().width;
      if (!(+getComputedStyle(c).flexGrow > 0) && w0 < 0.9 * inner(c.parentElement)) return w0;
      const css = c.style.cssText;
      c.style.setProperty('flex', 'none', 'important'); c.style.setProperty('width', 'max-content', 'important');
      const w = c.getBoundingClientRect().width;
      c.style.cssText = css;
      return w;
    };
    const gapOf = (el, items) => {
      const g = px(getComputedStyle(el).columnGap);
      if (g > 0) return g;
      const rs = items.map((c) => c.getBoundingClientRect()).sort((a, b) => a.left - b.left);
      const gaps = rs.slice(1).filter((r, i) => levelR(r, rs[i])).map((r, i) => r.left - rs[i].right).filter((x) => x >= 0);
      return gaps.length ? Math.min(...gaps) : 0;
    };
    const lines = (items) => { const out = []; for (const c of items) { const r = c.getBoundingClientRect(); const l = out.find((x) => levelR(x[0].getBoundingClientRect(), r)); l ? l.push(c) : out.push([c]); } return out; };
    const report = (box, items, gapBox, rows) => {
      // A column of single controls (a nav, a button stack) is a list; a toolbar has a line of several.
      if (items.length < 3 || lines(items).every((l) => l.length < 2) || items.some(formy) || (box.closest('form') && !box.closest('[role=search]'))) return;
      const g = gapOf(gapBox, items);
      const needed = items.reduce((sum, c) => sum + need(c), 0) + g * (items.length - 1);
      const room = inner(box);
      if (needed <= room) v.push({ rule: 'stacked-toolbar', selector: cssPath(box), actual: `controls on ${rows} rows`, expected: `one row: they need ${Math.ceil(needed)}px of ${Math.floor(room)}px` });
    };
    for (const box of els) {
      const ks = kids(box);
      if (ks.length < 2) continue;
      // Wrapped: one container whose controls run onto two or more lines.
      const group = (k) => kids(k).length >= 2 && kids(k).every(ctl); // a bar of several controls, not one item
      if (ks.every(ctl) && !ks.some(group)) { const ls = lines(ks); if (ls.length > 1) report(box, ks, box, ls.length); continue; }
      // Stacked: consecutive bars under one parent.
      const bar = (b) => { const bk = kids(b); return b.getBoundingClientRect().height <= 64 && (ctl(b) && !bk.length || (bk.length && bk.every(ctl) && lines(bk).length === 1)); };
      for (let i = 0; i < ks.length; i++) {
        let j = i; while (j < ks.length && bar(ks[j])) j++;
        if (j - i >= 2 && ks.slice(i, j).every((b) => inScope.has(b))) {
          const run = ks.slice(i, j);
          const items = run.flatMap((b) => (kids(b).length ? kids(b) : [b]));
          report(box, items, run.find((b) => kids(b).length > 1) || box, run.length);
        }
        i = Math.max(i, j);
      }
    }
    return v;
  }

  // Hover and selected highlights. A script cannot hover, so hover backgrounds come from the style
  // rules: a rule whose selector holds :hover (or :focus-visible) and sets a background applies to
  // the elements its selector matches without the state.
  const STATE = /:(?:hover|focus-visible|focus-within|active)\b/g;
  // One stylesheet walk per run: three checks read the same hover rules.
  let hoverCache = null;
  const hoverBackgrounds = () => hoverCache ||= hoverRules();
  function hoverRules() {
    const out = [];
    const walk = (rules) => { for (const r of rules) {
      if (r.cssRules) walk(r.cssRules);
      if (!r.selectorText || !STATE.test(r.selectorText)) continue;
      STATE.lastIndex = 0;
      const bg = r.style.getPropertyValue('background-color') || r.style.getPropertyValue('background');
      if (!bg || /^(transparent|none|inherit|initial|unset)$/.test(bg.trim())) continue;
      for (const sel of r.selectorText.split(/,(?![^(]*\))/)) if (STATE.test(sel)) { STATE.lastIndex = 0; out.push({ base: sel.replace(STATE, '').trim() || '*', bg }); }
      STATE.lastIndex = 0;
    } };
    for (const sheet of document.styleSheets) { try { walk(sheet.cssRules); } catch { /* cross-origin sheet */ } }
    return out;
  }
  const hovers = (el) => hoverBackgrounds().some(({ base }) => { try { return el.matches(base); } catch { return false; } });
  // The colour a background value paints on el, resolving var() in el's context.
  function paintOf(el, value) {
    const css = el.style.cssText;
    el.style.setProperty('transition', 'none', 'important');
    el.style.setProperty('background', value, 'important');
    const s = getComputedStyle(el); const c = s.backgroundImage !== 'none' ? 'image' : s.backgroundColor;
    el.style.cssText = css;
    return c;
  }
  const SELECTED = '[aria-selected=true],[aria-current]:not([aria-current=false]),[aria-pressed=true],[data-state=active],[data-selected=true]';
  function highlights(els) {
    const v = [];
    const rules = hoverBackgrounds();
    const hoverPaint = (el) => {
      for (const { base, bg } of rules) {
        let hit = false; try { hit = el.matches(base); } catch { /* selector the engine rejects without the state */ }
        if (!hit) continue;
        const c = paintOf(el, bg);
        if (c === 'image' || rgba(c)[3] > 0.04) return c;
      }
      return null;
    };
    const restPainted = (el) => painted(getComputedStyle(el));
    const states = [];
    for (const el of els) {
      if (!el.matches(INTERACTIVE + ',' + SELECTED) || !el.textContent.trim()) continue;
      if (el.matches(SELECTED) && restPainted(el)) states.push({ el, state: 'selected' });
      else if (!restPainted(el) && hoverPaint(el)) states.push({ el, state: 'hover' });
    }
    for (const { el, state } of states) {
      const r = el.getBoundingClientRect();
      if (r.height < 16 || r.height > 72) continue;
      const s = getComputedStyle(el);
      // A chip or pill is a shape of its own, not a row highlight.
      if (px(s.borderTopLeftRadius) >= r.height / 2 - 1) continue;

      // flush-text: the highlight's text and icons need room from its edges. Text a truncating box clips
      // (an ellipsis label) counts only up to that box.
      const clipOf = (n) => {
        let left = -Infinity; let right = Infinity;
        for (let a = n.parentElement; a && el.contains(a); a = a.parentElement) {
          if (getComputedStyle(a).overflowX === 'visible') continue;
          const b = a.getBoundingClientRect(); left = Math.max(left, b.left); right = Math.min(right, b.right);
        }
        return { left, right };
      };
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      const rects = [];
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        const host = n.parentElement;
        if (!n.textContent.trim() || !visible(host) || +getComputedStyle(host).opacity === 0) continue; // a hidden width-reserving copy or spinner label
        const range = document.createRange(); range.selectNodeContents(n);
        const c = clipOf(n);
        rects.push(...[...range.getClientRects()].filter((x) => x.width > 0).map((x) => ({ left: Math.max(x.left, c.left), right: Math.min(x.right, c.right), what: 'text' })));
      }
      for (const m of el.querySelectorAll('svg,img')) {
        if (m.parentElement.closest('svg') || !visible(m)) continue;
        const b = m.getBoundingClientRect();
        if (b.width >= 4) rects.push({ left: b.left, right: b.right, what: 'icon' });
      }
      if (rects.some((x) => x.what === 'text')) {
        const first = rects.reduce((a, b) => (b.left < a.left ? b : a)); const last = rects.reduce((a, b) => (b.right > a.right ? b : a));
        const left = first.left - r.left - px(s.borderLeftWidth);
        const right = r.right - px(s.borderRightWidth) - last.right;
        const tight = left < 4 ? ['left', left, first.what] : right < 4 ? ['right', right, last.what] : null;
        if (tight) v.push({ rule: 'flush-text', selector: cssPath(el), actual: `${state} background with ${tight[2]} ${px(Math.max(0, tight[1]))}px from its ${tight[0]} edge`, expected: 'an inset, such as the padding of the rows around it' });
      }

      // partial-highlight: the row this box sits in is the nearest wider ancestor of the same height.
      let row = el.parentElement;
      while (row && row !== document.body) {
        const rr = row.getBoundingClientRect();
        if (Math.abs(rr.height - r.height) > 2) { row = null; break; }
        if (rr.width >= r.width + 8) break;
        row = row.parentElement;
      }
      if (!row || row === document.body) continue;
      // A toolbar button is its own control; a row highlight is the row's main part.
      if (r.width < row.getBoundingClientRect().width / 2) continue;
      // A row that paints itself in the same state carries the highlight across its full width.
      let whole = false;
      for (let n = row; n && n !== el; n = n.parentElement) if (restPainted(n) && state === 'selected' || hoverPaint(n)) { whole = true; break; }
      if (whole) continue;
      const rr = row.getBoundingClientRect();
      // The rest of the row: a bare icon control right beside the box reads as part of the same row.
      const beside = [...row.querySelectorAll(INTERACTIVE)].filter((c) => !el.contains(c) && !c.contains(el) && visible(c)).find((c) => {
        const cr = c.getBoundingClientRect();
        const gap = cr.right <= r.left ? r.left - cr.right : cr.left >= r.right ? cr.left - r.right : -1;
        return gap >= 0 && gap < 2 && Math.abs(cr.height - r.height) <= 2 && !restPainted(c) && c.textContent.trim().length <= 2; // an icon, or a glyph such as +
      });
      if (beside) {
        const cr = beside.getBoundingClientRect();
        v.push({ rule: 'partial-highlight', selector: cssPath(el), actual: `${state} background covers ${px(r.width)}px of the ${px(rr.width)}px row; ${cssPath(beside)} takes ${px(cr.width)}px beside it unpainted`,
          expected: 'the highlight spans the row, or the icon control gets its own visible boundary or a gap' });
      } else {
        const l = r.left - rr.left; const rt = rr.right - r.right;
        // A control in the uncovered part (a trailing menu or count button) is a separate control.
        const other = [...row.querySelectorAll(INTERACTIVE)].some((c) => !el.contains(c) && !c.contains(el) && visible(c));
        if (other) continue;
        // An inset highlight with even margins is a deliberate rounded hover; a lopsided one is a slip.
        if (Math.abs(l - rt) > 2 && Math.max(l, rt) >= 8) v.push({ rule: 'partial-highlight', judge: true, selector: cssPath(el),
          actual: `${state} background covers ${px(r.width)}px of the ${px(rr.width)}px row (${px(l)}px left, ${px(rt)}px right uncovered)`, expected: 'the highlight spans the row or keeps even margins' });
      }
    }
    return v;
  }

  // Toolbars mixing control groups (segmented buttons) with standalone controls: every visible box shares one height and centre line.
  function groupAlign(els) {
    const v = [];
    const boxed = (el) => { const s = getComputedStyle(el); return painted(s) || px(s.borderTopWidth) > 0 || s.boxShadow !== 'none' || hovers(el); };
    for (const bar of els) {
      const s = getComputedStyle(bar);
      if (!/flex/.test(s.display) || !/^row/.test(s.flexDirection) || /^wrap/.test(s.flexWrap)) continue;
      const kids = [...bar.children].filter((k) => visible(k) && k.getBoundingClientRect().height <= 56);
      // A group paints its own track, or (an unpainted role=group) its buttons paint themselves: the painted
      // box is the track, or the band its painted buttons cover. Pseudo-element hit areas never count.
      const paintedBox = (g) => {
        if (boxed(g)) return g.getBoundingClientRect();
        if (!g.matches('[role=group],[role=radiogroup],[role=toolbar]')) return null; // a tab list or nav is not a segmented control
        const bs = [...g.querySelectorAll(INTERACTIVE)].filter((b) => visible(b) && boxed(b)).map((b) => b.getBoundingClientRect());
        if (bs.length < 2) return null;
        const top = Math.min(...bs.map((b) => b.top)); const bottom = Math.max(...bs.map((b) => b.bottom));
        return { top, bottom, height: bottom - top };
      };
      const groups = kids.filter((k) => !k.matches(INTERACTIVE) && k.querySelectorAll(INTERACTIVE).length >= 2 && paintedBox(k));
      const singles = kids.filter((k) => k.matches(INTERACTIVE) && boxed(k));
      if (!groups.length || !singles.length) continue;
      const rect = (k) => (groups.includes(k) ? paintedBox(k) : k.getBoundingClientRect());
      const h = mode(groups.map((g) => px(rect(g).height))); const mid = mode(groups.map((g) => px((rect(g).top + rect(g).bottom) / 2)));
      for (const k of singles) {
        const r = rect(k); const dy = px((r.top + r.bottom) / 2 - mid); const dh = px(r.height - h);
        const off = [Math.abs(dh) > 1 && `${px(r.height)}px tall`, Math.abs(dy) > 1 && `centre ${Math.abs(dy)}px ${dy > 0 ? 'lower' : 'higher'}`].filter(Boolean);
        if (off.length) v.push({ rule: 'group-align', selector: cssPath(k), actual: `${off.join(', ')} beside ${h}px control groups`, expected: `${h}px tall on the groups' centre line` });
      }
    }
    return v;
  }

  // Controls slightly off centre, whatever their tags: a row between two lines with uneven space above and below
  // (up to 4px off; more is a heading set closer to its content), or a control beside a one-line text field (up to 8px). Either can be deliberate, so both are for a judge.
  function offCentre(els) {
    const v = [];
    const add = (el, actual, expected) => v.push({ rule: 'misaligned', judge: true, selector: cssPath(el), actual, expected });
    const slip = (d, max) => Math.abs(d) > 1 && Math.abs(d) <= max;
    const TEXTBOX = `${FIELD},[contenteditable]:not([contenteditable=false])`;
    const controls = els.filter((el) => el.matches(`${TEXTBOX},${MENU},button:not([role=tab]),[role=button]`) && getComputedStyle(el).position !== 'absolute')
      .map((el) => ({ el, r: el.getBoundingClientRect() })).filter(({ r }) => r.height >= 16 && r.height <= 56);
    if (!controls.length) return v;
    const mid = (r) => (r.top + r.bottom) / 2;
    const level = (a, b) => a.top < b.bottom && b.top < a.bottom;
    /** Ancestors of el low enough to hold one row of controls, nearest first. */
    const bandsOf = (el) => { const out = []; for (let n = el.parentElement; n && n !== document.body && n.getBoundingClientRect().height <= 88; n = n.parentElement) out.push(n); return out; };

    const oneLineField = ({ el, r }) => {
      if (!el.matches(TEXTBOX)) return false;
      const s = getComputedStyle(el);
      const text = r.height - px(s.paddingTop) - px(s.paddingBottom) - px(s.borderTopWidth) - px(s.borderBottomWidth);
      return text < 2 * (parseFloat(s.lineHeight) || 1.2 * parseFloat(s.fontSize)); // else grown to several lines
    };
    const fields = controls.filter(oneLineField);
    for (const field of fields) {
      const { el, r } = field;
      const beside = (o) => o.el !== el && level(o.r, r) && (o.r.left >= r.right - 1 || o.r.right <= r.left + 1) && o.r.height > 0.6 * r.height; // not a stepper's half
      const row = bandsOf(el).find((n) => controls.some((o) => beside(o) && n.contains(o.el)));
      for (const o of row ? controls.filter((x) => beside(x) && row.contains(x.el)) : []) {
        if (o.el.matches(TEXTBOX) && fields.indexOf(o) < fields.indexOf(field)) continue; // a pair already compared, or a field of several lines
        const d = px(mid(o.r) - mid(r));
        if (slip(d, 8)) add(o.el, `centre ${Math.abs(d)}px ${d > 0 ? 'lower' : 'higher'} than the one-line field beside it`, `the centre line of ${cssPath(el)}`);
      }
    }

    // Horizontal lines: drawn borders of wide boxes.
    const lines = els.flatMap((el) => {
      const r = el.getBoundingClientRect(); const s = getComputedStyle(el);
      if (r.width < 48 || el.matches(INTERACTIVE)) return [];
      return ['Top', 'Bottom'].flatMap((side) => {
        const w = px(s[`border${side}Width`]);
        if (!w || s[`border${side}Style`] === 'none' || rgba(s[`border${side}Color`])[3] === 0) return [];
        const top = side === 'Top' ? r.top : r.bottom - w;
        return [{ top, bottom: top + w, left: r.left, right: r.right }];
      });
    });
    const judged = new Set();
    for (const { el } of controls) for (const band of bandsOf(el)) {
      const b = band.getBoundingClientRect();
      const across = lines.filter((l) => l.left <= b.left + 1 && l.right >= b.right - 1);
      const above = across.find((l) => l.bottom >= b.top - 1 && l.top <= b.top + 1); const below = across.find((l) => l.top <= b.bottom + 1 && l.bottom >= b.bottom - 1);
      if (!above || !below || above === below) continue;
      const inside = controls.filter((c) => band.contains(c.el));
      const tall = inside.reduce((x, c) => (c.r.height > x.r.height ? c : x));
      if (judged.has(tall.el)) break;
      judged.add(tall.el);
      const pieces = [...inside.map((c) => c.r), ...els.filter((x) => band.contains(x) && ownText(x)).flatMap(textRects)];
      if (!pieces.every((p) => pieces.every((q) => level(p, q)))) break; // more than one row
      const [over, under] = [px(tall.r.top - above.bottom), px(below.top - tall.r.bottom)];
      if (over > 1 && under > 1 && slip((over - under) / 2, 4)) add(band, `${over}px above and ${under}px below its row of controls`, 'equal space between the lines above and below');
      break;
    }
    return v;
  }

  // Wrapped toolbars: a last item left alone on its line, room held by an invisible slot, and neighbours centred between lines.
  function wrapChecks(els) {
    const v = [];
    const shows = (e) => {
      if (!visible(e) || +getComputedStyle(e).opacity === 0) return false;
      const s = getComputedStyle(e); const r = e.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && (painted(s) || px(s.borderTopWidth) > 0 || ownText(e) || e.matches('svg,img,input,select,textarea,video,canvas') || [...e.children].some(shows));
    };
    for (const el of els) {
      const s = getComputedStyle(el);
      if (!/flex/.test(s.display) || !/^wrap/.test(s.flexWrap)) continue;
      const kids = [...el.children].filter(shows);
      const lines = [];
      for (const k of kids) { const r = k.getBoundingClientRect(); const l = lines.find((x) => Math.abs(x.top - r.top) <= 2); if (l) l.items.push(r); else lines.push({ top: r.top, items: [r] }); }
      if (lines.length < 2) continue;
      lines.sort((a, b) => a.top - b.top);
      const last = lines[lines.length - 1]; const orphan = last.items.length === 1 && lines[lines.length - 2].items.length >= 2 ? last.items[0] : null;
      // The toolbar row holding the wrapped group: the nearest flex-row ancestor within three levels.
      let node = el; let row = null;
      for (let i = 0; i < 3 && node.parentElement; i++, node = node.parentElement) {
        const ps = getComputedStyle(node.parentElement);
        if (/flex/.test(ps.display) && /^row/.test(ps.flexDirection) && [...node.parentElement.children].length > 1) { row = node.parentElement; break; }
      }
      const sibs = row ? [...row.children].filter((k) => k !== node && k.getClientRects().length) : []; // hidden slots included: they still take room
      const slot = sibs.find((k) => !shows(k) && k.getBoundingClientRect().width >= 16);
      const gap = px(s.columnGap) || 0;
      if (slot) {
        const w = px(slot.getBoundingClientRect().width);
        v.push({ rule: 'hidden-slot', selector: cssPath(slot), actual: `an invisible ${w}px slot holds room while ${cssPath(el)} wraps onto ${lines.length} lines${orphan && orphan.width + gap <= w ? ', and its last item would fit in that room' : ''}`, expected: 'no space reserved for hidden content, or the wrapped items given the room' });
      } else if (orphan) {
        v.push({ rule: 'wrap-orphan', judge: true, selector: cssPath(el), actual: `its last item wraps alone onto line ${lines.length}`, expected: 'items balanced across lines, or one line when there is room' });
      }
      // Neighbours centred on the whole wrapped block sit between its lines.
      const mids = lines.map((l) => l.top + Math.max(...l.items.map((r) => r.height)) / 2);
      for (const k of sibs) {
        if (!shows(k)) continue;
        const r = k.getBoundingClientRect();
        if (r.height > 56 || r.height >= (lines[lines.length - 1].top - lines[0].top)) continue;
        const cy = (r.top + r.bottom) / 2;
        if (cy > mids[0] + 4 && cy < mids[mids.length - 1] - 4 && mids.every((m) => Math.abs(cy - m) > 4)) {
          v.push({ rule: 'wrap-centre', selector: cssPath(k), actual: `centred between the ${lines.length} lines of ${cssPath(el)}`, expected: 'aligned with its first line (align-items: flex-start or baseline on the row)' });
        }
      }
    }
    return v;
  }

  // A label or heading over a form control starts on the same left edge as what it labels.
  function labelInsets(els) {
    const v = [];
    const FORM = FIELD + ',' + MENU;
    const leftOf = (e) => {
      if (e.matches(INTERACTIVE)) return e.getBoundingClientRect().left;
      const t = ownText(e) && textRects(e)[0];
      if (t) return t.left;
      for (const k of e.children) if (visible(k)) { const l = leftOf(k); if (l != null) return l; }
      return null;
    };
    for (const el of els) {
      if (!ownText(el) || el.matches(INTERACTIVE) || el.querySelector(INTERACTIVE) || el.textContent.trim().length > 40) continue;
      const rects = textRects(el);
      if (rects.length !== 1) continue;
      const next = el.nextElementSibling || (el.parentElement.children.length === 1 ? el.parentElement.nextElementSibling : null);
      if (!next || !visible(next) || !(next.matches(FORM) || next.querySelector(FORM))) continue;
      const b = next.getBoundingClientRect();
      if (b.top < rects[0].bottom - 1 || b.top > el.getBoundingClientRect().bottom + 16) continue;
      const target = leftOf(next);
      const d = target == null ? 0 : px(rects[0].left - target);
      if (Math.abs(d) > 2 && Math.abs(d) <= 12) v.push({ rule: 'label-inset', judge: true, selector: cssPath(el), actual: `text ${Math.abs(d)}px ${d > 0 ? 'right' : 'left'} of the left edge of ${cssPath(next)} below it`, expected: 'the label and what it labels on one left edge' });
    }
    return v;
  }

  // column-inset: content after a heading, in the heading's column, whose visible left edge sits 4-64px right
  // of the heading's text with nothing drawn to explain it, such as a figure's 40px browser margin.
  // Painted, bordered, or shadowed boxes (cards, callouts), lists, quotes, and definitions indent on purpose.
  const HEADING = 'h1,h2,h3,h4,h5,h6,[role=heading]';
  const rank = (el) => +(el.tagName[1] || el.getAttribute('aria-level') || 2);
  const drawn = (s) => painted(s) || ['Top', 'Right', 'Bottom', 'Left'].some((d) => px(s[`border${d}Width`]) > 0) || s.boxShadow !== 'none';
  const INDENTS = 'ul,ol,li,dl,dd,blockquote,menu,pre,table';
  const uaDefault = new Map();
  const defaultMargin = (tag) => {
    if (!uaDefault.has(tag)) {
      const probe = document.createElement(tag);
      probe.style.setProperty('all', 'revert');
      document.body.append(probe);
      uaDefault.set(tag, px(getComputedStyle(probe).marginLeft));
      probe.remove();
    }
    return uaDefault.get(tag);
  };
  // The left edge of what S shows: its leftmost left-aligned text or media, or a boxed descendant's own edge.
  function contentLeft(S) {
    let left = Infinity; let n = 0;
    const walk = (e) => {
      for (const k of e.children) {
        if (++n > 80 || !visible(k)) continue;
        const s = getComputedStyle(k);
        if (s.position === 'absolute' || s.position === 'fixed') continue;
        if (drawn(s) || k.matches('img,svg,video,canvas,picture,iframe,input,select,textarea,button')) { left = Math.min(left, k.getBoundingClientRect().left); continue; }
        if (ownText(k) && /^(start|left|justify|-webkit-auto)$/.test(s.textAlign)) for (const r of textRects(k)) left = Math.min(left, r.left);
        walk(k);
      }
    };
    if (ownText(S) && /^(start|left|justify)$/.test(getComputedStyle(S).textAlign)) for (const r of textRects(S)) left = Math.min(left, r.left);
    walk(S);
    return left;
  }
  function columnInsets(els) {
    const v = [];
    const inScope = new Set(els);
    for (const h of els) {
      if (!h.matches(HEADING) || !ownText(h) && !h.textContent.trim()) continue;
      let hl = Math.min(contentLeft(h), ...textRects(h).map((r) => r.left));
      if (!Number.isFinite(hl)) hl = h.getBoundingClientRect().left;
      // The column: the heading's own siblings, then its unboxed wrapper's (a header holding the title and intro).
      for (let at = h, up = 0; at && up < 2; at = at.parentElement, up++) {
        if (up && (drawn(getComputedStyle(at)) || contentLeft(at) < hl - 1)) break; // a wrapper the heading is itself indented in
        let ended = false;
        for (let S = at.nextElementSibling; S; S = S.nextElementSibling) {
          if (!inScope.has(S) || !visible(S)) continue;
          // The next section, or a subheading that answers for what follows it. A title inside a box is the box's content.
          const sub = S.querySelector(HEADING);
          if (S.matches(HEADING) || sub && rank(sub) <= rank(h)) { ended = true; break; }
          const s = getComputedStyle(S);
          if (S.matches(INDENTS) || drawn(s) || s.position === 'absolute' || s.position === 'fixed' || s.float !== 'none') continue;
          const d = px(contentLeft(S) - hl);
          if (!(d >= 4 && d <= 64)) continue;
          const ml = px(s.marginLeft); const ua = ml > 0 && ml === defaultMargin(S.tagName.toLowerCase());
          if (sub && !ua) continue; // an author-indented subsection, its subheading indented with its content
          const cause = ua ? `its browser-default margin-left ${ml}px` : ml >= d - 1 ? `margin-left ${ml}px` : px(s.paddingLeft) >= d - 1 ? `padding-left ${px(s.paddingLeft)}px with nothing drawn` : 'an inner offset';
          v.push({ rule: 'column-inset', ...(ua ? {} : { judge: true }), selector: cssPath(S),
            actual: `content starts ${d}px right of the heading ${cssPath(h).split(' > ').pop()} (x ${Math.round(hl + d)} vs ${Math.round(hl)}), from ${cause}`,
            expected: 'one left edge with its heading, or a visible group (a background, border, or quote) for the indent' });
        }
        if (ended) break;
      }
    }
    return v;
  }

  // Icon-only controls: the drawn icon sits on the control's centre, and the cursor follows the page.
  function iconChecks(els) {
    const v = [];
    const clickable = 'button,[role=button],a[href]';
    const icons = els.filter((e) => e.matches(clickable) && !e.innerText.trim() && e.querySelector('svg,img'));
    for (const el of icons) {
      const r = el.getBoundingClientRect();
      if (r.width < 12 || r.height < 12 || r.width > 64 || r.height > 64) continue;
      // An offset shows only against a visible box: painted at rest, selected, or on hover.
      if (!painted(getComputedStyle(el)) && !hovers(el)) continue;
      // The drawing, not the svg box: the largest shape or image inside (a badge dot is smaller).
      const parts = [...el.querySelectorAll('img,svg path,svg circle,svg rect,svg polygon,svg ellipse,svg line,svg polyline,svg use,svg text')]
        .map((p) => p.getBoundingClientRect()).filter((b) => b.width > 0 || b.height > 0);
      if (!parts.length) continue;
      const big = Math.max(...parts.map((b) => b.width * b.height));
      const main = parts.filter((b) => b.width * b.height >= big / 4); // an icon drawn in several shapes
      const box = { left: Math.min(...main.map((b) => b.left)), right: Math.max(...main.map((b) => b.right)), top: Math.min(...main.map((b) => b.top)), bottom: Math.max(...main.map((b) => b.bottom)) };
      const dx = (box.left + box.right) / 2 - (r.left + r.right) / 2;
      const dy = (box.top + box.bottom) / 2 - (r.top + r.bottom) / 2;
      const off = [Math.abs(dx) > 2 && `${px(Math.abs(dx))}px ${dx < 0 ? 'left' : 'right'}`, Math.abs(dy) > 2 && `${px(Math.abs(dy))}px ${dy < 0 ? 'up' : 'down'}`].filter(Boolean);
      if (off.length) v.push({ rule: 'icon-centre', selector: cssPath(el), actual: `icon centre ${off.join(' and ')} of the ${px(r.width)}x${px(r.height)}px control's centre`, expected: 'the icon centred in its control' });
    }
    // icon-cursor: advisory, and only where the page's other controls already show a pointer.
    const others = [...document.querySelectorAll(clickable)].filter((e) => visible(e) && !icons.includes(e));
    const pointers = others.filter((e) => getComputedStyle(e).cursor === 'pointer').length;
    if (others.length >= 3 && pointers * 2 > others.length) {
      for (const el of icons) if (/^(auto|default)$/.test(getComputedStyle(el).cursor) && !el.matches(':disabled,[aria-disabled=true]')) {
        v.push({ rule: 'icon-cursor', judge: true, selector: cssPath(el), actual: `cursor ${getComputedStyle(el).cursor}`, expected: `pointer, as ${pointers} of the page's ${others.length} other controls show` });
      }
    }
    return v;
  }

  // Scrollers: an overlay bar covers edge content, a classic bar that comes and goes moves it, and a bar grows on hover.
  const RAIL = 8; // an overlay scrollbar's width at rest
  const styled = (el, css, fn) => {
    const old = el.style.cssText;
    for (const [k, val] of Object.entries(css)) el.style.setProperty(k, val, 'important');
    try { return fn(); } finally { el.style.cssText = old; }
  };
  function scrollbars(els) {
    const v = [];
    const scrollers = els.filter((el) => {
      if (el.matches('html,body,textarea,select')) return false;
      const s = getComputedStyle(el);
      return /auto|scroll/.test(s.overflowY) && s.scrollbarWidth !== 'none' && el.clientHeight >= 48 && el.clientWidth >= 48;
    });
    probes.scrollers = scrollers.length;
    if (!scrollers.length) return v; // no probe, stylesheet walk, or reflows without a scroller
    const probe = document.createElement('div');
    probe.style.cssText = 'position:absolute;top:-999px;width:100px;height:50px;overflow:scroll';
    document.body.append(probe);
    const native = probe.offsetWidth - probe.clientWidth; // 0 when the browser's own bars are hidden or overlay
    const bar = native || 15; // assume a classic 15px bar for the shift check
    probe.remove();
    const inScope = new Set(els);
    // Scrollbar rules: sizes at rest, and the hover rules that change them.
    const rest = new Map(); const hover = [];
    const SIZE = ['width', 'height', 'border-top-width', 'border-left-width', 'scrollbar-width'];
    const walk = (rules) => { for (const r of rules) {
      if (r.cssRules) walk(r.cssRules);
      for (const sel of (r.selectorText || '').split(/,(?![^(]*\))/)) {
        const props = SIZE.filter((p) => r.style.getPropertyValue(p));
        if (!props.length || !(/::-webkit-scrollbar/.test(sel) || props.includes('scrollbar-width'))) continue;
        const key = sel.replace(/:hover\b/g, '').trim();
        if (/:hover\b/.test(sel)) hover.push({ sel: sel.trim(), key, r, props });
        else rest.set(key, r);
      }
    } };
    for (const sheet of document.styleSheets) { try { walk(sheet.cssRules); } catch { /* cross-origin sheet */ } }
    const matches = (el, sel) => { try { return el.matches(sel); } catch { return false; } };
    // Chrome and Safari honour ::-webkit-scrollbar only while scrollbar-width and scrollbar-color stay auto.
    const styledRail = (el, s) => s.scrollbarWidth === 'auto' && s.scrollbarColor === 'auto' && [...rest].some(([key, r]) =>
      /::-webkit-scrollbar$/.test(key) && !/^(0(px)?|auto)?$/.test(r.style.getPropertyValue('width').trim()) && matches(el, key.replace(/::-webkit-scrollbar$/, '').trim() || '*'));
    for (const el of scrollers) {
      const s = getComputedStyle(el);
      const inner = [...el.querySelectorAll('*')].filter((d) => inScope.has(d));
      // scrollbar-overlap: lay out as an overlay bar does (no room taken), then find content under the rail.
      // A styled rail (::-webkit-scrollbar) takes room even where the browser's own bars overlay: content cannot sit under it.
      const reserved = el.offsetWidth - el.clientWidth - el.clientLeft - parseFloat(s.borderRightWidth);
      if (el.scrollHeight > el.clientHeight + 1 && !(reserved > TOL && Math.abs(reserved - native) > TOL) && !styledRail(el, s)) {
        const hits = styled(el, { 'scrollbar-width': 'none' }, () => {
          const r = el.getBoundingClientRect();
          const edge = r.left + el.clientLeft + el.clientWidth; const top = r.top + el.clientTop; const bottom = top + el.clientHeight;
          return inner.flatMap((d) => {
            // Text, icons, small controls, and painted leaves (a cell, a bar); a row's own background may run under the bar.
            const b = d.getBoundingClientRect();
            const boxes = ownText(d) ? textRects(d)
              : (d.matches('svg,img') || ((d.matches(INTERACTIVE) || (!d.children.length && painted(getComputedStyle(d)))) && b.width * 2 < el.clientWidth)) ? [b] : [];
            return boxes.filter((x) => x.bottom > top && x.top < bottom && x.left < edge && x.right > edge - RAIL).map((x) => ({ d, px: Math.min(x.right, edge) - (edge - RAIL) }));
          });
        });
        if (hits.length) {
          const worst = hits.sort((a, b) => b.px - a.px)[0];
          v.push({ rule: 'scrollbar-overlap', selector: cssPath(el), actual: `${new Set(hits.map((h) => h.d)).size} item(s) within ${RAIL}px of the right edge, e.g. ${cssPath(worst.d)}: an overlay scrollbar covers them`, expected: `a reserved rail: content ends at least ${RAIL}px before the edge` });
        }
      }
      // scrollbar-shift: a bar that appears only on overflow narrows the content unless its gutter is reserved.
      if (s.overflowY !== 'auto' || /stable/.test(s.scrollbarGutter) || (el.children.length < 2 && el.scrollHeight <= el.clientHeight + 1)) continue;
      const kids = inner.slice(0, 80);
      const head = el.previousElementSibling ? [...el.previousElementSibling.querySelectorAll('*')].slice(0, 40) : [];
      const pad = parseFloat(s.paddingRight);
      const measure = () => [kids, head].map((list) => list.map((d) => d.getBoundingClientRect()));
      const [fitKids, fitHead] = styled(el, { 'overflow-y': 'hidden' }, measure);
      const [fullKids, fullHead] = styled(el, { 'overflow-y': 'hidden', 'padding-right': `${pad + bar}px` }, measure);
      const moved = fitKids.map((a, i) => Math.max(Math.abs(a.left - fullKids[i].left), Math.abs(a.right - fullKids[i].right))).filter((d) => d > TOL);
      if (!moved.length) continue;
      const lined = (h, k) => h.filter((a) => a.width && k.some((b) => b.width && Math.abs(a.right - b.right) <= 1)).length;
      const lost = Math.abs(lined(fitHead, fitKids) - lined(fullHead, fullKids));
      v.push({ rule: 'scrollbar-shift', selector: cssPath(el), actual: `${moved.length} item(s) move or resize by up to ${px(Math.max(...moved))}px when a ${bar}px scrollbar appears${lost ? `, and ${lost} header column edge(s) stop lining up` : ''}`, expected: 'the same layout whether the content fits or overflows: scrollbar-gutter: stable' });
    }
    // scrollbar-hover: a bar that grows on hover moves or covers content under the pointer.
    for (const { sel, key, r, props } of hover) {
      const changed = props.filter((p) => r.style.getPropertyValue(p) !== rest.get(key)?.style.getPropertyValue(p));
      const base = key.split('::-webkit-scrollbar')[0].trim() || '*';
      if (changed.length && scrollers.some((el) => matches(el, base))) {
        v.push({ rule: 'scrollbar-hover', selector: sel, actual: `${changed.map((p) => `${p} ${rest.get(key)?.style.getPropertyValue(p) || 'default'} → ${r.style.getPropertyValue(p)}`).join(', ')} on hover`, expected: 'the same scrollbar size at rest and on hover' });
      }
    }
    return v;
  }

  // Drawn whole: larger than a pixel, not faded out, and no clip or clip-path cuts it or a box around it.
  function seen(el) {
    const r = el.getBoundingClientRect();
    if (r.width <= 1 || r.height <= 1) return false;
    for (let n = el; n; n = n.parentElement) {
      const s = getComputedStyle(n);
      if (+s.opacity === 0 || s.clipPath !== 'none' || (s.clip && s.clip !== 'auto')) return false;
    }
    return true;
  }
  // At this point, an opaque positioned layer (a sheet, a popover, a sticky bar) that does not contain el hides it.
  // shortcut: elementsFromPoint sees only the viewport, so anything scrolled off screen is never treated as covered.
  function behindLayer(el, at) {
    const stack = document.elementsFromPoint(at.x, at.y);
    const i = stack.findIndex((e) => el.contains(e));
    return stack.slice(0, i < 0 ? stack.length : i).some((e) => {
      if (e.contains(el) || rgba(getComputedStyle(e).backgroundColor)[3] < 0.9) return false;
      let layer = e; while (layer && getComputedStyle(layer).position === 'static') layer = layer.parentElement;
      return layer && !layer.contains(el); // an opaque box in a layer el is not part of
    });
  }

  // A fixed box escapes every scroller up to an ancestor with one of these.
  const holdsFixed = (s) => [s.transform, s.translate, s.scale, s.rotate, s.filter, s.backdropFilter, s.perspective].some((x) => x && x !== 'none')
    || /paint|layout|strict|content/.test(s.contain) || /transform|filter|perspective/.test(s.willChange);
  /** What remains visible of rect `r` of `el` once scroll and overflow boxes clip it. The window cuts only what scrolling it cannot show. */
  function clipTo(el, r) {
    let { left, top, right, bottom } = r;
    const root = getComputedStyle(document.documentElement);
    const page = root.overflowX === 'visible' && root.overflowY === 'visible' ? document.body : null; // its overflow scrolls the window and cuts nothing
    let escapes = ''; // the position of the box being clipped, while the boxes that cannot clip it are passed
    for (let n = el; n && n !== document.documentElement; n = n.parentElement) {
      const s = getComputedStyle(n);
      if (escapes && !holdsFixed(s) && (escapes === 'fixed' || s.position === 'static')) continue;
      escapes = /^(fixed|absolute)$/.test(s.position) ? s.position : '';
      if (n === page || s.overflowX === 'visible' && s.overflowY === 'visible') continue;
      const c = n.getBoundingClientRect();
      if (s.overflowX !== 'visible') { left = Math.max(left, c.left); right = Math.min(right, c.right); }
      if (s.overflowY !== 'visible') { top = Math.max(top, c.top); bottom = Math.min(bottom, c.bottom); }
    }
    const hidesX = [root, page && getComputedStyle(page)].some((s) => s && /hidden|clip/.test(s.overflowX));
    if (escapes === 'fixed' || hidesX) { left = Math.max(left, 0); right = Math.min(right, innerWidth); }
    if (escapes === 'fixed') { top = Math.max(top, 0); bottom = Math.min(bottom, innerHeight); }
    return { left, top, right, bottom };
  }

  // uneven-inset: the content of a button, chip, or toggle sits evenly inside the background or border around it.
  // Unlike painted(), a line on one side only (an underlined tab) is no box to sit inside.
  const sideLines = (s) => ['Left', 'Right'].every((d) => px(s[`border${d}Width`]) > 0 && rgba(s[`border${d}Color`])[3] > 0);
  const filled = (s) => s.backgroundImage !== 'none' || rgba(s.backgroundColor)[3] > 0 || sideLines(s);
  /** The edges of el's box can be seen: a white row on a white page has none. */
  function edged(el, s) {
    if (!filled(s)) return false;
    if (sideLines(s) || s.boxShadow !== 'none') return true;
    const [own, behind] = [background(el), background(el.parentElement)];
    return !own || !behind || own.some((c, i) => Math.abs(c - behind[i]) > 1);
  }
  const MEDIA = 'svg,img,video,canvas,input,select,textarea';
  // How far a child is moved right of its place in the flow, in CSS px.
  const moved = (s) => (s.position === 'relative' ? parseFloat(s.left) || 0 : 0) + new DOMMatrixReadOnly(s.transform === 'none' ? '' : s.transform).e
    + (parseFloat(s.translate) || 0) * (/^\S+%/.test(s.translate) ? (parseFloat(s.width) || 0) / 100 : 1);
  /**
   * The horizontal extents, on screen, of what el holds in its flow: text lines, icons, and boxes with their own paint or
   * click area (flush-text looks inside those, at the glyphs). hidden marks room held for something unseen, such as the
   * invisible copy of a longer label. A negative margin, relative offset, or translate is the author's own pull, so it is
   * undone. Out-of-flow children (a corner badge) do not count. scale is screen px per CSS px.
   */
  function contentBoxes(el, scale) {
    const out = [];
    const len = (v) => px(v) * scale;
    const walk = (n, clip, pull, faded) => {
      const s = getComputedStyle(n);
      const hide = (t) => faded || t.visibility === 'hidden' || +t.opacity === 0;
      if (s.overflowX !== 'visible') {
        const b = n.getBoundingClientRect(); const cut = s.textOverflow === 'ellipsis'; // an ellipsis ends the text at the padding
        clip = [Math.max(clip[0], b.left + pull[0] + len(s.borderLeftWidth) + (cut ? len(s.paddingLeft) : 0)), Math.min(clip[1], b.right - pull[1] - len(s.borderRightWidth) - (cut ? len(s.paddingRight) : 0))];
      }
      const add = (left, right, by, hidden, text) => {
        left = Math.max(left + by[0], clip[0]); right = Math.min(right - by[1], clip[1]);
        if (right > left) out.push({ left, right, hidden, text });
      };
      if (px(s.textIndent) >= 0) for (const r of textRects(n)) add(r.left, r.right, pull, hide(s), true);
      for (const k of n.children) {
        const t = getComputedStyle(k);
        if (t.display === 'none' || /^(absolute|fixed)$/.test(t.position)) continue;
        const by = [pull[0] + Math.max(0, -len(t.marginLeft)) - len(moved(t)), pull[1] + Math.max(0, -len(t.marginRight)) + len(moved(t))];
        const b = k.getBoundingClientRect(); const text = !!k.textContent.trim();
        if (k.matches('svg,img')) { // at its layout width, so a turning spinner does not grow
          const mid = (b.left + b.right) / 2; const half = (len(t.width) || b.width) / 2;
          add(mid - half, mid + half, by, hide(t), false);
        } else if (k.matches(MEDIA) || k.matches(INTERACTIVE) || filled(t)) add(b.left, b.right, by, hide(t), text);
        else if (!text && !k.querySelector(MEDIA)) add(b.left, b.right, by, true, false); // an empty slot
        else walk(k, clip, by, faded || +t.opacity === 0); // a hidden parent can hold a visible child; a faded one cannot
      }
    };
    walk(el, [-Infinity, Infinity], [0, 0], false);
    return out;
  }
  /**
   * How far the content of a one-line box sits from its left and right padding-box edges, in the px its CSS declares.
   * shown counts visible content, all adds the room held for hidden content, and closerIsText says whether the item
   * nearer its edge holds text. Null for a box with nothing to judge: under 12px or over 56px tall, inline, media,
   * scrolling, rotated, without visible text, or with neither paint nor padding.
   */
  function insetsOf(el, s) {
    const r = el.getBoundingClientRect(); const pad = [px(s.paddingLeft), px(s.paddingRight)];
    if (r.height < 12 || r.height > 56 || /^(inline|contents)$/.test(s.display) || /auto|scroll/.test(s.overflowX) || el.matches(MEDIA) || !el.textContent.trim()) return null;
    if (!filled(s) && !(pad[0] + pad[1])) return null;
    const zoom = (on, css) => (Math.abs(on - css) < 1 ? 1 : on / css); // offset sizes are whole px
    const scale = zoom(r.width, el.offsetWidth); // a zoomed canvas draws its padding smaller than it declares
    if (!(Math.abs(scale - zoom(r.height, el.offsetHeight)) <= 0.05)) return null; // rotated or stretched
    const boxes = contentBoxes(el, scale); const lit = boxes.filter((b) => !b.hidden);
    if (!lit.some((b) => b.text)) return null;
    const first = (list) => list.reduce((a, b) => (b.left < a.left ? b : a)); const last = (list) => list.reduce((a, b) => (b.right > a.right ? b : a));
    const inset = (list) => [px((first(list).left - r.left) / scale - px(s.borderLeftWidth)), px((r.right - last(list).right) / scale - px(s.borderRightWidth))];
    const all = inset(boxes);
    return { pad, shown: inset(lit), all, closerIsText: (all[0] > all[1] ? last(boxes) : first(boxes)).text };
  }
  const SIDES = ['left', 'right'];
  /** Content that runs into or past the padding on one side, clearly further than on the other. */
  function crowded({ pad, shown, all }) {
    const i = [0, 1].find((k) => pad[k] - shown[k] > 2 && (pad[k] - shown[k]) - (pad[1 - k] - all[1 - k]) > 2);
    return i === undefined ? null : {
      cut: shown[i] <= 0.5 && shown[i] >= 0, // it reaches the edge exactly: el cuts it there
      actual: `content ${shown[i] < 0 ? `runs ${px(-shown[i])}px past` : `sits ${shown[i]}px from`} the ${SIDES[i]} edge, past its ${pad[i]}px padding, and ${all[1 - i]}px from the ${SIDES[1 - i]} edge`,
      expected: 'content inside its padding: a wider box, or one that grows with its content' };
  }
  /** Equal padding, unequal room. Over 24px is a wider box that aligns its content, not a stray margin. An icon or avatar set closer to its edge than the text at the other end is a common optical choice. */
  function lopsided({ pad, all, closerIsText }) {
    return !pad[0] || !near(pad[0], pad[1]) || Math.abs(all[0] - all[1]) <= 3 || Math.abs(all[0] - all[1]) > 24 || !closerIsText ? null : {
      actual: `content sits ${all[0]}px from the left edge and ${all[1]}px from the right edge inside equal ${pad[0]}px padding`,
      expected: 'equal room on both sides: no outer margin or padding on the first or last item' };
  }
  // A ::before or ::after in the flow takes room that no DOM box shows.
  const flowPseudo = (el) => [el, ...el.querySelectorAll('*')].some((n) => ['::before', '::after'].some((p) => {
    const s = getComputedStyle(n, p);
    return !/^(none|normal)$/.test(s.content) && s.display !== 'none' && !/^(absolute|fixed)$/.test(s.position) && (s.content !== '""' || parseFloat(s.width) > 0);
  }));
  // The box is as wide as its content asks for. A wider one (a menu row, a field) aligns its content inside on purpose,
  // a table column sets its cells' widths, and a list marker takes room that no DOM box shows.
  const fitsContent = (el, s) => !/^(table|list-item)/.test(s.display) && styled(el, { transition: 'none' }, () => {
    const width = () => el.getBoundingClientRect().width;
    const own = styled(el, { flex: 'none', width: 'max-content', 'min-width': '0', 'max-width': 'none' }, width);
    return near(own, width()); // this read also lays the box out again before its transition returns
  });
  /** reported: selectors whose text another rule already found cut off or spilling out. */
  function contentInsets(els, reported) {
    const hits = [];
    for (const el of els) {
      const s = getComputedStyle(el); const insets = insetsOf(el, s);
      const crowd = insets && crowded(insets); const found = crowd || (insets && lopsided(insets));
      if (!found) continue;
      const shows = edged(el, s) || hovers(el);
      const unread = !shows && crowd && el.closest(INTERACTIVE); // a control may have a hover rule this cannot read
      if (!shows && !unread) continue;
      if (reported.has(cssPath(el)) || flowPseudo(el)) continue;
      if (!crowd && !fitsContent(el, s)) continue;
      const firm = crowd && shows && !(crowd.cut && s.overflowX !== 'visible'); // a strip may cut its content on purpose
      hits.push({ el, rule: 'uneven-inset', ...(!firm && { judge: true }), selector: cssPath(el),
        actual: found.actual + (shows ? '' : ' (no background seen at rest or in a readable hover rule)'), expected: found.expected });
    }
    return hits.filter((h) => !hits.some((o) => o !== h && h.el.contains(o.el))).map(({ el, ...v }) => v); // the innermost box is the cause
  }

  // overlay-escape: a floating box that follows an element (a selection outline, a popup) is cut off where that element is.
  const REACH = 8; // how far an outline may sit outside the element it follows
  const floats = (el) => /^(fixed|absolute)$/.test(getComputedStyle(el).position);
  const empty = (r) => r.right - r.left <= 1 || r.bottom - r.top <= 1;
  const visiblePart = (el) => clipTo(el, el.getBoundingClientRect());
  /** The part of el that shows in the window, or null. One cut by a clip-path counts as none: its author clipped it. */
  function onScreen(el) {
    if (!visible(el) || !seen(el)) return null;
    const c = visiblePart(el);
    const r = { left: Math.max(c.left, 0), top: Math.max(c.top, 0), right: Math.min(c.right, innerWidth), bottom: Math.min(c.bottom, innerHeight) };
    return empty(r) ? null : r;
  }
  // shortcut: the middle of r stands for all of it, so a bar that covers half of it can hide or show the whole.
  const covered = (el, r) => styled(el, { 'pointer-events': 'auto' }, () => behindLayer(el, { x: (r.left + r.right) / 2, y: (r.top + r.bottom) / 2 }));
  /** The element an outline follows: the one with its box, grown or shrunk by the same few px on every side. */
  function followed({ el: o, r }, page) {
    let best = null;
    for (const { el, r: b } of page) {
      if (Math.abs(b.left - r.left) > REACH) continue; // most of the page, before any other work
      const d = [b.left - r.left, b.top - r.top, r.right - b.right, r.bottom - b.bottom];
      if (Math.max(...d.map(Math.abs)) > REACH || Math.max(...d) - Math.min(...d) > 2 || o.contains(el) || el.contains(o)) continue;
      if (!best || Math.abs(d[0]) < best.d) best = { el, d: Math.abs(d[0]) };
    }
    return best && best.el;
  }
  /** The parts of rect `out` more than REACH outside rect `room`, one per side. */
  const strips = (out, room) => [
    { side: 'above', by: room.top - out.top, r: { ...out, bottom: room.top } }, { side: 'below', by: out.bottom - room.bottom, r: { ...out, top: room.bottom } },
    { side: 'left of', by: room.left - out.left, r: { ...out, right: room.left } }, { side: 'right of', by: out.right - room.right, r: { ...out, left: room.right } },
  ].filter(({ by }) => by > REACH);
  /** Outlines painted outside the visible part of the element they follow. */
  function strayOutlines(page, inScope) {
    const hits = [];
    const outlined = (el) => { const s = getComputedStyle(el); return drawn(s) || s.outlineStyle !== 'none' && px(s.outlineWidth) > 0; };
    for (const { el: o, r } of page) {
      if (r.width < 16 || r.height < 16 || !floats(o) || ![o, ...o.children].some(outlined)) continue;
      if (hits.some((h) => h.el.contains(o))) continue; // a part of an overlay already reported
      const out = onScreen(o); const subject = out && followed({ el: o, r }, page);
      if (!subject || !(inScope.has(o) || inScope.has(subject))) continue;
      const room = visiblePart(subject); const gone = empty(room);
      const stray = (gone ? [{ r: out }] : strips(out, room)).filter((part) => !covered(o, part.r));
      if (!stray.length) continue;
      const bare = getComputedStyle(o).pointerEvents === 'none' || !o.textContent.trim();
      hits.push({ el: o, rule: 'overlay-escape', ...(!bare && { judge: true }), selector: cssPath(o),
        actual: gone ? `still shows while ${cssPath(subject)}, which it follows, is scrolled out of view` : `painted ${stray.map(({ side, by }) => `${px(by)}px ${side}`).join(' and ')} the visible part of ${cssPath(subject)}, which it follows`,
        expected: 'cut off where the element it follows is: placed inside the same scroll container, or clipped to its visible area' });
    }
    return hits.map(({ el, ...v }) => v);
  }
  /** Popups named by their trigger and still beside it after the trigger itself scrolled out of view. */
  function strayPopups(page, inScope) {
    const v = [];
    for (const { el: t, r: a } of page) {
      const ids = ['aria-controls', 'aria-describedby', 'aria-details'].flatMap((n) => (t.getAttribute(n) || '').split(/\s+/)).filter(Boolean);
      if (!ids.length || empty(a) || !empty(visiblePart(t))) continue;
      for (const o of ids.map((id) => document.getElementById(id))) {
        const out = o && (inScope.has(t) || inScope.has(o)) && onScreen(o);
        if (!out || covered(o, out)) continue;
        let root = o; while (root && !floats(root)) root = root.parentElement;
        if (!root || root.contains(t)) continue;
        const b = o.getBoundingClientRect(); const apart = Math.max(a.left - b.right, b.left - a.right, a.top - b.bottom, b.top - a.bottom);
        if (apart > 16) continue; // elsewhere on the page, such as a side panel
        v.push({ rule: 'overlay-escape', judge: true, selector: cssPath(o), actual: `still shows while ${cssPath(t)}, which opens it, is scrolled out of view`, expected: 'hidden or closed once its trigger leaves the visible area' });
      }
    }
    return v;
  }
  function overlayEscapes(els) {
    const inScope = new Set(els);
    const page = elements(document.body).map((el) => ({ el, r: el.getBoundingClientRect() })); // an overlay often sits in <body>, outside the scope of what it follows
    return [...strayOutlines(page, inScope), ...strayPopups(page, inScope)];
  }

  let probes = {};
  function run(opts = {}) {
    hoverCache = null; probes = {};
    const t0 = performance.now();
    const els = activeLayer(elements(opts.scope));
    probes.elements = els.length;
    const spacingAliases = new Set();
    const toks = tokens(spacingAliases);
    const sc = scales(toks);
    const v = insetOverlaps(els);
    const add = (rule, el, actual, expected) => v.push({ rule, selector: cssPath(el), actual, expected });
    const textEls = els.filter(ownText);
    const style = new Map(els.map((el) => [el, getComputedStyle(el)]));

    // 1. Type. Fallback scales come from the whole page, so a small scope is not its own baseline.
    const pageText = elements(document.body).filter(ownText).map((el) => getComputedStyle(el));
    const sizeOf = (s) => px(s.fontSize);
    const famOf = (s) => sc.familyOf(s.fontFamily);
    const weightOf = (s) => +s.fontWeight;
    const sizes = textEls.map((el) => sizeOf(style.get(el)));
    const fams = textEls.map((el) => famOf(style.get(el)));
    const weights = textEls.map((el) => weightOf(style.get(el)));
    const sizeScale = sc.fontSize || frequentScale(pageText.map(sizeOf));
    // Tokens that miss the body's own family are incomplete (Tailwind v4 inlines @theme inline values).
    const famScale = sc.family && inScale(famOf(getComputedStyle(document.body)), sc.family) ? sc.family : frequentScale(pageText.map(famOf));
    const weightScale = sc.weight || frequentScale(pageText.map(weightOf));
    const scaleNote = (fromTokens) => fromTokens ? 'token scale' : 'values used by 2+ elements';
    textEls.forEach((el, i) => {
      if (!inScale(sizes[i], sizeScale)) add('type-size', el, `${sizes[i]}px`, `one of ${[...new Set(sizeScale)].sort((a, b) => a - b).join(', ')}px (${scaleNote(sc.fontSize)})`);
      if (!inScale(fams[i], famScale)) add('type-family', el, fams[i], `one of ${[...new Set(famScale)].join(', ')} (${scaleNote(famScale === sc.family)})`);
      if (!inScale(weights[i], weightScale)) add('type-weight', el, weights[i], `one of ${[...new Set(weightScale)].join(', ')} (${scaleNote(sc.weight)})`);
    });

    // 2. Spacing (horizontal margins skipped: auto margins compute to arbitrary px)
    const SPACING = ['paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft', 'marginTop', 'marginBottom', 'rowGap', 'columnGap'];
    const spacingOf = (list, st) => {
      const out = [];
      for (const el of list) for (const p of SPACING) {
        const val = Math.abs(px(st(el)[p]));
        if (val > 0) out.push([el, p, val]);
      }
      return out;
    };
    const spacingValues = spacingOf(els, (el) => style.get(el));
    const spaceScale = sc.spacing || frequentScale(spacingOf(elements(document.body), getComputedStyle).map((x) => x[2]));
    for (const [el, p, val] of spacingValues) {
      if (inScale(val, spaceScale)) continue;
      const scoped = [...spacingAliases].some(name => {
        const raw = style.get(el).getPropertyValue(name).trim();
        return /^\d+(?:\.\d+)?px$/.test(raw) && near(px(raw), val);
      });
      if (!scoped) add('spacing', el, `${p}: ${val}px`, `${showScale(spaceScale)}px (${scaleNote(sc.spacing)})`);
    }

    // A section heading belongs with the first row below it, even across list wrappers.
    for (const heading of els.filter(el => el.matches('h2,h3,h4,h5,h6,[role="heading"]'))) {
      const next = heading.nextElementSibling;
      if (!style.has(next) || !['static', 'relative'].includes(style.get(heading).position)) continue;
      let block = heading;
      while (!block.previousElementSibling && style.has(block.parentElement) && block.parentElement.matches('section,div,li,ul,ol')) block = block.parentElement;
      const prev = block.previousElementSibling;
      if (!style.has(prev) || prev.matches('h1,h2,h3,h4,h5,h6,[role="heading"]')) continue;
      const h = heading.getBoundingClientRect(), a = prev.getBoundingClientRect(), b = next.getBoundingClientRect();
      if (!near(a.left, h.left) || !near(h.left, b.left) || a.bottom > h.top || h.bottom > b.top) continue;
      const above = px(h.top - a.bottom), below = px(b.top - h.bottom + px(style.get(next).paddingTop));
      if (above <= 8 && below >= above + 8) add('heading-gap', heading, `${above}px above, ${below}px below`, 'More space above the heading than before its first row');
    }

    // Separator lines of neighbouring regions: a few px apart reads as a slip, so they share a line or clearly differ.
    // A box with side borders is a card, and a control's underline marks its state; neither is a separator.
    const drawn = (s, side) => px(s[`border${side}Width`]) > 0 && s[`border${side}Style`] !== 'none' && !/^transparent$|, 0\)$/.test(s[`border${side}Color`]);
    // Per direction: the two sides a line is drawn on, the two sides it runs between, its length, a crossing line's length and name.
    const AXES = [['Top', 'Bottom', 'Left', 'Right', 'width', 'height', 'vertical'], ['Left', 'Right', 'Top', 'Bottom', 'height', 'width', 'horizontal']];
    const low = (side) => side.toLowerCase();
    // A control sits inside a bordered box or clear of it. One that the border of a neighbouring box runs through looks misplaced.
    // A neighbour is a sibling of the control or of one of its ancestors, so a menu open over the page is not compared with the page under it.
    // A badge may sit on a corner on purpose, so this is for a judge.
    const boxes = els.filter((el) => { const r = el.getBoundingClientRect(); return r.width >= 48 && r.height >= 48 && ['Top', 'Bottom', 'Left', 'Right'].some((side) => drawn(style.get(el), side)); });
    for (const el of els.filter((e) => e.matches(INTERACTIVE))) {
      // Only the part on screen counts: a control scrolled under a neighbouring panel is cut off at the scroll box, not crossed by the panel's border.
      const r = clipTo(el, el.getBoundingClientRect());
      const hit = boxes.find((box) => {
        if (box.contains(el) || el.contains(box) || !box.parentElement.contains(el)) return false;
        const b = box.getBoundingClientRect();
        return AXES.some(([s0, s1, c0, c1]) => [s0, s1].some((side) => drawn(style.get(box), side) && b[low(side)] > r[low(s0)] + 2 && b[low(side)] < r[low(s1)] - 2
          && Math.min(r[low(c1)], b[low(c1)]) - Math.max(r[low(c0)], b[low(c0)]) > 2));
      });
      if (hit) v.push({ rule: 'straddle', selector: cssPath(el), judge: true, actual: `the border of ${cssPath(hit)} runs through it`, expected: 'inside the box or clear of it' });
    }
    /** Separator lines in one direction, each { el, side, at: its position, from, to: where it starts and ends }. */
    const separators = ([s0, s1, c0, c1, length]) => {
      const out = [];
      for (const el of els) {
        const s = style.get(el), r = el.getBoundingClientRect();
        if (r[length] < 48 || drawn(s, c0) || drawn(s, c1) || el.matches('a,button,input,select,textarea,[role="tab"],[role="button"]')) continue;
        for (const side of [s0, s1]) if (drawn(s, side)) out.push({ el, side: low(side), at: px(r[low(side)]), from: r[low(c0)], to: r[low(c1)] });
      }
      return out;
    };
    const rules = separators(AXES[0]);
    const offLine = new Set();
    for (const a of rules) for (const b of rules) {
      const gap = b.from - a.to, d = Math.abs(a.at - b.at);
      // Siblings are rows or cells of one group, which the sibling rules cover.
      if (a.el.parentElement === b.el.parentElement || gap < -TOL || gap > 24 || d <= TOL || d > 8 || offLine.has(a.el) || offLine.has(b.el)) continue;
      offLine.add(b.el);
      add('near-line', b.el, `${b.side} line at ${b.at}px`, `${a.at}px, the line of ${cssPath(a.el)} beside it`);
    }

    // Two bars side by side on one line read as one strip, so a different text size in each looks like a slip.
    // A sidebar title can be larger on purpose, so this is for a judge.
    const textSizes = (el) => new Set(textEls.filter(t => el.contains(t)).map(t => px(style.get(t).fontSize)));
    const oddBar = new Set();
    for (const a of rules) for (const b of rules) {
      const ra = a.el.getBoundingClientRect(), rb = b.el.getBoundingClientRect(), gap = b.from - a.to;
      if (a.el.parentElement === b.el.parentElement || gap < -TOL || gap > 24 || !near(a.at, b.at) || !near(ra.top, rb.top) || !near(ra.bottom, rb.bottom) || oddBar.has(b.el)) continue;
      const sa = textSizes(a.el), sb = textSizes(b.el);
      if (!sa.size || !sb.size || [...sb].some(n => sa.has(n))) continue;
      oddBar.add(b.el);
      v.push({ rule: 'bar-type', selector: cssPath(b.el), judge: true, actual: `text at ${[...sb].join(', ')}px`, expected: `${[...sa].join(', ')}px, as in ${cssPath(a.el)}, the bar beside it on the same line` });
    }

    // Two separator lines meet a crossing line from opposite sides (horizontal lines at a vertical one, or vertical
    // lines at a horizontal one): one reaching it while the other stops short breaks the parallel.
    // An inset line can be deliberate, so this is for a judge.
    const stopsShort = new Set();
    for (const axis of AXES) {
      const [s0, s1, c0, c1, , length, name] = axis, lines = separators(axis);
      for (const post of els) {
        const s = style.get(post), r = post.getBoundingClientRect();
        if (r[length] < 48) continue;
        for (const side of [c0, c1]) {
          if (!drawn(s, side)) continue;
          // The border is drawn inside the box, so the crossing line spans from x0 to x1.
          const edge = r[low(side)], width = px(s[`border${side}Width`]);
          const [x0, x1] = side === c0 ? [edge, edge + width] : [edge - width, edge];
          const ends = lines.filter(l => l.at >= r[low(s0)] - TOL && l.at <= r[low(s1)] + TOL)
            .flatMap(l => [{ l, before: true, gap: x0 - l.to }, { l, before: false, gap: l.from - x1 }])
            .filter(e => e.gap >= -width - TOL && e.gap <= 24);
          for (const a of ends) for (const b of ends) {
            if (a.before === b.before || a.gap > TOL || b.gap <= TOL || Math.abs(a.l.at - b.l.at) > 8 || stopsShort.has(b.l.el)) continue;
            stopsShort.add(b.l.el);
            v.push({ rule: 'line-reach', selector: cssPath(b.l.el), judge: true, actual: `${b.l.side} line stops ${px(b.gap)}px short of the ${name} line at ${px(edge)}px`,
              expected: `reaches it, as the line of ${cssPath(a.l.el)} does from the other side` });
          }
        }
      }
    }

    // 3 and 4. Siblings and edges
    const parents = new Set(els.map((el) => el.parentElement).filter(Boolean));
    for (const parent of parents) {
      const kids = [...parent.children].filter((c) => style.has(c) && !['absolute', 'fixed'].includes(style.get(c).position));
      const groupBy = (key) => { const g = new Map(); for (const k of kids) g.set(key(k), [...(g.get(key(k)) || []), k]); return [...g.values()].filter((x) => x.length >= 2); };
      const mode = (vals) => { const c = new Map(); vals.forEach((x) => c.set(x, (c.get(x) || 0) + 1)); return [...c].sort((a, b) => b[1] - a[1])[0][0]; };
      // Padding and height: same role (identical classes), since variants legitimately differ.
      for (const group of groupBy(role)) {
        const pad = (k) => ['paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft'].map((p) => px(style.get(k)[p])).join(' ');
        const pads = group.map(pad);
        const common = mode(pads);
        group.forEach((k, i) => { if (pads[i] !== common) add('sibling-padding', k, pads[i], common); });
        // Height only for siblings sharing a row: stacked rows may hold different content.
        const rows = new Map();
        for (const k of group) { const t = Math.round(k.getBoundingClientRect().top); rows.set(t, [...(rows.get(t) || []), k]); }
        for (const row of rows.values()) {
          if (row.length < 2) continue;
          const hs = row.map((k) => px(k.getBoundingClientRect().height));
          const h = mode(hs);
          row.forEach((k, i) => { if (!near(hs[i], h)) add('sibling-height', k, `${hs[i]}px`, `${h}px`); });
        }
      }
      // Gaps and alignment: same tag and ARIA role, so a stray margin class (the slip itself) or a
      // variant does not split the group.
      // Inline boxes sit in running text, so their spacing is the text's.
      const inline = (k) => style.get(k).display === 'inline';
      for (const group of groupBy((k) => inline(k) ? 'inline' : `${k.tagName}|${k.getAttribute('role') || ''}`).filter((g) => !inline(g[0]))) {
        // Even spacing: adjacent siblings sharing a row (a grid's rows included), or all in one column.
        // Only near misses (up to twice the usual gap): a much larger gap is a deliberate separator.
        const rs = group.map((k) => k.getBoundingClientRect());
        const oneCol = rs.every((r) => near(r.left, rs[0].left)) && !rs.every((r) => near(r.top, rs[0].top));
        const pairs = [];
        for (let i = 1; i < group.length; i++) {
          if (kids.indexOf(group[i]) !== kids.indexOf(group[i - 1]) + 1) continue; // something else sits between
          const [a, b] = [rs[i - 1], rs[i]];
          if (near(a.top, b.top)) pairs.push([group[i - 1], group[i], px(Math.max(a.left, b.left) - Math.min(a.right, b.right))]);
          else if (oneCol) pairs.push([group[i - 1], group[i], px(Math.max(a.top, b.top) - Math.min(a.bottom, b.bottom))]);
        }
        if (pairs.length >= 2) {
          const g = mode(pairs.map((p) => p[2]));
          for (const [a, b, d] of pairs) if (!near(d, g) && d <= 2 * g + TOL) add('uneven-gap', b, `${d}px after ${cssPath(a)}`, `${g}px`);
        }
        // Alignment: siblings side by side share a top, centre, or bottom line; a few px off one is a slip.
        // Baseline alignment (flex baseline, or inline boxes of unequal height) legitimately offsets boxes.
        const ps = style.get(parent) || getComputedStyle(parent);
        const byBaseline = /flex|grid/.test(ps.display)
          ? group.some((k) => /baseline/.test(style.get(k).alignSelf === 'auto' ? ps.alignItems : style.get(k).alignSelf))
          : new Set(rs.map((r) => px(r.height))).size > 1;
        if (!oneCol && !byBaseline && rs.every((r) => r.top < rs[0].bottom && r.bottom > rs[0].top)) {
          const lines = rs.map((r) => [r.top, (r.top + r.bottom) / 2, r.bottom].map(px));
          const best = [0, 1, 2].map((a) => { const m = mode(lines.map((l) => l[a])); return { a, m, n: lines.filter((l) => near(l[a], m)).length }; })
            .sort((x, y) => y.n - x.n)[0];
          if ((best.n >= 2 || group.length === 2) && best.n < group.length) group.forEach((k, i) => {
            const d = Math.abs(lines[i][best.a] - best.m);
            if (!near(lines[i][best.a], best.m) && d <= 8) add('misaligned', k, `${['top', 'centre', 'bottom'][best.a]} ${lines[i][best.a]}px`, `${best.m}px (${best.n} of ${group.length} siblings)`);
          });
        }
      }
      // Icon inset: stacked rows (any tag, e.g. a header button above links) that each lead with an icon line
      // the icons up. A few px off is a slip; a larger inset is deliberate nesting. Centred rows share no icon line.
      const atContentStart = (icon) => {
        const p = icon.parentElement; const s = getComputedStyle(p);
        return near(icon.getBoundingClientRect().left, p.getBoundingClientRect().left + px(s.borderLeftWidth) + px(s.paddingLeft));
      };
      const leadIcon = (k) => {
        const icon = k.querySelector('svg, img, [aria-hidden="true"]');
        if (!icon || !icon.getBoundingClientRect().width || !atContentStart(icon)) return null;
        const before = document.createRange(); before.setStart(k, 0); before.setEndBefore(icon);
        return before.toString().trim() ? null : icon;
      };
      const rowsWithIcon = kids.map((k) => [k, leadIcon(k)]).filter(([, icon]) => icon);
      const boxes = rowsWithIcon.map(([k]) => k.getBoundingClientRect());
      const iconWidths = new Set(rowsWithIcon.map(([, icon]) => px(icon.getBoundingClientRect().width)));
      if (rowsWithIcon.length >= 3 && iconWidths.size === 1 && boxes.every((r) => near(r.left, boxes[0].left)) && new Set(boxes.map((r) => px(r.top))).size === boxes.length) {
        const xs = rowsWithIcon.map(([, icon]) => px(icon.getBoundingClientRect().left));
        const m = mode(xs); const n = xs.filter((x) => near(x, m)).length;
        if (n > xs.length / 2) rowsWithIcon.forEach(([k], i) => {
          const d = Math.abs(xs[i] - m);
          if (!near(xs[i], m) && d <= 8) add('misaligned', k, `icon left ${xs[i]}px`, `${m}px (${n} of ${xs.length} rows)`);
        });
      }
      for (let i = 0; i < kids.length; i++) for (let j = i + 1; j < kids.length; j++) {
        const a = kids[i].getBoundingClientRect(); const b = kids[j].getBoundingClientRect();
        for (const edge of ['left', 'right']) {
          const d = Math.abs(a[edge] - b[edge]);
          if (d > TOL && d <= 4) add('edge', kids[j], `${edge} ${px(b[edge])}px`, `${px(a[edge])}px, shared with ${cssPath(kids[i])}`);
        }
      }
    }

    v.push(...buttonSizes(els, new Set(v.filter((x) => x.rule === 'sibling-height').map((x) => x.selector))));
    v.push(...nestedGap(els));
    v.push(...hostRhythm(els, opts), ...stackedToolbars(els), ...highlights(els), ...iconChecks(els), ...scrollbars(els), ...groupAlign(els), ...offCentre(els), ...wrapChecks(els), ...labelInsets(els), ...columnInsets(els));

    // 5. Wrapping. A lone last-line word is a copy problem. Wrapped text that stops short of a wider element
    // starting at its left edge, with nothing beside it, is held narrow by a width cap.
    const page = elements(document.body).map((x) => [x, x.getBoundingClientRect()]);
    for (const el of textEls) {
      const s = style.get(el);
      if (s.display.startsWith('inline') || s.webkitLineClamp !== 'none') continue; // clamped: the cut is deliberate
      const last = lastLineWords(el);
      if (last && last.length === 1) { add('lone-word', el, `last line "${last[0]}"`, 'rewrite the copy so the last line holds two or more words; change the font size only as a fallback'); continue; }
      if (!last) continue; // one line: not wrapped
      const all = document.createRange(); all.selectNodeContents(el); // child inline boxes too, so a link mid-line counts
      const rs = [...all.getClientRects()].filter((q) => q.width > 0 && q.height > 0);
      const left = Math.min(...rs.map((q) => q.left)); const right = Math.max(...rs.map((q) => q.right));
      const top = Math.min(...rs.map((q) => q.top)); const bottom = Math.max(...rs.map((q) => q.bottom));
      const room = Math.max(48, 0.15 * (right - left)); // more than the next word that did not fit
      const others = page.filter(([x]) => !x.contains(el) && !el.contains(x));
      const wider = others.find(([, r]) => Math.abs(r.left - left) <= TOL + 2 && r.right >= right + room);
      if (!wider) continue;
      const free = { left: right, right: wider[1].right };
      if (others.some(([, r]) => r.right > free.left + 1 && r.left < free.right - 1 && r.bottom > top + 1 && r.top < bottom - 1)) continue;
      add('narrow-text', el, `wraps at ${px(right - left)}px with ${px(free.right - free.left)}px empty beside it`, `use the full width, as ${cssPath(wider[0])} does (drop the width cap)`);
    }

    // 6. Contrast and targets
    for (const el of textEls) {
      const s = style.get(el);
      const fg = rgba(s.color);
      const bg = background(el);
      if (!bg || fg[3] === 0) continue;
      const fgBlend = fg.slice(0, 3).map((c, i) => c * fg[3] + bg[i] * (1 - fg[3]));
      const [l1, l2] = [lum(fgBlend), lum(bg)].sort((a, b) => b - a);
      const ratio = Math.round(((l1 + 0.05) / (l2 + 0.05)) * 100) / 100;
      const size = px(s.fontSize);
      const large = size >= 24 || (size >= 18.66 && +s.fontWeight >= 700);
      const need = large ? 3 : 4.5;
      if (ratio < need) add('contrast', el, `${ratio}:1`, `>= ${need}:1 (WCAG AA)`);
    }
    for (const el of els.filter((e) => e.matches(INTERACTIVE))) {
      if (style.get(el).display === 'inline' && el.tagName === 'A') continue; // inline links are exempt
      const r = el.getBoundingClientRect();
      if (r.width < 24 || r.height < 24) add('target-size', el, `${px(r.width)}x${px(r.height)}px`, 'at least 24x24px');
    }
    // Icon-only buttons read as one set. One of a size no other has, clearly larger than every size the others share, looks oversized.
    // Sets of different sizes (toolbar buttons, smaller ones inside cards) are left alone, and a main action can be larger on purpose, so this is for a judge.
    const icons = els.filter((e) => e.matches('button,[role=button],a[href]') && !e.innerText.trim() && e.querySelector('svg,img'));
    const boxSize = (el) => { const r = el.getBoundingClientRect(); return `${Math.round(r.width)}x${Math.round(r.height)}px`; };
    const boxArea = (size) => { const [w, h] = size.split('x'); return parseFloat(w) * parseFloat(h); };
    const bySize = new Map();
    for (const el of icons) bySize.set(boxSize(el), (bySize.get(boxSize(el)) ?? 0) + 1);
    const [largest] = [...bySize].filter(([, n]) => n > 1).map(([size]) => size).sort((a, b) => boxArea(b) - boxArea(a));
    if (largest) for (const el of icons) {
      const size = boxSize(el);
      if (bySize.get(size) === 1 && boxArea(size) > 1.25 * boxArea(largest)) v.push({ rule: 'icon-size', selector: cssPath(el), judge: true, actual: size, expected: `about ${largest}, the largest size other icon buttons share` });
    }

    // 7. Overlapping and clipped text, skipping text no one sees (sr-only, clipped away, opacity 0).
    const lines = textEls.filter(seen).map((el) => [el, textRects(el)]);
    const shown = lines.map(([el, rects]) => [el, rects.map((r) => clipTo(el, r))]);
    for (let i = 0; i < shown.length; i++) for (let j = i + 1; j < shown.length; j++) {
      const [a, ra] = shown[i]; const [b, rb] = shown[j];
      if (a.contains(b) || b.contains(a)) continue;
      let hit = null;
      for (const p of ra) for (const q of rb) if (!hit && Math.min(p.right, q.right) - Math.max(p.left, q.left) > 1 && Math.min(p.bottom, q.bottom) - Math.max(p.top, q.top) > 1) {
        hit = { x: (Math.max(p.left, q.left) + Math.min(p.right, q.right)) / 2, y: (Math.max(p.top, q.top) + Math.min(p.bottom, q.bottom)) / 2 };
      }
      if (hit && !behindLayer(a, hit) && !behindLayer(b, hit)) add('overlap', b, `text overlaps ${cssPath(a)}`, 'no overlapping text');
    }
    for (const [el, rects] of lines) {
      const s = style.get(el);
      if (s.textOverflow === 'ellipsis' || (s.webkitLineClamp && s.webkitLineClamp !== 'none')) continue; // intended truncation
      // Only an axis that hides overflow clips; overflow-x: hidden alone leaves y scrollable.
      const cutX = /hidden|clip/.test(s.overflowX); const cutY = /hidden|clip/.test(s.overflowY);
      const b = el.getBoundingClientRect();
      // text-overflow: a painted box (a keycap, a badge, a chip) squeezed narrower than its text, which spills out over its edge.
      if (!cutX && !cutY) {
        const spill = Math.max(0, ...rects.map((r) => Math.max(b.left - r.left, r.right - b.right)));
        if (spill > 1 && (painted(s) || ['Left', 'Right'].some((side) => drawn(s, side)))) add('text-overflow', el, `text runs ${px(spill)}px past its ${px(b.width)}px box`, 'a box at least as wide as its text: let it grow or stop it shrinking (flex-shrink: 0, min-width: max-content)');
        continue;
      }
      const box = { left: b.left + el.clientLeft, top: b.top + el.clientTop };
      box.right = box.left + el.clientWidth; box.bottom = box.top + el.clientHeight;
      const out = rects.some((r) => (cutX && (r.left < box.left - 1 || r.right > box.right + 1)) || (cutY && (r.top < box.top - 1 || r.bottom > box.bottom + 1)));
      if (out) add('clipped', el, `text runs past its ${el.clientWidth}x${el.clientHeight}px box`, 'text fits its box');
    }

    // An inset finding names the cause, so flush-text does not repeat it.
    const insets = contentInsets(els, new Set(v.filter((x) => /^(text-overflow|clipped)$/.test(x.rule)).map((x) => x.selector)));
    const uneven = new Set(insets.map((x) => x.selector));
    const found = [...v.filter((x) => x.rule !== 'flush-text' || !uneven.has(x.selector)), ...insets, ...overlayEscapes(els)];

    // 8. Whitespace: share of the region covered by text, media, and controls, on an 8px grid.
    const area = els[0].getBoundingClientRect();
    const C = 8;
    const cols = Math.ceil(area.width / C); const rowsN = Math.ceil(area.height / C);
    const covered = new Set();
    const content = [...textEls.flatMap(textRects),
      ...els.filter((e) => e.matches('img,svg,video,canvas,input,select,textarea,button,[role=img]')).map((e) => e.getBoundingClientRect())];
    for (const r of content) {
      for (let y = Math.max(0, Math.floor((r.top - area.top) / C)); y < Math.min(rowsN, Math.ceil((r.bottom - area.top) / C)); y++) {
        for (let x = Math.max(0, Math.floor((r.left - area.left) / C)); x < Math.min(cols, Math.ceil((r.right - area.left) / C)); x++) covered.add(y * cols + x);
      }
    }

    return {
      tokens: toks.length,
      contentCoverage: cols && rowsN ? `${Math.round((covered.size / (cols * rowsN)) * 100)}%` : null,
      scale: { fontSize: sizeScale, spacing: spaceScale, family: famScale, weight: weightScale, fromTokens: !!(sc.fontSize || sc.spacing) },
      distinctFontSizes: [...new Set(sizes)].sort((a, b) => a - b),
      probes: { ...probes, hoverRules: hoverCache ? hoverCache.length : 'not read', ms: Math.round(performance.now() - t0) },
      violations: found,
    };
  }

  // Jiggle: boxes before and after a state change, measured once motion has settled.
  // Boxes are in document coordinates, so a focus-triggered scroll does not read as motion.
  const box = (r) => `${px(r.x)},${px(r.y)} ${px(r.w)}x${px(r.h)}`;
  let before = null;
  function boxes(scope) {
    return new Map(elements(scope).map((el) => { const r = el.getBoundingClientRect(); return [el, { x: r.left + scrollX, y: r.top + scrollY, w: r.width, h: r.height }]; }));
  }
  // Match actions within a named region or a shared component, never by DOM position.
  function controlSlots(elements, root) {
    const slots = new Map();
    for (const el of elements) {
      if (!el.matches('a[href],button,[role=button],[role=link],input,select,textarea')) continue;
      const region = el.parentElement?.closest(':is(nav,header,footer,form,section,aside,dialog,[role])[aria-label]');
      const container = region && (!root || root.contains(region)) ? region : root;
      const name = el.getAttribute('data-testid') || (['prev', 'next'].includes(el.rel) && el.rel) ||
        el.ariaLabel || el.getAttribute('name') || el.textContent.trim();
      if (!container || !name || name.length > 80) continue;
      const key = JSON.stringify([container.tagName, container.role, container.ariaLabel, el.role || el.tagName, name]);
      if (slots.has(key)) { slots.set(key, null); continue; }
      const bar = container.getBoundingClientRect();
      const mid = bar.left + bar.width / 2;
      // A stretched button can keep its box while its label moves to the opposite edge.
      const lines = el.childElementCount ? [] : textRects(el);
      const rect = lines.length === 1 ? lines[0] : el.getBoundingClientRect();
      const side = rect.right < mid - TOL ? 'left' : rect.left > mid + TOL ? 'right' : null;
      const r = { x: rect.left + scrollX, y: rect.top + scrollY, w: rect.width, h: rect.height };
      slots.set(key, side && { el, r, side, width: px(bar.width) });
    }
    return slots;
  }
  // opts.control (an element or selector) marks the element the user is about to act on; then
  // observers also record shifts and resizes that are gone again by the time the page settles.
  function snapshot(opts = {}) {
    if (before?.stop) before.stop();
    const control = typeof opts.control === 'string' ? document.querySelector(opts.control) : opts.control || null;
    before = { scope: opts.scope, boxes: boxes(opts.scope), control, during: new Set() };
    before.slots = controlSlots(before.boxes.keys());
    const seenSize = new Map();
    const ro = new ResizeObserver((entries) => {
      for (const e of entries) {
        const size = `${px(e.contentRect.width)}x${px(e.contentRect.height)}`;
        if (seenSize.has(e.target) && seenSize.get(e.target) !== size) before.during.add(e.target);
        seenSize.set(e.target, size); // the first callback per element reports its starting size
      }
    });
    for (const el of before.boxes.keys()) ro.observe(el);
    const po = new PerformanceObserver((list) => {
      for (const e of list.getEntries()) for (const s of e.sources || []) {
        const el = s.node?.nodeType === 1 ? s.node : s.node?.parentElement;
        if (el) before.during.add(el);
      }
    });
    try { po.observe({ type: 'layout-shift' }); } catch { /* not Chromium: end-state diff only */ }
    before.stop = () => { ro.disconnect(); po.disconnect(); };
    return { recorded: before.boxes.size };
  }
  const frame = () => new Promise((r) => requestAnimationFrame(() => r()));
  async function settle() {
    await frame(); // let transitions triggered by the change start
    // Finite animations jump to their end state: the result is the same, without waiting for them.
    for (const a of document.getAnimations()) if (Number.isFinite(a.effect?.getComputedTiming().endTime)) try { a.finish(); } catch { /* paused at an unreachable end */ }
    await frame();
    await frame();
  }
  // Elements whose box changed since snapshot, minus descendants carried along by a moved parent.
  async function changes() {
    if (!before) throw new Error('measure: call acstackMeasure.snapshot() before the state change');
    // Read temporary highlights before settle waits for them to disappear.
    await frame();
    await settle();
    const after = boxes(before.scope);
    const moved = new Map();
    for (const [el, a] of before.boxes) {
      const b = after.get(el);
      if (!b) continue;
      const d = { dx: b.x - a.x, dy: b.y - a.y, dw: b.w - a.w, dh: b.h - a.h };
      if (Object.values(d).some((x) => Math.abs(x) > TOL)) moved.set(el, { a, b, d });
    }
    const starts = [...moved].filter(([el, { d }]) => {
      const p = moved.get(el.parentElement);
      return !(p && near(p.d.dx, d.dx) && near(p.d.dy, d.dy) && near(d.dw, 0) && near(d.dh, 0));
    });
    // Ignore text width and vertical reflow. Flag only a complete switch of sides.
    if (before.slots.size) for (const [key, next] of controlSlots(after.keys())) {
      const prev = before.slots.get(key);
      if (!prev || !next || prev.side === next.side || !near(prev.width, next.width) || moved.has(next.el)) continue;
      starts.push([next.el, { a: prev.r, b: next.r, switched: true }]);
    }
    const snap = before;
    snap.stop();
    before = null;
    return { snap, after, moved, starts };
  }
  async function jiggle(opts = {}) {
    const stripes = before ? insetOverlaps(elements(before.scope)) : [];
    const { starts } = await changes();
    const allow = (opts.allow || []).join(',');
    return { violations: stripes.concat(starts.filter(([el]) => !(allow && el.closest(allow))).map(([el, { a, b, switched }]) =>
      ({ rule: switched ? 'jiggle-control' : 'jiggle', selector: cssPath(el), actual: box(b), expected: box(a) }))) };
  }

  // Interaction: after the user acts on snapshot's control, sort every change.
  //   expected: the control's own content, its aria-controls region, and containers that grew with them
  //   suspect:  the control itself moving or resizing, elements above or beside it moving,
  //             shared chrome (header, nav, footer) moving, and transient move-and-back changes
  //   judge:    everything else (usually content below the control), left to the reader
  const CHROME = 'header,nav,footer,[role=banner],[role=navigation],[role=contentinfo]';
  const LAYOUT_CHANGE = 5;
  async function interaction() {
    const { snap, after, moved, starts } = await changes();
    const ctl = snap.control;
    const c0 = snap.boxes.get(ctl);
    if (!ctl || !c0) throw new Error('measure: interaction() needs snapshot({control}) on a visible element');
    const regions = (ctl.getAttribute('aria-controls') || '').split(/\s+/).filter(Boolean)
      .map((id) => document.getElementById(id)).filter(Boolean);
    const inRegion = (el) => regions.some((r) => r === el || r.contains(el));
    const ctlChanged = moved.has(ctl);
    const out = { control: cssPath(ctl), expected: [], suspect: [], judge: [] };
    const raw = new Map(); // finding -> boxes before and after
    const add = (kind, rule, el, a, b, because) => {
      const f = { rule, selector: cssPath(el), actual: box(b), expected: box(a), because };
      raw.set(f, { a, b }); out[kind].push(f);
    };
    const FEEDBACK = '[aria-invalid="true"],[role="alert"]';
    const submits = ctl.form && ctl.type === 'submit'; // submitting expectedly grows fields with messages
    for (const [el, { a, b, switched }] of starts) {
      if (switched) add('suspect', 'jiggle-control', el, a, b, 'the control switched sides in the same region');
      else if (el === ctl) add('suspect', 'jiggle-control', el, a, b, 'the control moved or resized when used');
      else if (el.matches(FEEDBACK) || el.querySelector(FEEDBACK) || (submits && ctl.form.contains(el) && b.h > a.h + TOL))
        add('expected', 'feedback', el, a, b, 'shows validation or an alert');
      else if (ctl.contains(el)) add('expected', 'own-content', el, a, b, 'inside the control');
      else if (inRegion(el)) add('expected', 'controlled-region', el, a, b, 'inside its aria-controls region');
      else if (el.contains(ctl) || regions.some((r) => el.contains(r))) {
        if (regions.some((r) => el.contains(r))) add('expected', 'region-container', el, a, b, 'holds the aria-controls region');
        else if (!ctlChanged) add('judge', 'container-resized', el, a, b, 'holds the control');
        // else: a consequence of the control resizing, already reported
      } else if (el.closest(CHROME) && !el.closest(CHROME).contains(ctl)) add('suspect', 'jiggle-chrome', el, a, b, 'shared page chrome moved');
      else if (a.y + a.h <= c0.y + TOL) add('suspect', 'jiggle-above', el, a, b, 'above the control');
      else if (Math.min(a.y + a.h, c0.y + c0.h) - Math.max(a.y, c0.y) > TOL) add('suspect', 'jiggle-beside', el, a, b, 'beside the control');
      else add('judge', 'jiggle-below', el, a, b, 'below the control');
    }
    // Transient: changed while the page settled, back where it started at the end.
    for (const el of snap.during) {
      const a = snap.boxes.get(el); const b = after.get(el);
      if (!a || !b || moved.has(el) || el === ctl.parentElement) continue;
      if (ctl.contains(el) || inRegion(el) || (el !== ctl && el.contains(ctl))) continue;
      if ([...snap.during].some((p) => p !== el && p.contains(el) && !p.contains(ctl))) continue; // report the outermost
      add('suspect', 'jiggle-transient', el, a, b, 'moved or resized, then returned');
    }
    // Something that only moved, below content that expectedly grew or appeared (an opened
    // region, a validation message), was pushed down by it.
    const anchors = [...regions.map((r) => r.getBoundingClientRect().top + scrollY),
      ...out.expected.filter((e) => e.rule === 'feedback' || e.rule === 'controlled-region').map((e) => raw.get(e).a.y)];
    const pushed = (f) => {
      const { a, b } = raw.get(f);
      return Math.abs(a.w - b.w) <= TOL && Math.abs(a.h - b.h) <= TOL && b.y > a.y && anchors.some((y) => y <= a.y + TOL);
    };
    for (const kind of ['suspect', 'judge']) {
      const move = out[kind].filter((f) => f.rule !== 'jiggle-transient' && pushed(f));
      out[kind] = out[kind].filter((f) => !move.includes(f));
      out.expected.push(...move.map((f) => ({ ...f, rule: 'pushed-down', because: 'pushed down by content that opened above it' })));
    }
    // Many elements moving is a deliberate rearrangement (a collapsing sidebar, a new tab):
    // one item for the judge instead of a finding per element.
    const movers = [...out.suspect, ...out.judge];
    if (movers.length > LAYOUT_CHANGE) {
      out.judge = [{ rule: 'layout-change', selector: out.control, actual: `${movers.length} elements moved, e.g. ${movers.slice(0, 3).map((x) => x.selector.split(' > ').pop()).join(', ')}`,
        expected: 'only the control and what it controls', because: 'a large rearrangement is usually deliberate' }];
      out.suspect = [];
    }
    return out;
  }

  // Interactive elements: ARIA roles and native controls, with the viewport point a click would use.
  // Chrome's computedRole is not used: each call rebuilds the accessibility tree (~2 s on a real page).
  const ACT_ROLES = new Set(['button', 'checkbox', 'switch', 'tab', 'menuitem', 'menuitemcheckbox', 'menuitemradio',
    'combobox', 'radio', 'option', 'treeitem', 'textbox', 'searchbox', 'spinbutton', 'slider', 'DisclosureTriangle']);
  function roleOf(el) {
    if (el.getAttribute('role')) return el.getAttribute('role');
    const t = el.type;
    return { BUTTON: 'button', SUMMARY: 'DisclosureTriangle', SELECT: 'combobox', TEXTAREA: 'textbox',
      INPUT: { checkbox: 'checkbox', radio: 'radio', range: 'slider', number: 'spinbutton', button: 'button', submit: 'button', reset: 'button' }[t] || 'textbox' }[el.tagName] || '';
  }
  // Controls in scope, DOM order.
  const CANDIDATES = 'button,a[href],input,select,textarea,summary,[role],[tabindex],[contenteditable]';
  function actable(scope) {
    const root = typeof scope === 'string' ? document.querySelector(scope) : scope || document.body;
    if (!root) throw new Error(`measure: no element matches scope ${scope}`);
    return [root, ...root.querySelectorAll(CANDIDATES)].filter((el) => el.matches(CANDIDATES) && !el.ownerSVGElement && visible(el)
      && ACT_ROLES.has(roleOf(el)) && !el.disabled && !el.closest('[inert],[aria-hidden=true]') && el.getBoundingClientRect().width >= 1);
  }
  function controls(opts = {}) {
    const found = actable(opts.scope);
    return found.slice(0, opts.max || 12).map((el, index) => ({ index, role: roleOf(el), selector: cssPath(el),
      name: (el.getAttribute('aria-label') || el.getAttribute('placeholder') || el.textContent).trim().slice(0, 40) }));
  }
  // Scroll control `index` into view and snapshot around it; returns the point to click.
  function prepare(index, opts = {}) {
    const el = actable(opts.scope)[index];
    if (!el) return null;
    document.querySelectorAll('[data-acstack-control]').forEach((e) => e.removeAttribute('data-acstack-control'));
    el.setAttribute('data-acstack-control', ''); // the driver clicks it by this selector
    el.scrollIntoView({ block: 'center', inline: 'center' });
    snapshot({ scope: opts.scope, control: el });
    const r = el.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2, role: roleOf(el) };
  }

  // Drag and drop: items a pointer moves (a sortable row, a calendar block). An item is tracked by a
  // logical key (a data-*id, data-*key, or data-row attribute, its id, label, or text), so a node the
  // framework re-renders still counts as the same item.
  const DRAG = '[aria-roledescription*=sortable i],[aria-roledescription*=draggable i],[data-rbd-draggable-id],[data-rfd-draggable-id],[data-movable=true],[data-draggable=true],[data-sortable],[draggable=true]';
  const DRAG_HANDLE = '[data-rfd-drag-handle-draggable-id],[data-rbd-drag-handle-draggable-id],[data-drag-handle]';
  const itemKey = (el) => {
    // An id or key names the item; data-row, often a positional index, comes last.
    for (const re of [/^data-(.+-)?(id|key)$/, /^data-row$/]) for (const a of el.attributes) if (re.test(a.name) && a.value) return a.value;
    // Field values tell apart rows whose text is the same option list (sort rules, filters).
    const values = [...el.querySelectorAll('select,input')].map((f) => f.value).join('|');
    return el.id || el.getAttribute('aria-label') || (el.textContent.trim().slice(0, 60) + values) || null;
  };
  const itemKind = (el) => el.tagName.toLowerCase() + (el.classList[0] ? `.${CSS.escape(el.classList[0])}` : '');
  const center = (el) => { const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; };
  let surfaces = [];
  // Cheap discovery, no input: a reorder surface is a draggable item (a drag marker, or its own grab
  // cursor) among 2+ same-kind siblings, as in a sortable list or a calendar track with one movable
  // block. Links, editable text, sliders, and disabled items are never dragged.
  function draggables(opts = {}) {
    const root = typeof opts.scope === 'string' ? document.querySelector(opts.scope) : opts.scope || document.body;
    if (!root) throw new Error(`measure: no element matches scope ${opts.scope}`);
    const found = new Set(root.querySelectorAll(DRAG));
    for (const el of root.querySelectorAll('*')) {
      const c = getComputedStyle(el).cursor;
      if (/^(grab|move)$/.test(c) && el.parentElement && getComputedStyle(el.parentElement).cursor !== c) found.add(el);
    }
    const safe = (el) => visible(el) && itemKey(el) && el.getBoundingClientRect().width >= 8 && !el.matches(':disabled')
      && !el.closest('a[href],[contenteditable=true],[contenteditable=""],[aria-disabled=true],[inert],[role=slider],[role=scrollbar]');
    const seen = new Set();
    const peersOf = (el) => [...el.parentElement.children].filter((c) => c !== el && itemKind(c) === itemKind(el) && visible(c));
    surfaces = [];
    for (let handle of found) {
      if (!safe(handle)) continue;
      // A grip inside a row moves the row: the item is the nearest ancestor-or-self with a same-kind sibling.
      let el = handle;
      for (let up = 0; el && el !== root && up < 4 && !(el.parentElement && peersOf(el).length); up++) el = el.parentElement;
      if (!el?.parentElement || !root.contains(el) || seen.has(el.parentElement) || !peersOf(el).length) continue;
      seen.add(el.parentElement);
      // A marked row with its own grip (a drag-handle attribute, or a marked or grab-cursor child) is pressed at the grip.
      if (handle === el) handle = [...found].find((f) => f !== el && el.contains(f) && safe(f)) || [...el.querySelectorAll(DRAG_HANDLE)].find(safe) || el;
      // Its nearest peer, a draggable one first: the drop goes exactly onto that place.
      const at = center(el);
      const holds = (c) => c.matches(DRAG) || [...found].some((f) => c.contains(f));
      const dist = (c) => (holds(c) ? 0 : 1e6) + Math.hypot(center(c).x - at.x, center(c).y - at.y);
      surfaces.push([el, peersOf(el).sort((a, b) => dist(a) - dist(b))[0], handle]);
    }
    return surfaces.slice(0, opts.max || 4).map(([el, , handle], index) => ({ index, selector: cssPath(el), key: itemKey(el),
      handle: handle === el ? null : cssPath(handle), native: handle.getAttribute('draggable') === 'true' }));
  }
  // The pointer path for dragging surface `index`'s item exactly onto its neighbour's place.
  // offset moves the drop short of that place along the axis (a negative number) or past it.
  let pressedFrom = null;
  function prepareDrag(index, opts = {}) {
    const [a, b, handle] = surfaces[index] || [];
    if (!a) return null;
    a.scrollIntoView({ block: 'center', inline: 'center' });
    pressedFrom = sampler(a)();
    const ca = center(a); const cb = center(b); const from = center(handle);
    const axis = Math.abs(cb.y - ca.y) >= Math.abs(cb.x - ca.x) ? 'y' : 'x';
    const to = { x: from.x + cb.x - ca.x, y: from.y + cb.y - ca.y }; // the item's centre lands on the peer's
    to[axis] += Math.sign(cb[axis] - ca[axis]) * (opts.offset || 0);
    return { from, to, axis };
  }
  // Call just before the pointer is released: every item of the dragged kind is sampled each frame,
  // by key, from this moment until it settles.
  let watch = null;
  const sampler = (a) => {
    const root = a.parentElement.parentElement || document.body; // a neighbouring list, for a move between lists
    const kind = itemKind(a);
    return () => {
      const byKey = new Map();
      for (const el of root.querySelectorAll(kind)) {
        const k = itemKey(el);
        if (k && visible(el)) byKey.set(k, [...(byKey.get(k) || []), el]);
      }
      // Rows with the same key (two identical sort rules, a drag overlay's copy) fall back to the node itself.
      const m = new Map();
      for (const [k, list] of byKey) for (const el of list) {
        const r = el.getBoundingClientRect();
        m.set(list.length > 1 ? el : k, { el, x: r.left + scrollX, y: r.top + scrollY });
      }
      return m;
    };
  };
  const samePlaces = (p, q) => p.size === q.size && [...p].every(([k, a]) => q.has(k) && Math.abs(q.get(k).x - a.x) < 0.5 && Math.abs(q.get(k).y - a.y) < 0.5);
  function dragWatch(index) {
    const [a] = surfaces[index] || [];
    if (!a) throw new Error('measure: dragWatch() needs an index from draggables()');
    const sample = sampler(a);
    watch = { dragged: itemKey(a), node: a, frames: [sample()], t: performance.now(), sample };
    // Nothing of the dragged kind moved, appeared, or went while the pointer was held: the press missed the drag.
    watch.engaged = !pressedFrom || !samePlaces(pressedFrom, watch.frames[0]);
    pressedFrom = null;
    return { items: watch.frames[0].size, engaged: watch.engaged };
  }
  const DRAG_TOL = 3; // px: sub-pixel springs and rounding
  const SETTLED_MS = 300; const DRAG_CAP_MS = 2000;
  // After release: an item moves from where it was released toward where it ends, on each axis; moving
  // back (towards its start, or past where it was dropped) and returning is a snap-back or replay.
  async function dragResult() {
    if (!watch) throw new Error('measure: call acstackMeasure.dragWatch() before releasing the pointer');
    const w = watch; watch = null;
    let still = performance.now();
    while (performance.now() - w.t < DRAG_CAP_MS && performance.now() - still < SETTLED_MS) {
      await frame();
      const m = w.sample();
      if (!samePlaces(m, w.frames[w.frames.length - 1])) still = performance.now();
      w.frames.push(m);
    }
    const v = [];
    const last = w.frames[w.frames.length - 1];
    for (const [k, end] of last) {
      const series = w.frames.map((f) => f.get(k)).filter(Boolean);
      for (const axis of ['x', 'y']) {
        const path = series.map((p) => p[axis]);
        let nearest = Infinity; let back = 0;
        for (const p of path) { const d = Math.abs(p - end[axis]); back = Math.max(back, d - nearest); nearest = Math.min(nearest, d); }
        if (back <= DRAG_TOL) continue;
        // Turning points only: release, each reversal, end.
        const moves = path.filter((p, i) => i === 0 || Math.abs(p - path[i - 1]) >= 0.5);
        const turns = moves.filter((p, i) => i === 0 || i === moves.length - 1 || Math.sign(p - moves[i - 1]) !== Math.sign(moves[i + 1] - p));
        v.push({ rule: 'drag-snapback', selector: cssPath(end.el), actual: `"${typeof k === 'string' ? k : itemKey(k)}" ${axis} ${turns.map((p) => Math.round(p)).join(' → ')} after release`,
          expected: `moves once from ${Math.round(path[0])} to ${Math.round(end[axis])}`,
          because: k === w.dragged || k === w.node ? 'the dropped item went back before it settled' : 'another item moved back and crossed again' });
      }
    }
    return { violations: v, engaged: w.engaged, frames: w.frames.length, ms: Math.round(performance.now() - w.t), items: last.size };
  }

  // Cross-page: instances of the given React components on this page, found through React's
  // fiber tree, with the box and styles of each host element they render (first 40, DOM order).
  // types: [[name, component], ...]. Props that are not primitives, and className and style,
  // are left out of propsKey, so a className override counts as a difference, not a variant.
  const SNAP_PROPS = ['fontSize', 'fontFamily', 'fontWeight', 'lineHeight', 'color', 'backgroundColor', 'zIndex',
    'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft', 'marginTop', 'marginRight', 'marginBottom', 'marginLeft'];
  // Child indexes from <body>: one node contains another when its path is a prefix.
  const domPath = (el) => { const out = []; for (; el && el !== document.body; el = el.parentElement) out.unshift([...el.parentElement.children].indexOf(el)); return out.join('.'); };
  // opts.mark: tag the first visible element of the first instance with data-acstack-scope,
  // so run() and controls() can be scoped to it.
  function instances(types, opts = {}) {
    document.querySelectorAll('[data-acstack-scope]').forEach((el) => el.removeAttribute('data-acstack-scope'));
    const byType = new Map();
    for (const [name, t] of types) { byType.set(t, name); if (t?.type) byType.set(t.type, name); }
    const out = [];
    const fiberRoots = [document.body, ...document.body.querySelectorAll('*')].flatMap((el) => {
      const k = Object.keys(el).find((key) => key.startsWith('__reactContainer$'));
      return k && el[k] ? [el[k].stateNode?.current ?? el[k]] : []; // the root's live tree, not the first one
    });
    // Host elements the instance renders itself: its own markup, not children a page passed in.
    // React dev builds record each element's creator in _debugOwner; production builds lack it, so all count.
    const ownedBy = (host, f) => {
      if (!('_debugOwner' in host)) return true;
      for (let o = host._debugOwner; o; o = o._debugOwner) if (o === f || o === f.alternate) return true;
      return false;
    };
    const ownHosts = (f) => {
      const acc = [];
      const walk = (c) => {
        for (; c; c = c.sibling) {
          if (c.tag === 4) continue; // portal, rendered elsewhere
          if (c.tag === 5 && c.stateNode?.nodeType === 1 && ownedBy(c, f)) acc.push(c.stateNode);
          walk(c.child);
        }
      };
      walk(f.child);
      return acc;
    };
    const stack = [...fiberRoots];
    while (stack.length) {
      const f = stack.pop();
      const name = byType.get(f.type) ?? byType.get(f.elementType);
      if (name && !f.memoizedProps?.asChild) { // asChild: the element is its child's, styled by the caller
        const props = Object.entries(f.memoizedProps || {}).filter(([k, val]) =>
          !['className', 'style', 'children'].includes(k) && ['string', 'number', 'boolean'].includes(typeof val));
        if (typeof f.memoizedProps?.children === 'string') props.push(['children', f.memoizedProps.children]);
        const nodes = [];
        const seen = new Map(); // tag -> count, so paths survive page children placed between own nodes
        const hosts = [];
        for (const el of ownHosts(f)) {
          const tag = el.tagName.toLowerCase();
          seen.set(tag, (seen.get(tag) || 0) + 1);
          if (!visible(el)) continue;
          hosts.push(el);
          if (nodes.length >= 40) continue;
          const r = el.getBoundingClientRect(); const s = getComputedStyle(el); const p = el.parentElement;
          const node = { path: `${tag}${seen.get(tag)}`, selector: cssPath(el), text: el.textContent.trim().slice(0, 80),
            w: px(r.width), h: px(r.height), x: px(r.left + scrollX), parentW: p ? px(p.clientWidth) : null,
            classes: (el.getAttribute('class') || '').split(/\s+/).filter(Boolean), style: el.getAttribute('style') || '',
            dom: domPath(el), chrome: !!el.closest(CHROME) };
          for (const k of SNAP_PROPS) node[k] = s[k];
          nodes.push(node);
        }
        let top = hosts[0];
        while (top && !hosts.every((el) => top.contains(el))) top = top.parentElement;
        if (opts.mark && !document.querySelector('[data-acstack-scope]')) top?.setAttribute('data-acstack-scope', '');
        const controls = [...controlSlots(hosts, top)].flatMap(([key, slot]) => slot ?
          [{ key, selector: cssPath(slot.el), width: slot.width, side: slot.side }] : []);
        const cls = f.memoizedProps?.className;
        out.push({ component: name, propsKey: JSON.stringify(props.sort()), className: typeof cls === 'string' ? cls : '', nodes, controls });
      }
      for (let c = f.child; c; c = c.sibling) stack.push(c);
    }
    return out;
  }

  window.acstackMeasure = { run, snapshot, jiggle, settle, interaction, controls, prepare, draggables, prepareDrag, dragWatch, dragResult, instances };
  return run(window.ACSTACK_MEASURE_OPTIONS || {});
})();
