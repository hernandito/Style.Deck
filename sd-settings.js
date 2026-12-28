/* Style Deck: Settings › Style Deck. Your whole CSS: first-run import, sections, the full file, backups and settings.
 * Works on the same draft as the side panel (this browser), and saves through api.php. */
(() => {
  const hostEl = document.getElementById('sd-app'); if (!hostEl || hostEl.shadowRoot) return;
  const API = '/plugins/style.deck/api.php';
  const K_DRAFT = 'sd-draft';
  const ls = { get: (k) => { try { return localStorage.getItem(k); } catch (e) { return null; } }, set: (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch (e) {} } };
  const ss = { get: (k) => { try { return sessionStorage.getItem(k); } catch (e) { return null; } }, set: (k, v) => { try { v == null ? sessionStorage.removeItem(k) : sessionStorage.setItem(k, v); } catch (e) {} } };
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const OFF_OPEN = '@media not all { /* switched off in Style Deck */\n', OFF_CLOSE = '\n}';
  const INSIDE_RE = /\/\*\s*inside\s+(.+?)\s*\*\//;
  const when = (sec) => new Date(sec * 1000).toLocaleString([], { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });

  let doc = null, orig = '', text = '', rules = [], origRules = [], serverHash = '';
  let tab = 'sections', q = '', openSec = new Set(), peek = new Set(), showChanges = false, fileWhich = 'main', black = '', blackDirty = false;
  let setup = 1, ask = null, conflict = null, saving = false;
  let tidyOn = true, tidyShow = false, tidyRes = null; // Tidy up: on the import step, and the Settings card's last check

  /* ---------- the same small parser as the panel ---------- */
  function parse(t){
    const out = [];
    const skipStr = (k) => { const qq = t[k]; k++; while (k < t.length && t[k] !== qq) { if (t[k] === '\\') k++; k++; } return k + 1; };
    const skipCom = (k) => { const e = t.indexOf('*/', k + 2); return e < 0 ? t.length : e + 2; };
    const close = (j, to) => { let d = 0; for (let k = j; k < to; k++) { const c = t[k]; if (c === '/' && t[k + 1] === '*') { k = skipCom(k) - 1; continue; } if (c === '"' || c === "'") { k = skipStr(k) - 1; continue; } if (c === '{') d++; else if (c === '}' && --d === 0) return k; } return to - 1; };
    const scan = (from, to, media) => {
      let i = from;
      while (i < to) {
        const c = t[i];
        if (/\s/.test(c)) { i++; continue; }
        if (c === '/' && t[i + 1] === '*') { i = skipCom(i); continue; }
        const start = i; let j = i;
        while (j < to && t[j] !== '{' && t[j] !== ';' && t[j] !== '}') { if (t[j] === '/' && t[j + 1] === '*') { j = skipCom(j); continue; } if (t[j] === '"' || t[j] === "'") { j = skipStr(j); continue; } j++; }
        if (j >= to) break;
        if (t[j] !== '{') { i = j + 1; continue; }
        const e = close(j, to), pre = t.slice(start, j).trim();
        if (/^@media/i.test(pre)) scan(j + 1, e, pre.slice(6).trim()); else if (pre[0] !== '@') out.push({ sel: pre, start, end: e + 1, media });
        i = e + 1;
      }
    };
    scan(0, t.length, null);
    out.forEach((r, i) => { r.i = i; r.line = t.slice(0, r.start).split('\n').length; r.endLine = r.line + t.slice(r.start, r.end).split('\n').length - 1; r.off = r.media === 'not all'; });
    return out;
  }

  /* ---------- sorting rules into sections ---------- */
  const KNOWN = [
    ['Auto Update NG', /\baung|\.aung/], ['Backup Check', /\.bc-|#bc-root/], ['Black Box', /\.bb-|#bb-app/], ['Plugin Deck', /pdk|plugin-deck|plugin\.deck/i],
    ['Script Deck', /\.sd-|script-deck/i], ['Drive Placement', /\bdp-|driveplacement/i], ['Claude Code plugin', /claude-/],
    ['Docker Reports', /docker-reports/], ['Docker page + FolderView', /docker|folder|tooltipster-docker|ct-name|label-tab/i],
    ['Dashboard', /dashboard|div\.title/], ['Custom WebUI CSS page', /custom_css|SAVE_CONFIG/],
  ];
  const WIDE = [['Unraid-wide: header & menus', /nav-item|nav-user|UnraidUPC|icon-u-lock|Favorites|dropdown-menu/i], ['Unraid-wide: buttons & switches', /button|input\[type|switch-button/i], ['Unraid-wide: tables', /tablesorter|\btable\b|\bth\.|tr_last|\.orange/i]];
  function sectionOf(r, src){
    const m = [...src.slice(0, r.start).matchAll(/\/\*\s*@section\s+(.+?)\s*\*\//g)].pop();
    if (m) return { name: m[1], wide: false, marked: true };
    for (const [name, re] of KNOWN) if (re.test(r.sel)) return { name, wide: false };
    for (const [name, re] of WIDE) if (re.test(r.sel)) return { name, wide: true };
    return { name: 'Other', wide: true, other: true };
  }
  function sections(list, src){
    const map = new Map();
    list.forEach((r) => { const s = sectionOf(r, src); if (!map.has(s.name)) map.set(s.name, { ...s, rules: [] }); map.get(s.name).rules.push(r); });
    return [...map.values()].sort((a, b) => (a.other ? 2 : a.wide ? 1 : 0) - (b.other ? 2 : b.wide ? 1 : 0) || a.rules[0].start - b.rules[0].start);
  }

  /* ---------- switching rules off / on (in the draft) ---------- */
  function setRuleOn(r, on){
    const body = text.slice(r.start, r.end);
    if (on && r.off) {
      const wrapped = OFF_OPEN + body + OFF_CLOSE, at = text.lastIndexOf(OFF_OPEN, r.start);
      if (at >= 0 && text.slice(at, at + wrapped.length) === wrapped) text = text.slice(0, at) + body + text.slice(at + wrapped.length);
    } else if (!on && !r.off) text = text.slice(0, r.start) + OFF_OPEN + body + OFF_CLOSE + text.slice(r.end);
    rules = parse(text);
  }
  function setManyOn(list, on){ list.slice().sort((a, b) => b.start - a.start).forEach((r) => { const cur = rules.find((x) => x.start === r.start) || r; setRuleOn(cur, on); }); }

  let saveT;
  function saveDraft(now){ clearTimeout(saveT); const go = () => ls.set(K_DRAFT, text === orig ? null : JSON.stringify({ base: orig, text })); if (now) go(); else saveT = setTimeout(go, 300); }
  function changes(){
    if (rules.length < origRules.length) return null;
    const out = [];
    origRules.forEach((r, i) => { const a = orig.slice(r.start, r.end), b = text.slice(rules[i].start, rules[i].end); if (a !== b || r.off !== rules[i].off) out.push({ line: r.line, was: a, now: b, off: rules[i].off }); });
    rules.slice(origRules.length).forEach((r) => out.push({ line: null, was: null, now: text.slice(r.start, r.end) }));
    return out;
  }

  /* ---------- server ---------- */
  async function post(fields){
    // sent as a plain form (urlencoded), never FormData/multipart: Unraid's login check (nginx auth_request)
    // hands PHP the body length without the body, and PHP then waits forever for a multipart body
    const fd = new URLSearchParams();
    Object.entries(fields).forEach(([k, v]) => fd.append(k, v));
    fd.append('csrf_token', (typeof csrf_token !== 'undefined') ? csrf_token : '');
    // never leave a button waiting forever: give up after 20 s and say why it failed
    const ac = new AbortController(), tm = setTimeout(() => ac.abort(), 20000);
    try {
      const res = await fetch(API, { method: 'POST', body: fd, credentials: 'same-origin', signal: ac.signal });
      const raw = await res.text();
      let j; try { j = JSON.parse(raw); } catch (e) { j = { error: 'the server answered ' + res.status + (raw.trim() ? ': ' + raw.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 140) : ' with nothing') }; }
      return { status: res.status, j };
    } catch (e) {
      return { status: 0, j: { error: e.name === 'AbortError' ? 'no answer from the server after 20 seconds' : 'could not reach the server (' + e.message + ')' } };
    } finally { clearTimeout(tm); }
  }
  function takeDoc(d, keepDraft){
    doc = d; orig = d.css || ''; serverHash = d.hash || ''; black = d.black || ''; blackDirty = false;
    let dr = null; try { dr = JSON.parse(ls.get(K_DRAFT) || 'null'); } catch (e) {}
    text = keepDraft && dr && dr.base === orig ? dr.text : orig;
    if (!keepDraft || (dr && dr.base !== orig)) ls.set(K_DRAFT, null);
    origRules = parse(orig); rules = parse(text);
  }
  async function reload(){
    const res = await fetch(API + '?action=load&_=' + Date.now(), { cache: 'no-store', credentials: 'same-origin' });
    takeDoc(await res.json(), true); render();
  }
  function forSave(t){ // the same tidy-up as the panel: add missing ; and turn an unfinished one-word line into a comment
    const lines = t.split('\n'); let depth = 0;
    const fixed = lines.map((l, i) => {
      const code = l.replace(/\/\*.*?\*\//g, '');
      let out = l;
      if (depth > 0 && /^\s*-*[a-z][a-z-]*\s*$/i.test(code)) out = l.replace(/^(\s*)(.*?)(\s*)$/, '$1/* $2 */$3');
      else if (depth > 0 && /^\s*(--[\w-]+|[a-z-]+)\s*:\s*\S/i.test(code) && !/[;{},(]\s*$/.test(code)) {
        let j = i + 1; while (j < lines.length && !lines[j].trim()) j++;
        const nxt = j < lines.length ? lines[j].trim() : '}';
        if (/^(--[\w-]+|[a-z-]+)\s*:/i.test(nxt) || nxt.startsWith('}')) out = l.replace(/(\s*(\/\*.*?\*\/)?\s*)$/, ';$1');
      }
      depth = Math.max(0, depth + (code.match(/\{/g) || []).length - (code.match(/\}/g) || []).length);
      return out;
    });
    return fixed.join('\n');
  }
  /* ---------- tidy up: duplicates and broken bits, without changing how anything looks ----------
     Only changes that can't change what you see: the browser itself decides what is valid and which properties a
     line sets (a shorthand like "background" sets many). Kept as they are: anything vendor-prefixed (-webkit- etc.),
     selectors with pseudo-classes the browser doesn't know (another browser may), nested CSS, switched-off rules. */
  const TSHEET = (() => { try { return new CSSStyleSheet(); } catch (e) { return null; } })();
  const VENDOR = /-(webkit|moz|ms|o)-/i;
  function setsOf(prop, val){ // the properties this one line sets, per this browser; [] when the browser rejects it
    if (prop.startsWith('--')) return [prop];
    try { TSHEET.replaceSync('x{' + prop + ':' + val + '}'); } catch (e) { return []; }
    const st = TSHEET.cssRules[0] && TSHEET.cssRules[0].style;
    return st ? [...st] : [];
  }
  // Selector strength ("specificity") and whether two selectors could ever hit the same element. Rule order only
  // matters between rules of equal strength that can hit the same element; when unsure, assume it matters.
  function splitSel(sel){ const out = []; let d = 0, s = 0, q = ''; for (let i = 0; i < sel.length; i++) { const c = sel[i]; if (q) { if (c === q) q = ''; continue; } if (c === '"' || c === "'") q = c; else if (c === '(' || c === '[') d++; else if (c === ')' || c === ']') d--; else if (c === ',' && !d) { out.push(sel.slice(s, i).trim()); s = i + 1; } } out.push(sel.slice(s).trim()); return out; }
  const PE = /::[\w-]+|:(?:before|after|first-line|first-letter)\b/g;
  function spec(sel){ // [ids, classes+attributes+pseudo-classes, types+pseudo-elements], or null when unsure (:is(), escapes…)
    let s = sel.replace(/\/\*.*?\*\//g, '').trim();
    if (/[()\\]/.test(s)) return null;
    s = s.replace(/"[^"]*"|'[^']*'/g, '""');
    const attrs = (s.match(/\[[^\]]*\]/g) || []).length; s = s.replace(/\[[^\]]*\]/g, '');
    const pes = (s.match(PE) || []).length; s = s.replace(PE, '');
    const types = s.split(/[\s>+~]+/).filter((x) => /^[a-zA-Z]/.test(x)).length;
    return [(s.match(/#[\w-]+/g) || []).length, (s.match(/\.[\w-]+/g) || []).length + attrs + (s.match(/:[\w-]+/g) || []).length, types + pes];
  }
  function subject(sel){ const last = sel.replace(/\[[^\]]*\]/g, '').trim().split(/[\s>+~]+/).pop() || ''; return { type: (last.match(/^[a-zA-Z][\w-]*/) || [''])[0].toLowerCase(), id: (last.match(/#([\w-]+)/) || [, ''])[1] }; }
  function mayClash(selA, selX){ // could a rule with selector list selX change the order-outcome for rule selA?
    return splitSel(selA).some((a) => splitSel(selX).some((x) => {
      const sa = spec(a), sx = spec(x); if (!sa || !sx) return true;
      if (sa.join() !== sx.join()) return false;
      const ua = subject(a), ux = subject(x);
      if (ua.type && ux.type && ua.type !== ux.type) return false;
      if (ua.id && ux.id && ua.id !== ux.id) return false;
      return true;
    }));
  }
  const knownProp = (p) => p.startsWith('--') || (window.CSS && CSS.supports(p, 'inherit'));
  function selOk(sel){ try { TSHEET.replaceSync(sel + '{}'); return TSHEET.cssRules.length === 1; } catch (e) { return false; } }
  // a rule's declarations, with where each one sits in the text
  function declsOf(t, r){
    let open = -1;
    for (let k = r.start; k < r.end; k++) { if (t[k] === '/' && t[k + 1] === '*') { k = t.indexOf('*/', k + 2) + 1; continue; } if (t[k] === '"' || t[k] === "'") { const q = t[k]; k++; while (k < r.end && t[k] !== q) { if (t[k] === '\\') k++; k++; } continue; } if (t[k] === '{') { open = k; break; } }
    const bodyE = r.end - 1, out = { open, close: bodyE, decls: [], notes: [], nested: false };
    let k = open + 1, segS = k, depth = 0;
    const flush = (segE, semi) => {
      let cs = segS;
      for (;;) { while (cs < segE && /\s/.test(t[cs])) cs++; if (t[cs] === '/' && t[cs + 1] === '*') { const ce = t.indexOf('*/', cs + 2) + 2; out.notes.push(t.slice(cs, ce)); cs = ce; continue; } break; }
      if (cs >= segE) return;
      let ce = segE; while (ce > cs && /\s/.test(t[ce - 1])) ce--;
      const code = t.slice(cs, ce);
      if (code.includes('{')) { out.nested = true; return; }
      let e = semi ? segE + 1 : ce, tail = '';
      const m = /^[ \t]*(\/\*.*?\*\/)/.exec(t.slice(e, t.indexOf('\n', e) < 0 ? t.length : t.indexOf('\n', e)));
      if (semi && m) { tail = m[1]; e += m[0].length; }
      const colon = code.indexOf(':');
      if (colon < 1) { out.decls.push({ s: cs, e, code, tail, stray: true }); return; }
      const prop = code.slice(0, colon).trim(), val = code.slice(colon + 1).trim();
      out.decls.push({ s: cs, e, code, tail, prop: prop.startsWith('--') ? prop : prop.toLowerCase(), val, imp: /!\s*important\s*$/i.test(val) });
    };
    while (k < bodyE) {
      const c = t[k];
      if (c === '/' && t[k + 1] === '*') { k = t.indexOf('*/', k + 2) + 2; if (k < 2) k = bodyE; continue; }
      if (c === '"' || c === "'") { k++; while (k < bodyE && t[k] !== c) { if (t[k] === '\\') k++; k++; } k++; continue; }
      if (c === '(' || c === '{') depth++; else if ((c === ')' || c === '}') && depth > 0) depth--;
      else if (c === ';' && depth === 0) { flush(k, true); segS = k + 1; }
      k++;
    }
    flush(bodyE, false);
    // tails were also seen as notes of the next segment: drop those copies
    out.notes = out.notes.filter((n) => !out.decls.some((d) => d.tail === n));
    return out;
  }
  function tidy(src){
    if (!TSHEET) return { text: src, fixes: [] };
    const eol = src.includes('\r\n') ? '\r\n' : '\n', t = src;
    const lineAt = (i) => t.slice(0, i).split('\n').length;
    const fixes = [];
    const R = parse(t).map((r) => {
      const d = declsOf(t, r);
      const inside = (t.slice(r.start, r.end).match(INSIDE_RE) || [])[1] || '';
      const key = r.sel.replace(/\/\*.*?\*\//g, '').replace(/\s+/g, ' ').replace(/\s*([,>+~])\s*/g, '$1').trim() + '|' + (r.media || '') + '|' + inside;
      const decls = d.decls.map((x) => ({ ...x, sets: x.stray ? [] : setsOf(x.prop, x.val), line: lineAt(x.s) }));
      return { ...r, ...d, decls, key, keep: [...decls], gone: false, changed: false, skip: r.off || d.nested || d.open < 0 };
    });
    const live = (x) => !x.stray && x.sets.length;
    const covers = (a, b) => live(a) && live(b) && !VENDOR.test(a.code + b.code) && a.sets.every((p) => b.sets.includes(p)) && (b.imp || !a.imp);
    // 1. broken bits inside each rule
    R.forEach((r) => {
      if (r.skip) return;
      if (!selOk(r.sel) && !/:|\\/.test(r.sel) && !VENDOR.test(r.sel)) {
        r.gone = true; fixes.push({ line: r.line, sel: r.sel, what: 'The selector isn’t valid CSS, so this rule never applied. Removed.' }); return;
      }
      // [class^=‘mem’]: curly quotes typed instead of straight ones. Browsers read them as part of the name, so the rule
      // looks for a class that literally starts with ‘ and never matches anything.
      if (/\[[^\]]*=\s*[‘’“”][^\]]*\]/.test(r.sel) && !r.sel.split(',').some((p) => !/\[[^\]]*=\s*[‘’“”][^\]]*\]/.test(p))) {
        r.gone = true; fixes.push({ line: r.line, sel: r.sel, what: 'Curly quotes (‘ ’) instead of straight quotes (\' \'), so this rule looks for a name that starts with ‘ and never applied. Removed.' }); return;
      }
      r.keep = r.decls.filter((x) => {
        if (x.stray) { fixes.push({ line: x.line, sel: r.sel, what: `A stray “${x.code}” the browser ignored. Removed.` }); return false; }
        if (!x.sets.length && knownProp(x.prop) && !VENDOR.test(x.code)) { fixes.push({ line: x.line, sel: r.sel, what: `“${x.code}” isn’t valid CSS, so the browser ignored it. Removed.` }); return false; }
        return true;
      });
      const dead = r.keep.filter((a, i) => r.keep.slice(i + 1).some((b) => covers(a, b)));
      dead.forEach((a) => fixes.push({ line: a.line, sel: r.sel, what: `“${a.code}” is set again further down in the same rule, so it never counted. Removed.` }));
      r.keep = r.keep.filter((a) => !dead.includes(a));
      if (r.keep.length !== r.decls.length) r.changed = true;
    });
    // 2. the same selector more than once: drop what the later copy overrides, then merge when nothing in between could care
    // moving these lines of rule M past the rules between positions i and j: could that change anything?
    // Only a rule in between that sets one of the same properties, with the same !important, with a selector of equal
    // strength that could hit the same element. The first such rule is returned (for the explanation).
    const blocker = (decls, M, i, j) => {
      for (let k = i + 1; k < j; k++) {
        const X = R[k];
        if (X.gone || X.off) continue;
        if (X.nested || X.skip) return X;
        if (!mayClash(M.sel, X.sel)) continue;
        if (decls.some((d) => !d.sets.length || X.keep.some((x) => x.imp === d.imp && x.sets.some((p) => d.sets.includes(p))))) return X;
      }
      return null;
    };
    for (let pass = 0; pass < 5; pass++) {
      let did = false;
      for (let i = 0; i < R.length; i++) for (let j = i + 1; j < R.length; j++) {
        const A = R[i], B = R[j];
        if (A.gone || B.gone || A.skip || B.skip || A.key !== B.key) continue;
        const dead = A.keep.filter((a) => B.keep.some((b) => covers(a, b)));
        A.keep = A.keep.filter((a) => !dead.includes(a));
        const sel = A.sel.replace(/\s+/g, ' ');
        const why = dead.length ? ` (${dead.map((d) => d.prop).join(', ')} from line ${A.line} never counted: line ${B.line} sets ${dead.length > 1 ? 'them' : 'it'} again)` : '';
        if (!A.keep.length) { A.gone = true; did = true; fixes.push({ line: A.line, sel, what: `Same selector again at line ${B.line}, which overrides everything here${why}. The copy at line ${A.line} is removed.` }); continue; }
        const up = blocker(B.keep, B, i, j);
        if (!up) { A.keep = A.keep.concat(B.keep); A.changed = true; B.gone = true; did = true; fixes.push({ line: A.line, sel, what: `Same selector at lines ${A.line} and ${B.line}: merged into one rule at line ${A.line}${why}.` }); continue; }
        const down = blocker(A.keep, A, i, j);
        if (!down) { B.keep = A.keep.concat(B.keep); B.changed = true; A.gone = true; did = true; fixes.push({ line: A.line, sel, what: `Same selector at lines ${A.line} and ${B.line}: merged into one rule at line ${B.line}${why}.` }); continue; }
        if (dead.length) { A.changed = true; did = true; }
        if (!A.apart) { A.apart = true; fixes.push({ info: !dead.length, line: A.line, sel, what: `Same selector at lines ${A.line} and ${B.line}${why}${dead.length ? '; the rest is' : ':'} left as two rules, because the rule at line ${up.line} (${up.sel.replace(/\s+/g, ' ').slice(0, 60)}) sets the same properties in between and merging could change what you see.` }); }
      }
      // a merged rule can now set something twice
      R.forEach((r) => { if (r.gone || r.skip) return; const dd = r.keep.filter((a, i) => r.keep.slice(i + 1).some((b) => covers(a, b))); if (dd.length) { r.keep = r.keep.filter((a) => !dd.includes(a)); r.changed = true; did = true; } });
      if (!did) break;
    }
    // 3. empty rules
    R.forEach((r) => { if (!r.gone && !r.skip && !r.keep.length && !r.notes.length && !r.decls.some((x) => x.stray)) { if (!r.decls.length) fixes.push({ line: r.line, sel: r.sel, what: 'An empty rule. Removed.' }); r.gone = true; } });
    // write it out, from the end so the positions stay right
    let out = t;
    R.slice().sort((a, b) => b.start - a.start).forEach((r) => {
      if (r.gone) {
        let s = r.start, e = r.end;
        while (e < out.length && (out[e] === ' ' || out[e] === '\t')) e++;
        if (out.startsWith(eol, e)) e += eol.length;
        const ls = out.lastIndexOf('\n', s - 1) + 1;
        if (!out.slice(ls, s).trim()) s = ls; // the rule started its line: take the indent too
        const a = out.slice(0, s); let b = out.slice(e);
        // leave at most one blank line where the rule was
        const n = (x) => (x.match(/(\r?\n)/g) || []).length;
        const endA = (a.match(/(\r?\n)+$/) || [''])[0], startB = (b.match(/^(\r?\n)+/) || [''])[0];
        if (n(endA) + n(startB) > 2) b = b.slice(startB.length).replace(/^/, eol.repeat(Math.max(0, 2 - n(endA))));
        out = a + b;
        return;
      }
      if (!r.changed) return;
      const head = out.slice(r.start, r.open + 1), oneLine = !t.slice(r.start, r.end).includes('\n');
      const ind = (t.slice(r.open + 1, r.close).match(/\n([ \t]+)\S/) || [, '  '])[1];
      const lines = r.notes.concat(r.keep.map((d) => d.code + ';' + (d.tail ? ' ' + d.tail : '')));
      const body = oneLine && lines.length <= 1 ? ' ' + lines.join(' ') + ' }' : eol + lines.map((l) => ind + l).join(eol) + eol + '}';
      out = out.slice(0, r.start) + head + body + out.slice(r.end);
    });
    fixes.sort((a, b) => a.line - b.line);
    // notes that change nothing ("left as two rules") are listed for information, but are not fixes
    return { text: out, fixes: fixes.filter((f) => !f.info), notes: fixes.filter((f) => f.info) };
  }
  window.SDTIDY = tidy; // for tests

  async function save(force){
    if (saving) return;
    saving = true; render();
    const ch = changes(), toWrite = forSave(text);
    const note = ch ? `${ch.length} rule${ch.length === 1 ? '' : 's'} changed in Settings` : 'Edited in Settings';
    try {
      const { status, j } = await post({ action: 'save', text: toWrite, base: serverHash, note, force: force ? '1' : '0' });
      if (status === 409 && j.conflict) { conflict = j; return; }
      if (!j.ok) throw new Error(j.error || ('HTTP ' + status));
      orig = toWrite; text = toWrite; origRules = parse(orig); rules = parse(text); serverHash = j.hash; doc.backups = j.backups; doc.mtime = j.mtime; doc.exists = true;
      ls.set(K_DRAFT, null); conflict = null;
      toast(j.backup ? 'Saved. A backup of the previous version was kept.' : 'Saved.');
    } catch (e) { toast('Could not save: ' + e.message); }
    finally { saving = false; render(); }
  }

  /* ---------- UI ---------- */
  const STYLE = `
  :host{all:initial;display:block}
  *{box-sizing:border-box}
  .w{font:14px/1.5 Inter,"Segoe UI",system-ui,-apple-system,sans-serif;color:#1d1d1d;max-width:1100px;margin:0 auto 40px}
  button{font:inherit;cursor:pointer;color:inherit}
  .head{display:flex;align-items:center;gap:10px;flex-wrap:wrap;background:#e5e5e5;border:1px solid #b4b4b4;border-radius:8px 8px 0 0;padding:10px 14px}
  .head h2{margin:0;font-size:22px;font-weight:800}
  .head img{width:48px;height:48px}
  .grow{flex:1}
  .tabs{display:flex;gap:2px;flex-wrap:wrap;background:#efefef;border:1px solid #b4b4b4;border-top:0;padding:6px 8px 0}
  .tabs button{border:1px solid transparent;border-bottom:0;background:none;padding:7px 14px;border-radius:7px 7px 0 0;font-weight:600;color:#555;font-size:13.5px}
  .tabs button:hover{color:#1d1d1d}
  .tabs button[aria-selected="true"]{background:#fff;border-color:#b4b4b4;color:#1d1d1d;box-shadow:inset 0 3px 0 #d45e0b}
  .panel{background:#fff;border:1px solid #b4b4b4;border-top:0;border-radius:0 0 8px 8px;padding:14px;display:flex;flex-direction:column;gap:12px}
  .draftbar{display:flex;flex-wrap:wrap;gap:8px;align-items:center;background:#f4f4f4;border:1px solid #e3e3e3;border-radius:8px;padding:7px 10px;font-size:13px;color:#444}
  .btn{height:30px;padding:0 12px;border-radius:7px;border:1px solid #b4b4b4;background:#fff;font-size:13px;font-weight:600;display:inline-flex;align-items:center;gap:6px;white-space:nowrap;text-decoration:none;color:#1d1d1d}
  .btn:hover{border-color:#7c9be0;background:#f3f6fd}
  .btn.pri{background:#d45e0b;border-color:#d45e0b;color:#fff}
  .btn.pri:hover{background:#b94f08;border-color:#b94f08}
  .btn.dk{background:#3a3a3a;border-color:#3a3a3a;color:#fff}
  .btn.dk:hover{background:#2f4f8f;border-color:#2f4f8f}
  .btn.sm{height:26px;padding:0 9px;font-size:12px}
  .btn:disabled{opacity:.6;cursor:default}
  .hint{color:#5f5f5f;font-size:12.5px}
  .note{background:#f7f7f7;border:1px solid #e3e3e3;border-radius:8px;padding:10px 12px;font-size:13px;color:#444}
  .banner{display:flex;gap:10px;align-items:flex-start;border-radius:8px;padding:10px 12px;font-size:13px}
  .banner .ic{flex:none;width:22px;height:22px;border-radius:50%;display:grid;place-items:center;font-weight:800;font-size:12px;color:#fff}
  .banner .t{flex:1;min-width:0;display:flex;flex-direction:column;gap:7px}
  .banner.warn{background:#fef6dc;border:1px solid #ecd38a;color:#6b4a00}.banner.warn .ic{background:#c7930a}
  .banner.ok{background:#e8f6ec;border:1px solid #b7dfc3;color:#14532d}.banner.ok .ic{background:#16a34a}
  .banner.info{background:#eef3fd;border:1px solid #c9d7f5;color:#1e3a75}.banner.info .ic{background:#4977d1}
  .banner.bad{background:#fff4f4;border:1px solid #f1c4c4;color:#7f1d1d}.banner.bad .ic{background:#dc2626}
  .row{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
  .kv{display:grid;grid-template-columns:auto minmax(0,1fr);gap:4px 12px;font-size:13px}
  .kv span:nth-child(odd){color:#666}
  code,.m{font:12px "JetBrains Mono",ui-monospace,Menlo,Consolas,monospace;overflow-wrap:anywhere}
  .search{display:flex;gap:10px;align-items:center;flex-wrap:wrap}
  .search input{flex:1;min-width:200px;height:32px;border:1px solid #c8c8c8;border-radius:7px;padding:0 10px;font-size:13px}
  .search input:focus{outline:none;border-color:#7c9be0}
  .grp{font-size:11px;font-weight:700;letter-spacing:.07em;text-transform:uppercase;color:#777;margin:6px 0 -4px}
  .sec{border:1px solid #d6d6d6;border-radius:9px;background:#fff;overflow:hidden}
  .sec.off{background:#fafafa}
  .sech{display:flex;align-items:center;gap:10px;padding:8px 12px;cursor:pointer}
  .sech:hover{background:#f6f8fd}
  .car{width:14px;color:#777;font-size:11px}
  .sname{font-weight:700;font-size:14px}
  .sec.off .sname{color:#888}
  .count{font-size:12px;color:#666}
  .pill{font-size:10.5px;font-weight:700;letter-spacing:.04em;text-transform:uppercase;padding:0 6px;border-radius:999px;background:#e8eefc;color:#2f4f8f}
  .sw{display:inline-flex;align-items:center;gap:7px;border:0;background:none;padding:0;font-size:12.5px;color:#444}
  .sw .t{width:34px;height:20px;border-radius:999px;background:#c3c3c3;position:relative;transition:background .15s;flex:none}
  .sw .t::after{content:"";position:absolute;top:2px;left:2px;width:16px;height:16px;border-radius:50%;background:#fff;transition:left .15s}
  .sw[aria-checked="true"] .t{background:#d45e0b}
  .sw[aria-checked="true"] .t::after{left:16px}
  .sw[aria-checked="mixed"] .t{background:#e9a36b}
  .sw[aria-checked="mixed"] .t::after{left:9px}
  .sw.static{cursor:default}
  .rows{border-top:1px solid #eee}
  .rowr{display:grid;grid-template-columns:auto 92px minmax(0,1fr) auto;gap:10px;align-items:center;padding:5px 12px;font-size:12.5px;border-top:1px solid #f3f3f3}
  .rowr:first-child{border-top:0}
  .rowr.off{color:#999}
  .ln{font-variant-numeric:tabular-nums;color:#666}
  .sel{font:12px "JetBrains Mono",ui-monospace,Menlo,Consolas,monospace;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .rowr.off .sel{text-decoration:line-through}
  pre.code{margin:0 12px 8px;padding:8px 10px;background:#262626;color:#e8e8e8;border-radius:7px;font:12px/1.55 "JetBrains Mono",ui-monospace,Menlo,Consolas,monospace;white-space:pre-wrap;overflow-wrap:anywhere}
  textarea.file{width:100%;height:60vh;border:1px solid #c8c8c8;border-radius:8px;padding:10px 12px;font:12.5px/1.6 "JetBrains Mono",ui-monospace,Menlo,Consolas,monospace;background:#262626;color:#80eb90;resize:vertical;tab-size:2;caret-color:#fff}
  .tidy{border:1px solid #c9dcc0;background:#f3f9ef;border-radius:8px;padding:10px 12px;margin:10px 0 4px}
  .tidy label{display:flex;gap:8px;align-items:flex-start;cursor:pointer}
  .tidy input{margin-top:3px;accent-color:#d45e0b}
  .tfix{list-style:none;margin:8px 0 0;padding:0;max-height:340px;overflow:auto;border:1px solid #d8d8d8;border-radius:8px;background:#fff}
  .tfix li{display:grid;grid-template-columns:64px 1fr;gap:1px 10px;padding:7px 10px;border-top:1px solid #eee}
  .tfix li:first-child{border-top:0}
  .tfix .tln{grid-row:span 2;color:#777;font-size:12px;padding-top:1px}
  .tfix li.info{color:#666;background:#fafafa}
  .tfix code{font-size:12px;color:#555;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .tagblk{display:inline-block;background:#262626;color:#fff;border-radius:5px;padding:0 6px;font-size:11px;font-weight:700;margin-right:4px}
  textarea.file:focus{outline:none;border-color:#7c9be0}
  .seg{display:inline-flex;border:1px solid #b4b4b4;border-radius:7px;overflow:hidden}
  .seg button{border:0;background:#fff;padding:4px 11px;font-size:12.5px;font-weight:600}
  .seg button+button{border-left:1px solid #b4b4b4}
  .seg button[aria-pressed="true"]{background:#3a3a3a;color:#fff}
  .chg{border:1px solid #e3e3e3;border-radius:8px;overflow:hidden}
  .chg .lab{font-size:12px;font-weight:600;padding:4px 10px;background:#f4f4f4;color:#444}
  .chg pre{margin:0;padding:6px 10px;font:12px/1.5 "JetBrains Mono",ui-monospace,monospace;white-space:pre-wrap;overflow-wrap:anywhere}
  .chg .was{background:#fff4f4;color:#7f1d1d}.chg .now{background:#ecfdf3;color:#14532d}
  .chg .offc{background:#f6f6f6;color:#888;text-decoration:line-through}
  table.bk{width:100%;border-collapse:collapse;font-size:13px}
  table.bk th{text-align:left;font-size:11.5px;text-transform:uppercase;letter-spacing:.05em;color:#777;padding:6px 8px;border-bottom:1px solid #e3e3e3}
  table.bk td{padding:7px 8px;border-bottom:1px solid #f0f0f0;vertical-align:middle;font-variant-numeric:tabular-nums}
  .cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(310px,1fr));gap:12px}
  .card{border:1px solid #d6d6d6;border-radius:9px;padding:12px 14px;display:flex;flex-direction:column;gap:8px}
  .card h3{margin:0;font-size:14px}
  .card p{margin:0;font-size:13px;color:#444}
  .opt{display:flex;gap:10px;align-items:center;font-size:13px;flex-wrap:wrap}
  .ok{color:#088908;font-weight:400}.no{color:#b45309;font-weight:600}
  .setup{border:1px solid #b4b4b4;border-top:0;background:#fff;border-radius:0 0 8px 8px;padding:14px;display:flex;flex-direction:column;gap:10px}
  .stag{font-size:11px;font-weight:700;padding:1px 8px;border-radius:999px;background:#fdf0d8;color:#8a4b06}
  .cmp{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:8px}
  .cmp .c{border:1px solid #e1e1e1;border-radius:8px;overflow:hidden;min-width:0}
  .cmp .h{font-size:11.5px;font-weight:700;padding:4px 8px;background:#f4f4f4}
  .cmp pre{margin:0;padding:6px 8px;font:11.5px/1.5 "JetBrains Mono",ui-monospace,monospace;white-space:pre-wrap;overflow-wrap:anywhere}
  .cmp .mine pre{background:#ecfdf3;color:#14532d}.cmp .theirs pre{background:#fff4f4;color:#7f1d1d}
  .toast{position:fixed;left:50%;bottom:24px;transform:translateX(-50%);background:#1d1d1d;color:#fff;padding:8px 14px;border-radius:9px;font-size:13px;z-index:9;box-shadow:0 8px 24px rgba(0,0,0,.3)}
  [hidden]{display:none !important}`;
  const root = hostEl.attachShadow({ mode: 'open' });
  root.innerHTML = `<style>${STYLE}</style><div class="w"><div id="app"><div class="hint">Loading your CSS…</div></div><div class="toast" id="toast" hidden></div></div>`;
  const $ = (s) => root.querySelector(s);
  let tt; function toast(m){ const el = $('#toast'); el.textContent = m; el.hidden = false; clearTimeout(tt); tt = setTimeout(() => { el.hidden = true; }, 4500); }
  const HEAD = (extra) => `<div class="head"><img src="/plugins/style.deck/style-deck.svg" alt=""><h2>Style Deck</h2><span class="grow"></span>${extra || '<span class="hint">Your whole CSS: sections, the full file, backups and settings.</span>'}</div>`;

  function render(){
    const app = $('#app');
    try {
      if (!doc.exists) { app.innerHTML = HEAD('<span class="stag">' + (setup === 2 ? 'step 2 of 2' : 'getting started') + '</span>') + `<div class="setup">${setupHTML()}</div>`; return; }
      app.innerHTML = HEAD()
        + `<div class="tabs" role="tablist">${[['sections', 'Sections'], ['file', 'Whole file'], ['backups', 'Backups'], ['settings', 'Settings']].map(([k, l]) => `<button role="tab" data-tab="${k}" aria-selected="${tab === k}">${l}</button>`).join('')}</div>`
        + `<div class="panel">${bothHTML()}${conflictHTML()}${draftbarHTML()}${tabHTML()}</div>`;
    } catch (e) { app.innerHTML = `<div class="banner bad"><span class="ic">!</span><div class="t"><b>This page hit a problem.</b> Please tell Claude: <code>${esc(e.message)}</code></div></div>`; console.error(e); }
  }
  function tabHTML(){ return tab === 'sections' ? sectionsHTML() : tab === 'file' ? fileHTML() : tab === 'backups' ? backupsHTML() : settingsHTML(); }

  const fixListHTML = (fx, notes) => `<ul class="tfix">${fx.concat(notes || []).sort((a, b) => a.line - b.line).map((f) => `<li${f.info ? ' class="info"' : ''}><span class="tln">Line ${f.line}</span><code title="${esc(f.sel)}">${esc(f.sel)}</code><span>${f.info ? '<b>For information:</b> ' : ''}${esc(f.what)}</span></li>`).join('')}</ul>`;
  const fixCount = (n) => `${n} thing${n === 1 ? '' : 's'}`;

  /* first run: import from Custom WebUI CSS, or start empty */
  function setupHTML(){
    const cc = doc.customcss;
    if (setup === 2 && doc.customText != null) {
      const src = doc.customText, list = parse(src), secs = sections(list, src), own = secs.filter((s) => !s.wide), wide = secs.filter((s) => s.wide);
      const line = (s) => `<div class="sec"><div class="sech" style="cursor:default"><span class="sw static" role="img" aria-label="on"><span class="t" style="background:#d45e0b"></span></span><span class="sname">${esc(s.name)}</span><span class="count">${s.rules.length} rule${s.rules.length > 1 ? 's' : ''}</span></div></div>`;
      const td = tidy(src), n = td.fixes.length;
      const tidyBox = n
        ? `<div class="tidy"><label><input type="checkbox" data-tidyon ${tidyOn ? 'checked' : ''}><span><b>Tidy up while importing</b> (${fixCount(n)}): the same selector written twice is merged, and lines that were overridden, broken or stray are removed. <b>Your pages look exactly the same.</b> The untidied copy is kept in Backups.</span></label>`
          + `<div class="row" style="margin-top:6px"><button class="btn sm" data-act="tidy-show">${tidyShow ? 'Hide the list' : `Show the ${fixCount(n)}`}</button></div>${tidyShow ? fixListHTML(td.fixes, td.notes) : ''}</div>`
        : '<p class="hint">Checked for duplicate rules and broken bits: none found.</p>';
      return `<p class="hint" style="margin:0">This is how your rules will be grouped. You can switch groups off, look at each rule, or name your own groups any time later.</p>`
        + (own.length ? `<div class="grp">Pages and plugins</div>${own.map(line).join('')}` : '')
        + (wide.length ? `<div class="grp">Unraid-wide</div>${wide.map(line).join('')}` : '')
        + tidyBox
        + `<div class="row" style="margin-top:4px"><span class="hint">${list.length} rules in ${secs.length} groups. They are copied to <code>${esc(doc.paths.css)}</code>; your original file stays exactly as it is.</span><span class="grow"></span><button class="btn" data-setup="back">Back</button><button class="btn pri" data-setup="import">Import ${list.length} rules</button></div>`;
    }
    if (cc && cc.hasFile) {
      return `<div class="banner info"><span class="ic">i</span><div class="t"><b>Found your Custom WebUI CSS file</b>
        <div class="kv"><span>File</span><code>${esc(cc.file)}</code><span>Size</span><span>${cc.lines} lines, ${cc.rules} rules</span>${cc.blackLines ? `<span>Black-theme file</span><span>yes (${cc.blackLines} line${cc.blackLines > 1 ? 's' : ''})</span>` : ''}</div>
        <div>Bring it into Style Deck? Your original file is <b>copied</b>, never changed or deleted.</div>
        <div class="row"><button class="btn pri" data-setup="next">Import my CSS…</button><button class="btn" data-setup="empty">Start with an empty file</button></div></div></div>`;
    }
    return `<div class="banner info"><span class="ic">i</span><div class="t"><b>Welcome to Style Deck</b><div>Style Deck keeps your own CSS for the Unraid pages. Start with an empty file, then open any page and click the paint-brush icon in the header to pick a part and style it.</div>
      <div class="row"><button class="btn pri" data-setup="empty">Start</button></div></div></div>`;
  }

  function bothHTML(){
    const cc = doc.customcss;
    if (ss.get('sd-cc-off-note')) { ss.set('sd-cc-off-note', null); return `<div class="banner ok"><span class="ic">✓</span><div class="t"><b>Custom WebUI CSS is switched off</b><div>Only Style Deck loads your CSS now. Custom WebUI CSS and its file are still there; you can switch it back on in <span class="m">Settings › Custom WebUI CSS</span> or on the Settings tab here.</div></div></div>`; }
    if (!cc || !cc.enabled || doc.cfg.BOTH_OK === 'yes' || doc.cfg.ENABLED === 'no') return '';
    if (ask === 'cc-off') return `<div class="banner warn"><span class="ic">!</span><div class="t"><b>Switch Custom WebUI CSS off?</b><div>It stays installed and keeps its file. Only its own Enable setting is turned off, so your CSS is loaded once, by Style Deck.</div><div class="row"><button class="btn dk" data-act="cc-off">Switch it off</button><button class="btn" data-act="cancel">Cancel</button></div></div></div>`;
    return `<div class="banner warn"><span class="ic">!</span><div class="t"><b>Custom WebUI CSS is also adding CSS to your pages</b><div>Both plugins are loading your styles, so some rules load twice, and a change in one can be undone by the other.</div>
      <div class="row"><button class="btn dk" data-act="ask-cc-off">Switch Custom WebUI CSS off</button><button class="btn" data-act="keep-both">Keep both</button><span class="hint">You can switch it back on any time.</span></div></div></div>`;
  }
  function conflictHTML(){
    if (!conflict) return '';
    const theirs = conflict.css || '', tr = parse(theirs), mr = rules, diffs = [];
    for (let i = 0; i < Math.max(tr.length, mr.length) && diffs.length < 6; i++) {
      const a = tr[i] ? theirs.slice(tr[i].start, tr[i].end) : null, b = mr[i] ? text.slice(mr[i].start, mr[i].end) : null;
      if (a !== b) diffs.push({ a, b });
    }
    return `<div class="banner warn"><span class="ic">!</span><div class="t"><b>Your CSS was saved somewhere else at ${esc(when(conflict.mtime))}</b>, after this page loaded it (another tab, or the side panel). Nothing has been overwritten.
      ${diffs.map((d) => `<div class="cmp"><div class="c mine"><div class="h">Yours (this page)</div><pre>${d.b != null ? esc(d.b) : '(not in yours)'}</pre></div><div class="c theirs"><div class="h">The saved one</div><pre>${d.a != null ? esc(d.a) : '(not in the saved one)'}</pre></div></div>`).join('')}
      <div class="row"><button class="btn pri" data-act="keep-mine">Keep mine</button><button class="btn" data-act="keep-theirs">Keep the saved one</button><span class="hint">Keep mine still keeps a backup of the saved one first.</span></div></div></div>`;
  }
  function draftbarHTML(){
    if (text === orig) return '';
    const ch = changes(), n = ch ? ch.length : '?';
    return `<div class="draftbar">● <b>${n} rule${n === 1 ? '' : 's'} changed</b>, not saved yet. The side panel uses the same draft.<span class="grow"></span>`
      + `<button class="btn pri sm" data-act="save" ${saving ? 'disabled' : ''}>${saving ? 'Saving…' : 'Save'}</button><button class="btn sm" data-act="show-changes">Show the changes</button><button class="btn sm" data-act="discard">Discard</button></div>`;
  }

  /* Sections tab */
  function swHTML(state, attr){ return `<button class="sw" role="switch" aria-checked="${state}" ${attr}><span class="t"></span>${state === 'false' ? 'Off' : state === 'mixed' ? 'Some off' : 'On'}</button>`; }
  function sectionsHTML(){
    const all = sections(rules, text), qq = q.trim().toLowerCase();
    const match = (r) => !qq || r.sel.toLowerCase().includes(qq) || text.slice(r.start, r.end).toLowerCase().includes(qq);
    const secHTML = (s) => {
      const list = s.rules.filter(match); if (!list.length) return '';
      const offN = s.rules.filter((r) => r.off).length, state = offN === 0 ? 'true' : offN === s.rules.length ? 'false' : 'mixed';
      const open = openSec.has(s.name) || !!qq;
      return `<div class="sec ${state === 'false' ? 'off' : ''}"><div class="sech" data-sec="${esc(s.name)}"><span class="car">${open ? '▾' : '▸'}</span><span class="sname">${esc(s.name)}</span>`
        + `${s.marked ? '<span class="pill" title="Named by a /* @section … */ line in your file">your group</span>' : ''}<span class="count">${s.rules.length} rule${s.rules.length > 1 ? 's' : ''}${offN ? `, ${offN} off` : ''}</span><span class="grow"></span>`
        + `${swHTML(state, `data-secsw="${esc(s.name)}"`)}</div>`
        + (open ? `<div class="rows">${list.map((r) => `<div class="rowr ${r.off ? 'off' : ''}">${swHTML(r.off ? 'false' : 'true', `data-rulesw="${r.start}"`)}<span class="ln">Line ${r.line}${r.endLine > r.line ? '–' + r.endLine : ''}</span><span class="sel" title="${esc(r.sel)}">${esc(r.sel)}</span><button class="btn sm" data-peek="${r.start}">${peek.has(r.start) ? 'Hide code' : 'Code'}</button></div>${peek.has(r.start) ? `<pre class="code">${esc(text.slice(r.start, r.end))}</pre>` : ''}`).join('')}</div>` : '')
        + '</div>';
    };
    const own = all.filter((s) => !s.wide), wide = all.filter((s) => s.wide);
    return `<div class="search"><input id="q" placeholder="Search rules: a class name, a colour, a property…" value="${esc(q)}" spellcheck="false"><span class="hint">${rules.length} rules in ${all.length} groups</span></div>`
      + `<div class="note">Switch a group or a single rule <b>off</b> to see your pages without it, then <b>Save</b> to keep it that way. Nothing is deleted: the rule is only wrapped so the browser skips it. Groups come from the class names; to name your own, put <code>/* @section My things */</code> above the rules in the file.</div>`
      + (own.length ? `<div class="grp">Pages and plugins</div>${own.map(secHTML).join('')}` : '')
      + (wide.length ? `<div class="grp">Unraid-wide</div>${wide.map(secHTML).join('')}` : '');
  }

  /* Whole file tab */
  function fileHTML(){
    const ch = changes();
    const head = `<div class="row"><span class="seg"><button data-which="main" aria-pressed="${fileWhich === 'main'}">style.css (every page)</button><button data-which="black" aria-pressed="${fileWhich === 'black'}">Black theme only</button></span><span class="grow"></span>`
      + `<button class="btn" data-act="copyall">Copy all</button><a class="btn" href="${API}?action=export${fileWhich === 'black' ? '&which=black' : ''}">Download</a>`
      + `${fileWhich === 'main' ? `<label class="btn" style="cursor:pointer">Import a file…<input type="file" id="imp" accept=".css,text/css,text/plain" hidden></label><button class="btn" data-act="show-changes">${showChanges ? 'Hide changes' : `Show changes (${ch ? ch.length : '?'})`}</button>` : ''}</div>`;
    if (fileWhich === 'black') {
      return head + `<div class="note">Extra CSS that is only loaded when Unraid uses the <b>black</b> theme (Settings › Display Settings). It is saved straight away, without a draft.</div>`
        + `<textarea class="file" id="blackfile" spellcheck="false" aria-label="Black theme CSS">${esc(black)}</textarea>`
        + `<div class="row"><span class="grow"></span><button class="btn pri" data-act="save-black" ${blackDirty ? '' : 'disabled'}>Save black-theme CSS</button></div>`;
    }
    return head
      + (showChanges ? (ch && ch.length ? ch.map((c) => {
        const lab = `<div class="lab">${c.line ? 'Line ' + c.line : 'New rule'}${c.off ? ' · switched off' : ''}</div>`;
        if (c.was === c.now) return `<div class="chg">${lab}<pre class="offc">${esc(c.now)}</pre></div>`;
        return `<div class="chg">${lab}${c.was != null ? `<pre class="was">${esc(c.was)}</pre>` : ''}<pre class="now">${esc(c.now)}</pre></div>`;
      }).join('') : '<div class="note">No changes from your saved CSS.</div>') : '')
      + `<textarea class="file" id="file" spellcheck="false" aria-label="Your whole style.css">${esc(text)}</textarea>`
      + '<div class="hint">Typing here changes the draft; press Save in the bar above to keep it. The side panel shows the same draft.</div>';
  }

  /* Backups tab */
  function backupsHTML(){
    const list = doc.backups || [];
    return `<div class="row"><span class="hint">A copy is kept before every save, in <code>${esc(doc.paths.backups)}</code>. All of them are kept.</span><span class="grow"></span><a class="btn" href="${API}?action=export">Download current CSS</a></div>`
      + (list.length ? `<table class="bk"><tr><th>Kept</th><th>Rules</th><th>Why</th><th></th></tr>${list.map((b) => `<tr><td>${esc(when(b.at))}</td><td>${b.rules}</td><td>${b.which === 'black' ? '<span class="tagblk">Black theme</span> ' : ''}${esc((b.note || '').replace(/^Black theme: /, ''))}</td><td style="text-align:right;white-space:nowrap"><a class="btn sm" href="${API}?action=backup&file=${encodeURIComponent(b.file)}" target="_blank" rel="noopener">View</a> <button class="btn sm" data-restore="${esc(b.file)}" data-restore-which="${b.which === 'black' ? 'black' : 'main'}">Restore</button></td></tr>`).join('')}</table>`
        : '<div class="note">No backups yet. The first one is made the next time you save.</div>')
      + '<div class="hint">Restore loads a backup as your draft, so you can look at it on your pages first. Nothing changes until you press Save.</div>';
  }

  /* Settings tab */
  function settingsHTML(){
    const c = doc.cfg, cc = doc.customcss, inside = parse(orig).filter((r) => INSIDE_RE.test(orig.slice(r.start, r.end))).length;
    const on = c.ENABLED !== 'no';
    let hand = '';
    if (cc && cc.installed) {
      hand = ask === 'handback'
        ? `<div class="banner warn"><span class="ic">!</span><div class="t"><b>Hand your CSS back to Custom WebUI CSS?</b><div>Its style.css is replaced by your current saved CSS (a copy of its file is kept in Backups first), it is switched on, and Style Deck is switched off.${inside ? ` <b>${inside} rule${inside > 1 ? 's' : ''}</b> that reach${inside > 1 ? '' : 'es'} inside sealed boxes can’t go with it; ${inside > 1 ? 'they stay' : 'it stays'} in Style Deck’s file.` : ''}</div><div class="row"><button class="btn dk" data-act="handback">Hand back${inside ? ` the other ${rules.length - inside}` : ''}</button><button class="btn" data-act="cancel">Cancel</button></div></div></div>`
        : `<button class="btn" data-act="ask-handback">Hand back to Custom WebUI CSS…</button>`;
    }
    return `<div class="cards">
      <div class="card"><h3>Style Deck</h3>
        <div class="opt"><button class="sw" role="switch" aria-checked="${on}" data-cfg="ENABLED"><span class="t"></span>${on ? 'On: your CSS is added to every page' : 'Off: your CSS is not loaded'}</button></div>
        <div class="kv"><span>File</span><code>${esc(doc.paths.css)}</code><span>Rules</span><span>${origRules.length}, last saved ${doc.mtime ? esc(when(doc.mtime)) : 'never'}</span>${black.trim() ? '<span>Black theme</span><span>extra CSS loaded with the black theme</span>' : ''}</div>
        <div class="row"><a class="btn" href="${API}?action=export">Download (export)</a>${cc && cc.hasFile ? '<button class="btn" data-act="ask-reimport">Import again from Custom WebUI CSS…</button>' : ''}</div>
        ${ask === 'reimport' ? `<div class="banner warn"><span class="ic">!</span><div class="t"><b>Replace your Style Deck CSS with Custom WebUI CSS’s file?</b><div>Your current CSS is kept in Backups first, and your draft is dropped.</div><div class="row"><button class="btn dk" data-act="reimport">Replace it</button><button class="btn" data-act="cancel">Cancel</button></div></div></div>` : ''}
        <p class="hint">Your files stay on the flash drive, also when Style Deck is removed, and they are part of Unraid’s flash backup.</p></div>
      <div class="card"><h3>Side panel</h3>
        <div class="opt"><button class="sw" role="switch" aria-checked="${c.ICON !== 'no'}" data-cfg="ICON"><span class="t"></span>Show the paint-brush icon in the header</button></div>
        <div class="opt">Panel opens at <span class="seg">${[['', 'Right'], ['left', 'Left'], ['bottom', 'Bottom']].map(([v, l]) => `<button data-side="${v}" aria-pressed="${(c.SIDE || '') === v}">${l}</button>`).join('')}</span></div>
        <p class="hint">Header changes apply when the next page loads. With the icon hidden, open the panel from here.</p>
        <div class="row"><button class="btn" data-act="openpanel">Open the side panel here</button></div></div>
      <div class="card"><h3>Custom WebUI CSS</h3>
        ${cc && cc.installed
          ? `<p>Installed, and <b class="${cc.enabled ? 'no' : 'ok'}">${cc.enabled ? 'switched on: it also adds CSS to your pages' : 'switched off'}</b>.</p>
             <div class="row">${cc.enabled ? '<button class="btn" data-act="ask-cc-off">Switch it off…</button>' : '<button class="btn" data-act="cc-on">Switch it back on</button>'}</div>
             ${hand}<p class="hint">Hand back copies your CSS into its file and switches it on, so your look stays if you ever remove Style Deck.</p>`
          : '<p>Not installed. Style Deck doesn’t need it.</p>'}</div>
      <div class="card"><h3>Tidy up</h3>
        <p>Finds the same selector written twice, lines that are overridden, broken or stray, and empty rules, and fixes them <b>without changing how your pages look</b>.</p>
        <div class="row"><button class="btn" data-act="tidy-check">Check my CSS</button></div>
        ${tidyRes ? (tidyRes.fixes.length
          ? `<p><b>${fixCount(tidyRes.fixes.length)} to tidy up:</b></p>${fixListHTML(tidyRes.fixes, tidyRes.notes)}<div class="row" style="margin-top:8px"><button class="btn pri" data-act="tidy-apply">Tidy up (as a draft)</button><button class="btn" data-act="tidy-cancel">Cancel</button><span class="hint">Nothing changes until you press Save, and a backup is kept.</span></div>`
          : '<p class="ok"><b>Nothing to tidy up.</b> No duplicate rules or broken bits found.</p>' + (tidyRes.notes.length ? fixListHTML([], tidyRes.notes) : '')) : ''}</div>
      <div class="card"><h3>Safe mode</h3>
        <p>If a rule ever makes a page hard to use, open the page with <code>?safe</code> at the end of its address (for example <code>/Docker?safe</code>). The page is then shown <b>without your CSS</b>, so you can fix or switch off the rule.</p>
        <div class="row"><a class="btn" href="${location.pathname}?safe">Try it on this page</a></div></div>
    </div>`;
  }

  /* ---------- events ---------- */
  root.addEventListener('click', async (e) => {
    const t = e.target;
    if (t.matches && t.matches('[data-tidyon]')) { tidyOn = t.checked; return; }
    const st = t.closest('[data-setup]');
    if (st) {
      const k = st.dataset.setup;
      if (k === 'next') { setup = 2; render(); return; }
      if (k === 'back') { setup = 1; render(); return; }
      st.disabled = true;
      const { j } = await post({ action: k === 'import' ? 'import' : 'start-empty' });
      if (!j.ok) { toast('Something went wrong: ' + (j.error || 'unknown problem')); st.disabled = false; return; }
      takeDoc(j, false); tab = 'sections';
      // Tidy up while importing: saved as a second step, so the backup made by that save is the untidied import
      const td = k === 'import' && tidyOn ? tidy(orig) : null;
      if (td && td.fixes.length) {
        const imported = origRules.length;
        const r2 = await post({ action: 'save', text: td.text, base: serverHash, note: `Tidied up on import: ${fixCount(td.fixes.length)} (looks the same)`, force: '0' });
        if (r2.j.ok) { await reload(); toast(`Imported ${imported} rules and tidied up ${fixCount(td.fixes.length)}. The untidied copy is in Backups.`); return; }
        render(); toast('Imported. Tidying up didn’t save (' + (r2.j.error || 'unknown problem') + '); you can run it from the Settings tab.'); return;
      }
      render();
      toast(k === 'import' ? `Imported ${origRules.length} rules. A first backup was kept.` : 'Your CSS file is ready.');
      return;
    }
    const tb = t.closest('[data-tab]'); if (tb) { tab = tb.dataset.tab; ask = null; render(); return; }
    const act = t.closest('[data-act]');
    if (act) {
      const k = act.dataset.act;
      if (k === 'tidy-show') { tidyShow = !tidyShow; render(); return; }
      if (k === 'tidy-check') { tidyRes = tidy(text); render(); return; }
      if (k === 'tidy-cancel') { tidyRes = null; render(); return; }
      if (k === 'tidy-apply') {
        if (!tidyRes) return;
        const n = tidyRes.fixes.length; text = tidyRes.text; rules = parse(text); tidyRes = null; saveDraft(true); render();
        toast(`Tidied up ${fixCount(n)} as a draft. Look at your pages, then Save (a backup is kept) or Discard.`); return;
      }
      if (k === 'save') { save(false); return; }
      if (k === 'keep-mine') { save(true); return; }
      if (k === 'keep-theirs') { orig = conflict.css || ''; text = orig; serverHash = conflict.hash; origRules = parse(orig); rules = parse(text); ls.set(K_DRAFT, null); conflict = null; render(); toast('Now showing the saved CSS. Your draft was dropped.'); return; }
      if (k === 'discard') { text = orig; rules = parse(text); saveDraft(true); render(); toast('Draft discarded.'); return; }
      if (k === 'show-changes') { tab = 'file'; fileWhich = 'main'; showChanges = !showChanges || act.closest('.draftbar') != null; render(); return; }
      if (k === 'copyall') { copy(fileWhich === 'black' ? black : text); return; }
      if (k === 'cancel') { ask = null; render(); return; }
      if (k === 'ask-cc-off' || k === 'ask-handback' || k === 'ask-reimport') { ask = k.slice(4); render(); return; }
      if (k === 'keep-both') { const { j } = await post({ action: 'cfg', key: 'BOTH_OK', val: 'yes' }); if (j.ok) { doc.cfg = j.cfg; render(); toast('Both stay on. You can change this on the Settings tab.'); } return; }
      if (k === 'cc-off' || k === 'cc-on') {
        const { j } = await post({ action: 'customcss', on: k === 'cc-on' ? '1' : '0' });
        if (!j.ok) { toast('Could not change it: ' + (j.error || 'unknown problem')); return; }
        doc.customcss = j.customcss; ask = null; if (k === 'cc-off') ss.set('sd-cc-off-note', '1');
        if (k === 'cc-on') { const r = await fetch(API + '?action=load&_=' + Date.now(), { cache: 'no-store' }); doc.cfg = (await r.json()).cfg; }
        render(); toast(k === 'cc-off' ? 'Custom WebUI CSS is switched off.' : 'Custom WebUI CSS is switched back on.'); return;
      }
      if (k === 'handback') {
        const { j } = await post({ action: 'handback' });
        if (!j.ok) { toast('Could not hand back: ' + (j.error || 'unknown problem')); return; }
        takeDoc(j, true); ask = null; render(); toast(`Handed back. Custom WebUI CSS is on and Style Deck is off.${j.skipped ? ` ${j.skipped} sealed-box rule(s) stayed in Style Deck.` : ''}`); return;
      }
      if (k === 'reimport') {
        const { j } = await post({ action: 'import', force: '1' });
        if (!j.ok) { toast('Could not import: ' + (j.error || 'unknown problem')); return; }
        takeDoc(j, false); ask = null; tab = 'sections'; render(); toast('Imported again. Your previous CSS is in Backups.'); return;
      }
      if (k === 'save-black') {
        const { status, j } = await post({ action: 'save', which: 'black', text: black, base: doc.blackHash || '', force: '1' });
        if (!j.ok) { toast('Could not save: ' + (j.error || 'HTTP ' + status)); return; }
        doc.blackHash = j.hash; blackDirty = false; render(); toast('Black-theme CSS saved.'); return;
      }
      if (k === 'openpanel') { if (window.SDCORE) window.SDCORE.open(); return; }
    }
    const cf = t.closest('[data-cfg]');
    if (cf) {
      const key = cf.dataset.cfg, cur = doc.cfg[key] !== 'no';
      const { j } = await post({ action: 'cfg', key, val: cur ? 'no' : 'yes' });
      if (!j.ok) { toast('Could not change the setting.'); return; }
      doc.cfg = j.cfg; render(); toast('Saved. It applies when the next page loads.'); return;
    }
    const sd = t.closest('[data-side]');
    if (sd) { const { j } = await post({ action: 'cfg', key: 'SIDE', val: sd.dataset.side }); if (j.ok) { doc.cfg = j.cfg; render(); } return; }
    const wh = t.closest('[data-which]'); if (wh) { fileWhich = wh.dataset.which; render(); return; }
    const rs = t.closest('[data-restore]');
    if (rs) {
      const r = await fetch(API + '?action=backup&file=' + encodeURIComponent(rs.dataset.restore), { cache: 'no-store' });
      if (!r.ok) { toast('Could not read that backup.'); return; }
      if (rs.dataset.restoreWhich === 'black') { // the black-theme file has no draft: put it in its editor, unsaved
        black = await r.text(); blackDirty = true; tab = 'file'; fileWhich = 'black'; render();
        toast('The backup is in the black-theme editor. Press Save black-theme CSS to keep it.'); return;
      }
      text = await r.text(); rules = parse(text); saveDraft(true); tab = 'sections'; render();
      toast('The backup is now your draft. Look at your pages, then Save to keep it or Discard.'); return;
    }
    const ssw = t.closest('[data-secsw]');
    if (ssw) { e.stopPropagation(); const s = sections(rules, text).find((x) => x.name === ssw.dataset.secsw); if (!s) return; const anyOn = s.rules.some((r) => !r.off); setManyOn(s.rules, !anyOn); saveDraft(); render(); toast(`${s.name}: ${anyOn ? 'switched off' : 'switched on'}. Save to keep it.`); return; }
    const rsw = t.closest('[data-rulesw]'); if (rsw) { const r = rules.find((x) => x.start === +rsw.dataset.rulesw); if (r) { setRuleOn(r, r.off); saveDraft(); render(); } return; }
    const sh = t.closest('[data-sec]'); if (sh) { const n = sh.dataset.sec; openSec.has(n) ? openSec.delete(n) : openSec.add(n); render(); return; }
    const pk = t.closest('[data-peek]'); if (pk) { const k = +pk.dataset.peek; peek.has(k) ? peek.delete(k) : peek.add(k); render(); }
  });
  root.addEventListener('input', (e) => {
    if (e.target.id === 'q') { q = e.target.value; const pos = e.target.selectionStart; render(); const i = $('#q'); i.focus(); i.setSelectionRange(pos, pos); return; }
    if (e.target.id === 'file') { const was = text === orig; text = e.target.value; rules = parse(text); saveDraft(); if (was !== (text === orig)) { const pos = e.target.selectionStart, st = e.target.scrollTop; render(); const f = $('#file'); f.focus(); f.setSelectionRange(pos, pos); f.scrollTop = st; } return; }
    if (e.target.id === 'blackfile') { black = e.target.value; if (!blackDirty) { blackDirty = true; const b = $('[data-act="save-black"]'); if (b) b.disabled = false; } }
  });
  root.addEventListener('change', (e) => {
    if (e.target.id !== 'imp' || !e.target.files[0]) return;
    const f = e.target.files[0];
    f.text().then((t) => { text = t; rules = parse(text); saveDraft(true); tab = 'file'; showChanges = true; render(); toast(`${f.name} is now your draft. Look at it, then Save to keep it or Discard.`); });
  });
  ['keydown', 'keyup', 'keypress'].forEach((ev) => hostEl.addEventListener(ev, (e) => e.stopPropagation()));
  function copy(t){
    const ok = () => toast('Copied.');
    const fb = () => { const x = document.createElement('textarea'); x.value = t; x.style.cssText = 'position:fixed;opacity:0'; document.body.appendChild(x); x.select(); let d = false; try { d = document.execCommand('copy'); } catch (e) {} x.remove(); d ? ok() : toast('Copying was blocked by the browser.'); };
    if (navigator.clipboard && window.isSecureContext) navigator.clipboard.writeText(t).then(ok, fb); else fb();
  }

  reload().catch((e) => { $('#app').innerHTML = `<div class="banner bad"><span class="ic">!</span><div class="t"><b>Could not load your Style Deck CSS</b><div><code>${esc(e.message)}</code></div></div></div>`; });
})();
