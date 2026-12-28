/* Style Deck side panel: edit your CSS in place, on the real page.
 * Loaded by sd-core.js the first time you open it. Your CSS comes from api.php; while the panel is open, Style Deck's
 * own <link> is switched off and a live <style> copy (your draft) takes its place at the same spot in <head>, so the
 * cascade is unchanged. Edits stay a draft in this browser until you press Save. */
(() => {
  if (window.SDT) return;
  const API = '/plugins/style.deck/api.php';
  const SETTINGS_URL = '/Settings/StyleDeckSettings';
  const K_OPEN = 'sd-open', K_DRAFT = 'sd-draft', K_SIDE = 'sd-side';
  const BOOT = window.SD_BOOT || {};
  let serverMtime = 0, serverHash = '', serverExists = true, ccState = null, sdCfg = {}, saving = false, conflict = null, bothAsk = false;
  const ss = { get: (k) => { try { return sessionStorage.getItem(k); } catch (e) { return null; } }, set: (k, v) => { try { v == null ? sessionStorage.removeItem(k) : sessionStorage.setItem(k, v); } catch (e) {} } };
  const ls = { get: (k) => { try { return localStorage.getItem(k); } catch (e) { return null; } }, set: (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch (e) {} } };
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
  const COLOR_RE = /(?<![&\w])#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})\b|rgba?\([^)]*\)/g;
  const PSEUDO = /::?(?:hover|active|focus-visible|focus-within|focus|visited|before|after|placeholder|selection|first-line|first-letter|marker)\b/g;
  const INHERIT = /(^|[;\s{])(color|font(-[a-z]+)?|line-height|letter-spacing|text-[a-z-]+|white-space|word-spacing|visibility|cursor)\s*:/;

  let host, root, link, live, orig = '', text = '', origRules = [], rules = [];
  let open = false, mode = 'after', picking = false, selEl = null, hoverEl = null, hoverForce = false, view = 'main';
  let cards = [], lastXY = { x: 0, y: 0 }, matchEls = [], countdown = null;

  /* ---------- tiny CSS parser: top-level rules and rules inside @media, with their position in the file ---------- */
  function parse(t){
    const out = [];
    const skipStr = (k) => { const q = t[k]; k++; while (k < t.length && t[k] !== q) { if (t[k] === '\\') k++; k++; } return k + 1; };
    const skipCom = (k) => { const e = t.indexOf('*/', k + 2); return e < 0 ? t.length : e + 2; };
    const close = (j, to) => {
      let d = 0;
      for (let k = j; k < to; k++) {
        const c = t[k];
        if (c === '/' && t[k + 1] === '*') { k = skipCom(k) - 1; continue; }
        if (c === '"' || c === "'") { k = skipStr(k) - 1; continue; }
        if (c === '{') d++; else if (c === '}' && --d === 0) return k;
      }
      return to - 1;
    };
    const scan = (from, to, media) => {
      let i = from;
      while (i < to) {
        const c = t[i];
        if (/\s/.test(c)) { i++; continue; }
        if (c === '/' && t[i + 1] === '*') { i = skipCom(i); continue; }
        const start = i; let j = i;
        while (j < to && t[j] !== '{' && t[j] !== ';' && t[j] !== '}') {
          if (t[j] === '/' && t[j + 1] === '*') { j = skipCom(j); continue; }
          if (t[j] === '"' || t[j] === "'") { j = skipStr(j); continue; }
          j++;
        }
        if (j >= to) break;
        if (t[j] !== '{') { i = j + 1; continue; }
        const e = close(j, to), pre = t.slice(start, j).trim();
        if (/^@media/i.test(pre)) scan(j + 1, e, pre.slice(6).trim());
        else if (pre[0] !== '@') out.push({ sel: pre, start, end: e + 1, media });
        i = e + 1;
      }
    };
    scan(0, t.length, null);
    out.forEach((r, i) => { r.i = i; r.line = t.slice(0, r.start).split('\n').length; r.endLine = r.line + t.slice(r.start, r.end).split('\n').length - 1; r.hover = /:hover/.test(r.sel); });
    return out;
  }
  function splitSel(s){
    const parts = []; let d = 0, cur = '';
    for (const ch of s) { if (ch === '(' || ch === '[') d++; if (ch === ')' || ch === ']') d--; if (ch === ',' && d === 0) { parts.push(cur); cur = ''; } else cur += ch; }
    parts.push(cur); return parts.map((p) => p.trim()).filter(Boolean);
  }
  const base = (p) => p.replace(PSEUDO, '').trim() || '*';
  function ruleMatches(r, el){ for (const p of splitSel(r.sel)) { try { if (el.matches(base(p))) return true; } catch (e) {} } return false; }
  // Rules marked /* inside <host> */ are meant for a sealed component (an open shadow root, like Backup Check's page).
  const INSIDE_RE = /\/\*\s*inside\s+(.+?)\s*\*\//;
  const insideOf = (r) => { const m = text.slice(r.start, r.end).match(INSIDE_RE); return m ? m[1] : null; };
  function shadowHost(el){ const rn = el && el.getRootNode && el.getRootNode(); return rn && rn !== document && rn.host ? rn.host : null; }
  function hostSel(h){ return h.id ? '#' + CSS.escape(h.id) : h.tagName.toLowerCase() + [...h.classList].slice(0, 2).map((c) => '.' + CSS.escape(c)).join(''); }
  function scopesFor(r){
    const hs = insideOf(r); if (!hs) return [document];
    let hosts = []; try { hosts = [...document.querySelectorAll(hs)]; } catch (e) {}
    return hosts.filter((h) => h.shadowRoot).map((h) => h.shadowRoot);
  }
  function ruleEls(r){
    const set = new Set();
    for (const p of splitSel(r.sel)) { for (const sc of scopesFor(r)) { try { sc.querySelectorAll(base(p)).forEach((e) => { if (e !== host) set.add(e); }); } catch (e) { r.broken = true; } } }
    return [...set];
  }

  /* Missing semicolons: "color: red" followed by another property on the next line breaks BOTH.
     Add the ; where a property line ends without one and the next line starts a property or closes the block. */
  function fixSemis(css){
    const lines = css.split('\n'); let depth = 0;
    for (let i = 0; i < lines.length; i++) {
      const code = lines[i].replace(/\/\*.*?\*\//g, '');
      if (depth > 0 && /^\s*(--[\w-]+|[a-z-]+)\s*:\s*\S/i.test(code) && !/[;{},(]\s*$/.test(code)) {
        let j = i + 1; while (j < lines.length && !lines[j].trim()) j++;
        const nxt = j < lines.length ? lines[j].trim() : '}';
        if (/^(--[\w-]+|[a-z-]+)\s*:/i.test(nxt) || nxt.startsWith('}')) lines[i] = lines[i].replace(/(\s*(\/\*.*?\*\/)?\s*)$/, ';$1');
      }
      depth = Math.max(0, depth + (code.match(/\{/g) || []).length - (code.match(/\}/g) || []).length);
    }
    return lines.join('\n');
  }

  // For the live page only (the draft keeps what you typed): an unfinished line that is just a word
  // ("background-color" with no ":" yet) would swallow the next line, so leave it out.
  function liveCss(t){
    const lines = fixSemis(t).split('\n'); let depth = 0;
    return lines.map((l) => {
      const code = l.replace(/\/\*.*?\*\//g, '');
      const out = depth > 0 && /^\s*-*[a-z][a-z-]*\s*$/i.test(code) ? '' : l;
      depth = Math.max(0, depth + (code.match(/\{/g) || []).length - (code.match(/\}/g) || []).length);
      return out;
    }).join('\n');
  }

  /* ---------- the live stylesheet ---------- */
  function applyLive(){
    if (!live) return;
    const after = mode === 'after', fixed = liveCss(text);
    const withHover = (css) => (css && hoverForce ? css + '\n/* forced hover */\n' + css.replace(/:hover\b/g, '[data-sdt-hover]') : css);
    live.textContent = after ? withHover(fixed) : '';
    // rules marked "inside" also go into their sealed component, after its own stylesheet so they win
    const per = new Map();
    parse(fixed).forEach((r) => { const m = fixed.slice(r.start, r.end).match(INSIDE_RE); if (m) per.set(m[1], (per.get(m[1]) || '') + fixed.slice(r.start, r.end) + '\n'); });
    const used = new Set();
    per.forEach((css, hs) => {
      let hosts = []; try { hosts = [...document.querySelectorAll(hs)]; } catch (e) {}
      hosts.forEach((h) => {
        if (!h.shadowRoot) return;
        let st = h.shadowRoot.querySelector('style[data-sdt]');
        if (!st) { st = document.createElement('style'); st.dataset.sdt = ''; }
        h.shadowRoot.appendChild(st); // keep it last
        st.textContent = after ? withHover(css) : ''; used.add(st);
      });
    });
    shadowStyles.forEach((st) => { if (!used.has(st)) st.remove(); });
    shadowStyles = used;
  }
  let shadowStyles = new Set(), frame = 0;
  // Pages that redraw themselves (Backup Check every 60 s and on clicks) replace the picked part and can drop our style.
  function heal(checkStyles){
    if (selEl && !selEl.isConnected) refind();
    else if (selEl && hoverForce && !selEl.hasAttribute('data-sdt-hover')) setHover(true);
    if (checkStyles && mode === 'after' && INSIDE_RE.test(text)) {
      const wanted = [...text.matchAll(new RegExp(INSIDE_RE.source, 'g'))].map((m) => m[1]);
      const missing = wanted.some((hs) => { let hl = []; try { hl = [...document.querySelectorAll(hs)]; } catch (e) {} return hl.some((h) => h.shadowRoot && !h.shadowRoot.querySelector('style[data-sdt]')); });
      if (missing) applyLive();
    }
  }
  let draftT;
  function saveDraft(){ clearTimeout(draftT); draftT = setTimeout(() => ls.set(K_DRAFT, text === orig ? null : JSON.stringify({ base: orig, text })), 300); }

  /* ---------- open / close ---------- */
  async function doOpen(){
    if (open) return;
    open = true; ss.set(K_OPEN, '1');
    build();
    if (window.SDCORE) window.SDCORE.pauseInside(true); // the panel puts your draft inside sealed boxes instead
    if (window.SDCORE && window.SDCORE.safe) mode = 'before';
    link = document.getElementById('sd-css');
    try {
      const res = await fetch(API + '?action=load&_=' + Date.now(), { cache: 'no-store', credentials: 'same-origin' });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const doc = await res.json();
      orig = doc.css || ''; serverMtime = doc.mtime || 0; serverHash = doc.hash || ''; serverExists = !!doc.exists; ccState = doc.customcss || null; sdCfg = doc.cfg || {};
    } catch (e) { orig = ''; serverExists = false; toast('Could not read your CSS from the server (' + e.message + ').'); }
    const d = (() => { try { return JSON.parse(ls.get(K_DRAFT) || 'null'); } catch (e) { return null; } })();
    text = d && d.base === orig ? d.text : orig;
    if (d && d.base !== orig) { ls.set(K_DRAFT, null); toast('Your CSS was saved somewhere else since your draft, so the draft was dropped.'); }
    origRules = parse(orig); rules = parse(text);
    live = document.createElement('style'); live.id = 'sdt-live';
    if (link) { link.dataset.sdtMedia = link.media || ''; link.media = 'not all'; link.after(live); } else document.head.appendChild(live);
    try { applyLive(); } catch (e) { lastErr = e; }
    try { dockChanged(); render(); } catch (e) { showErr(e); }
    loop();
    if (text !== orig) toast('Your unsaved draft is back. Save it, or Discard to go back to your saved CSS.');
  }
  function doClose(){
    if (!open) return;
    open = false; ss.set(K_OPEN, null); stopPick(); setHover(false);
    if (link) link.media = link.dataset.sdtMedia || '';
    if (live) live.remove();
    if (window.SDCORE) window.SDCORE.pauseInside(false);
    shadowStyles.forEach((st) => st.remove()); shadowStyles = new Set();
    if (probeEl) { probeEl.remove(); probeEl = null; }
    if (padSaved !== null) { document.documentElement.style.paddingBottom = padSaved; padSaved = null; }
    host.remove(); host = null; selEl = null;
  }

  /* ---------- UI ---------- */
  const STYLE = `
  :host{all:initial}
  *{box-sizing:border-box}
  .wrapall{font:13px/1.45 Inter,"Segoe UI",system-ui,-apple-system,sans-serif;color:#1d1d1d}
  button{font:inherit;cursor:pointer;color:inherit}
  .panel{position:fixed;top:0;bottom:0;right:0;width:min(430px,100vw);background:#fff;border-left:1px solid #b4b4b4;box-shadow:-6px 0 24px rgba(0,0,0,.18);display:flex;flex-direction:column;pointer-events:auto}
  .panel.left{right:auto;left:0;border-left:0;border-right:1px solid #b4b4b4;box-shadow:6px 0 24px rgba(0,0,0,.18)}
  header{display:flex;align-items:center;gap:8px;padding:8px 10px;background:#e5e5e5;border-bottom:1px solid #b4b4b4}
  header b{font-size:15px;font-weight:800}
  .notice{border-bottom:1px solid #e3e3e3}
  .nt{display:flex;gap:8px;align-items:flex-start;padding:7px 10px;font-size:12.5px;line-height:1.4}
  .nt .ic{flex:none;width:18px;height:18px;border-radius:50%;display:grid;place-items:center;font-size:11px;font-weight:800;color:#fff}
  .nt.warn{background:#fef6dc;color:#6b4a00}.nt.warn .ic{background:#c7930a}
  .nt.info{background:#eef3fd;color:#1e3a75}.nt.info .ic{background:#4977d1}
  .nt a{color:inherit;font-weight:700}
  .nt .drow{margin-top:6px}
  .cmp{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:6px}
  .cmp .c{border:1px solid #e1e1e1;border-radius:7px;overflow:hidden;min-width:0}
  .cmp .h{font-size:11px;font-weight:700;padding:3px 7px;background:#f4f4f4}
  .cmp pre{margin:0;padding:5px 7px;font:11px/1.45 "JetBrains Mono",ui-monospace,Menlo,Consolas,monospace;white-space:pre-wrap;overflow-wrap:anywhere}
  .cmp .mine pre{background:#ecfdf3;color:#14532d}.cmp .theirs pre{background:#fff4f4;color:#7f1d1d}
  .ib:disabled{opacity:.6;cursor:default}
  .grow{flex:1}
  /* neutral palette: greys, dark grey for main buttons, a soft blue only on hover / focus */
  .ib{height:28px;min-width:28px;padding:0 8px;border:1px solid #b4b4b4;border-radius:7px;background:#fff;font-size:12.5px;font-weight:600;display:inline-flex;align-items:center;justify-content:center;gap:5px;white-space:nowrap}
  .ib:hover{background:#f3f6fd;border-color:#7c9be0}
  .ib.pri{background:#3a3a3a;border-color:#3a3a3a;color:#fff}
  .ib.pri:hover{background:#2f4f8f;border-color:#2f4f8f}
  .ib.on{background:#2563eb;border-color:#2563eb;color:#fff}
  .ib.big{height:32px;padding:0 12px;font-size:13px}
  .seg{display:inline-flex;border:1px solid #b4b4b4;border-radius:7px;overflow:hidden}
  .seg button{border:0;background:#fff;padding:3px 10px;font-size:12px;font-weight:600}
  .seg button+button{border-left:1px solid #b4b4b4}
  .seg button:not([aria-pressed="true"]):hover{background:#eef3fd}
  .seg button[aria-pressed="true"]{background:#3a3a3a;color:#fff}
  .tools{display:flex;flex-wrap:wrap;gap:6px;align-items:center;padding:8px 10px;border-bottom:1px solid #e3e3e3}
  .tools .st{font-size:12px;color:#5f5f5f}
  .draft{display:flex;flex-direction:column;align-items:flex-start;gap:6px;padding:7px 10px;background:#f4f4f4;border-bottom:1px solid #e3e3e3;font-size:12.5px;color:#444}
  .draft .drow{display:flex;gap:6px;flex-wrap:wrap}
  .addrow{display:flex;gap:6px;flex-wrap:wrap;align-items:center}
  .addrow .clr{margin-left:auto}
  .draft[hidden],[hidden]{display:none !important}
  .body{flex:1;overflow:auto;padding:10px;display:flex;flex-direction:column;gap:10px}
  .body>*{flex-shrink:0}
  .quick{border:1px solid #d6d6d6;border-radius:10px;background:#fafafa}
  .qh{display:flex;align-items:center;gap:8px;padding:8px 10px;border-bottom:1px solid #e3e3e3}
  .qh b{font-size:14px;flex:1}
  .qn.sub{padding-left:14px;color:#666;font-size:12px}
  /* columns: stacked at the side, side by side at the bottom */
  .col-a,.col-b{display:flex;flex-direction:column;gap:10px;min-width:0}
  .grip{display:none}
  .panel.bottom{top:auto;left:0;right:0;bottom:0;width:100%;height:var(--bh,42vh);border-left:0;border-top:6px solid #4977d1;box-shadow:0 -6px 24px rgba(53,53,53,.98)}
  .panel.bottom .grip{display:block;position:absolute;left:0;right:0;top:-6px;height:12px;cursor:ns-resize;z-index:3}
  .panel.bottom .grip::after{content:"";position:absolute;left:50%;top:4px;width:52px;height:4px;margin-left:-26px;border-radius:3px;background:#9a9a9a}
  .panel.bottom .bar{display:flex;align-items:center;flex-wrap:wrap;gap:6px 8px;padding:6px 10px;background:#e5e5e5;border-bottom:1px solid #b4b4b4}
  .panel.bottom .bar header{display:contents}
  .panel.bottom .bar header>*{order:3}
  .panel.bottom .bar header>b,.panel.bottom .bar header>.trial{order:0}
  .panel.bottom .bar header>.grow{order:2}
  .panel.bottom .bar .tools{order:1;border:0;padding:0 0 0 10px;background:transparent}
  .panel.bottom .draft{flex-direction:row;align-items:center;flex-wrap:wrap;padding:5px 10px}
  /* bottom: side-panel-wide columns next to each other, each scrolling on its own */
  .panel.bottom .body{flex-direction:row;gap:14px;overflow-x:auto;overflow-y:hidden;align-items:stretch}
  .panel.bottom .body>*{flex:none}
  .panel.bottom .body>.err{width:320px;align-self:flex-start}
  .panel.bottom .qline{flex-wrap:wrap;row-gap:5px}
  /* columns share the width: they stretch between a minimum and maximum, and merge (fewer columns) when narrow */
  .panel.bottom .body>.bcol{flex:1 1 0;min-width:300px;max-width:440px}
  .panel.bottom .body>.bcol.box{min-width:380px;max-width:520px}
  .panel.bottom .body>.bcol.code{min-width:380px;max-width:620px}
  .bcol{overflow-y:auto;display:flex;flex-direction:column;gap:10px;min-height:0;padding-right:4px}
  /* one column (very narrow): stacked like the side panel, scrolling up and down */
  .panel.bottom.one .body{flex-direction:column;overflow-x:hidden;overflow-y:auto}
  .panel.bottom.one .body>*{flex:none}
  .bcol>*{flex-shrink:0}
  .panel.bottom .advlist{columns:380px;column-gap:18px;padding-bottom:6px}
  .panel.bottom .advlist .vrow,.panel.bottom .advlist .vgh{break-inside:avoid}
  /* Advanced: sticky at the bottom of the panel */
  .adv{flex:none;display:flex;flex-direction:column;border-top:1px solid #b4b4b4;background:#f7f7f7;max-height:55%}
  .panel.bottom .adv{max-height:70%}
  .advbar{border:0;background:#ececec;text-align:left;padding:8px 10px;font-weight:700;font-size:12.5px;color:#333;display:flex;gap:6px;align-items:center;flex:none}
  .advbar:hover{background:#e3e8f5}
  .advn{font-weight:500;color:#777}
  .advbody{overflow:auto;min-height:0;flex:1}
  .advtop{display:flex;gap:8px;align-items:center;padding:8px 10px 4px;position:sticky;top:0;background:#f7f7f7;z-index:1}
  .advq{flex:1;min-width:0;height:28px;border:1px solid #c8c8c8;border-radius:7px;padding:0 8px;font-size:12.5px}
  .advq:focus{outline:none;border-color:#7c9be0}
  .advov{font-size:12px;color:#555;white-space:nowrap;display:flex;gap:4px;align-items:center}
  .vrow.ov{background:#fbf6e9}
  .tag.ovt{border:1px solid #d9c27a;color:#7a5c00;background:#fff8e1}
  .vuse{grid-column:1/-1;display:flex;align-items:center;gap:6px;font-size:11.5px;color:#666;padding:0 0 4px}
  .vuse code{font:11px "JetBrains Mono",ui-monospace,monospace;color:#333}
  .vin.sm{width:120px;height:22px}
  .qsub.one{grid-template-columns:1fr}
  .bside{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
  .bl{width:48px;font-size:11.5px;color:#555;text-align:right}
  .qsw.sm{width:26px;height:22px}
  .qn{display:flex;align-items:center;gap:2px;white-space:nowrap}
  .qcar{border:0;background:none;padding:0 3px;font-size:11px;color:#777;line-height:1;cursor:pointer}
  .qcar:hover{color:#2f4f8f}
  .qsub{grid-column:1/-1;display:grid;grid-template-columns:repeat(2,max-content);gap:6px 18px;align-items:center;margin:-2px 0 2px 10px;padding:7px 10px;background:#f1f1f1;border:1px solid #e3e3e3;border-radius:7px}
  .qsub .qf{justify-content:flex-end}
  .qf{display:inline-flex;align-items:center;gap:5px;font-size:11.5px;color:#555}
  .qc{flex-wrap:wrap;row-gap:5px}
  .qnum{display:inline-flex;align-items:center;border:1px solid #c8c8c8;border-radius:6px;background:#fff;height:26px;overflow:hidden;flex:none}
  .qnum:focus-within{border-color:#7c9be0}
  .qnum input{width:38px;border:0;background:transparent;font:12px "JetBrains Mono",ui-monospace,Menlo,Consolas,monospace;padding:0 2px 0 6px;outline:none;height:24px;-moz-appearance:textfield;appearance:textfield}
  .qnum input::-webkit-outer-spin-button,.qnum input::-webkit-inner-spin-button{-webkit-appearance:none;margin:0}
  .qnum i{font-style:normal;font-size:10.5px;color:#888;padding-right:5px}
  .spin{display:flex;flex-direction:column;align-self:stretch;border-left:1px solid #d6d6d6}
  .spin button{flex:1;width:17px;border:0;padding:0;background:#f5f5f5;color:#555;font-size:8px;line-height:1;cursor:pointer}
  .spin button+button{border-top:1px solid #e3e3e3}
  .spin button:hover{background:#e8eefc;color:#2f4f8f}
  .qline{display:flex;align-items:center;gap:8px;flex-wrap:nowrap;min-width:0;width:100%}
  .qslide{flex:1;min-width:50px;accent-color:#555}
  .seg.lines button{height:24px;padding:0 6px;display:inline-flex;align-items:center;font-size:11px}
  .seg.sm button{padding:3px 7px;font-size:11.5px}
  .qtool{grid-column:1/-1;display:flex;flex-wrap:wrap;gap:8px 10px;align-items:center}
  .tg{display:inline-flex;border:1px solid #b4b4b4;border-radius:7px;overflow:hidden;background:#fff}
  .tb{border:0;background:#fff;min-width:28px;height:26px;padding:0 7px;font-size:12.5px;display:inline-flex;align-items:center;justify-content:center;color:#333}
  .tb+.tb{border-left:1px solid #d6d6d6}
  .tb:hover{background:#eef3fd}
  .tb[aria-pressed="true"]{background:#3a3a3a;color:#fff}
  .qsec .qx{font-size:12px;vertical-align:-1px}
  .ib.sm{height:24px;padding:0 7px;font-size:11.5px}
  .ib.sm[aria-pressed="true"]{background:#e6e6e6}
  .vars{background:#fff}
  .vgh{font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.05em;color:#666;padding:8px 10px 3px;border-top:1px solid #eee}
  .vgh span{font-weight:500;color:#999}
  .vrow{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:8px;align-items:center;padding:3px 10px}
  .vrow:hover{background:#f6f8fd}
  .vn{font:11.5px "JetBrains Mono",ui-monospace,Menlo,Consolas,monospace;color:#333;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .vc{display:flex;align-items:center;gap:6px;min-width:0;justify-content:flex-end}
  .vc .qsw{width:26px;height:20px}
  .vv{font:11px "JetBrains Mono",ui-monospace,Menlo,Consolas,monospace;color:#666;max-width:130px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .vin{width:130px;height:24px;border:1px solid #c8c8c8;border-radius:6px;padding:0 6px;font:11.5px "JetBrains Mono",ui-monospace,Menlo,Consolas,monospace}
  .vin:focus{outline:none;border-color:#7c9be0}
  .subh{font-size:11.5px;font-weight:600;color:#666;margin-top:4px}
  .stack{display:flex;flex-direction:column;gap:8px;padding:0 8px 8px}
  .vpg{font-size:10.5px;color:#777;margin:2px 0 -4px}
  #vpal{display:flex;flex-direction:column;gap:6px;max-height:140px;overflow:auto}
  .qgrid{display:grid;grid-template-columns:auto minmax(0,1fr) 22px;gap:7px 10px;align-items:center;padding:10px}
  .qn{font-size:12.5px;color:#444}
  .qc{display:flex;align-items:center;gap:8px;min-width:0}
  .qc code{font:11.5px "JetBrains Mono",ui-monospace,Menlo,Consolas,monospace;color:#5f5f5f;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .qc input[type=range]{flex:1;min-width:70px;accent-color:#555}
  .qsw{flex:none;width:34px;height:24px;padding:0;border-radius:6px;border:1px solid #9a9a9a;background:linear-gradient(var(--c),var(--c)),repeating-conic-gradient(#c8c8c8 0 25%,#fff 0 50%) 0 0/8px 8px}
  .qsw:hover{box-shadow:0 0 0 2px #9db5ea}
  .qx{border:0;background:none;color:#555;font-size:15px;padding:0;width:22px}
  .qx:hover{color:#2f4f8f}
  .hint{color:#5f5f5f;font-size:12.5px}
  .note{background:#f4f4f4;border:1px solid #e3e3e3;border-radius:8px;padding:8px 10px;font-size:12.5px;color:#444}
  .err{background:#fff4f4;border:1px solid #f1c4c4;color:#7f1d1d;border-radius:8px;padding:7px 10px;font-size:12.5px}
  .err code{display:block;margin-top:4px;font:11px "JetBrains Mono",ui-monospace,monospace;overflow-wrap:anywhere;color:#991b1b}
  .qsec{grid-column:1/-1;font-size:10.5px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:#888;margin-top:4px;padding-top:6px;border-top:1px solid #eee}
  .qsec:first-child{border-top:0;margin-top:0;padding-top:0}
  .warn{background:#fef6dc;border:1px solid #ecd38a;color:#7a5200;border-radius:8px;padding:7px 10px;font-size:12.5px}
  h4{margin:4px 0 0;font-size:12px;text-transform:uppercase;letter-spacing:.06em;color:#5f5f5f;display:flex;gap:8px;align-items:center}
  .crumbs{display:flex;flex-wrap:wrap;gap:3px;align-items:center;font:11.5px/1.3 "JetBrains Mono",ui-monospace,Menlo,Consolas,monospace}
  .crumbs button{border:1px solid #e3e3e3;background:#f4f4f4;border-radius:5px;padding:2px 6px;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .crumbs button:hover{border-color:#7c9be0}
  .crumbs button.cur{background:#e6e6e6;border-color:#b4b4b4;color:#1d1d1d;font-weight:600}
  .crumbs i{font-style:normal;color:#999}
  details{border:1px solid #e3e3e3;border-radius:8px}
  details>summary{cursor:pointer;padding:6px 10px;font-size:12.5px;font-weight:600;color:#444}
  .look{display:grid;grid-template-columns:auto minmax(0,1fr);gap:2px 10px;padding:4px 10px 8px;font-size:12px}
  .look span:nth-child(odd){color:#5f5f5f}
  .look code{font:11.5px "JetBrains Mono",ui-monospace,Menlo,Consolas,monospace;cursor:copy;overflow-wrap:anywhere}
  .sq{display:inline-block;width:11px;height:11px;border-radius:3px;border:1px solid rgba(0,0,0,.3);vertical-align:-1px;margin-right:5px;background:linear-gradient(var(--c),var(--c)),repeating-conic-gradient(#c8c8c8 0 25%,#fff 0 50%) 0 0/6px 6px}
  .card{border:1px solid #444;border-radius:8px;background:#262626;overflow:hidden}
  .card:hover,.card.sel{border-color:#7c9be0;box-shadow:0 0 0 3px rgba(37,99,235,.14)}
  .ch{display:flex;flex-wrap:wrap;gap:5px;align-items:center;padding:4px 6px 4px 9px;background:#333;color:#bdbdbd;font-size:11.5px;min-height:28px}
  .ch b{color:#e2e2e2;font-weight:600}
  .tag{font-size:10.5px;padding:0 6px;border-radius:999px;border:1px solid #555;color:#cfcfcf;white-space:nowrap}
  .tag.ed{background:#5a5a5a;border-color:#777;color:#fff}
  .tag.hv{border-color:#777;color:#ddd}
  .tag.bad{border-color:#8f3434;color:#ff9c9c}
  .tag.wn{border-color:#8a7322;color:#f3d36b}
  .cb{height:22px;padding:0 7px;border-radius:6px;border:1px solid #555;background:transparent;color:#e8e8e8;font-size:11.5px;display:inline-flex;align-items:center;gap:4px}
  .cb:hover{background:#444}
  .cb .rb{width:10px;height:10px;border-radius:3px;background:conic-gradient(#f43f5e,#f59e0b,#22c55e,#3b82f6,#a855f7,#f43f5e)}
  .card:not(.sel):not(:hover) .cb.add{visibility:hidden}
  .ed{display:grid;grid-template-columns:28px minmax(0,1fr)}
  .gut{position:relative;border-right:1px solid #3a3a3a}
  .gsw{position:absolute;left:7px;width:14px;height:14px;padding:0;border-radius:4px;border:1px solid rgba(255,255,255,.7);box-shadow:0 0 0 1px rgba(0,0,0,.5);background:linear-gradient(var(--c),var(--c)),repeating-conic-gradient(#c8c8c8 0 25%,#fff 0 50%) 0 0/6px 6px}
  .gsw:hover{transform:scale(1.2)}
  .edin{position:relative;min-width:0}
  .edin .mirror{position:absolute;left:0;top:0;width:100%;visibility:hidden;pointer-events:none}
  .ac{position:fixed;z-index:6;min-width:220px;max-width:340px;max-height:240px;overflow:auto;background:#fff;border:1px solid #b4b4b4;border-radius:8px;box-shadow:0 10px 28px rgba(0,0,0,.28);padding:3px;pointer-events:auto;font:12px "JetBrains Mono",ui-monospace,Menlo,Consolas,monospace}
  .aci{display:flex;gap:8px;align-items:center;padding:4px 8px;border-radius:5px;cursor:pointer;color:#1d1d1d;white-space:nowrap}
  .aci small{margin-left:auto;color:#888;font:11px Inter,system-ui,sans-serif}
  .aci.on{background:#e8eefc;color:#1d1d1d}
  .ac-foot{padding:3px 8px 2px;font:10.5px Inter,system-ui,sans-serif;color:#888;border-top:1px solid #eee;margin-top:2px}
  .edin pre,.edin textarea,.edin .mirror{margin:0;padding:7px 10px 8px;font:12px/1.6 "JetBrains Mono",ui-monospace,Menlo,Consolas,monospace;white-space:pre-wrap;overflow-wrap:anywhere;word-break:normal;tab-size:2;border:0;letter-spacing:0}
  .edin pre{color:#e8e8e8;min-height:34px}
  .edin textarea{position:absolute;inset:0;width:100%;height:100%;resize:none;overflow:hidden;background:transparent;color:transparent;caret-color:#fff;outline:none}
  .edin textarea::selection{background:rgba(255,207,138,.35);color:transparent}
  .edin textarea:focus{box-shadow:inset 3px 0 0 #7c9be0}
  .hs{color:#ffcf8a}.hp{color:#9ecbff}.hc{color:#8f8f8f}
  .cv{text-decoration:underline 3px;text-decoration-color:var(--c);text-underline-offset:4px;text-decoration-skip-ink:none}
  .boxes>div{position:fixed;pointer-events:none;border-radius:2px}
  .hbox{outline:2px solid #2563eb;background:rgba(37,99,235,.10);z-index:1}
  .hlab{position:absolute;left:-2px;top:-22px;background:#2563eb;color:#fff;font:600 11px/1 "JetBrains Mono",ui-monospace,monospace;padding:4px 6px;border-radius:4px;white-space:nowrap;max-width:60vw;overflow:hidden;text-overflow:ellipsis}
  /* the part being edited: corner marks outside it (not a border, so it can't be mistaken for the design) */
  .sbox{--m:#c4520a;--L:14px;--T:3px;background:
    linear-gradient(var(--m),var(--m)) left top/var(--L) var(--T) no-repeat,linear-gradient(var(--m),var(--m)) left top/var(--T) var(--L) no-repeat,
    linear-gradient(var(--m),var(--m)) right top/var(--L) var(--T) no-repeat,linear-gradient(var(--m),var(--m)) right top/var(--T) var(--L) no-repeat,
    linear-gradient(var(--m),var(--m)) left bottom/var(--L) var(--T) no-repeat,linear-gradient(var(--m),var(--m)) left bottom/var(--T) var(--L) no-repeat,
    linear-gradient(var(--m),var(--m)) right bottom/var(--L) var(--T) no-repeat,linear-gradient(var(--m),var(--m)) right bottom/var(--T) var(--L) no-repeat}
  .sbox .slab{position:absolute;left:0;top:-19px;background:#c4520a;color:#fff;font:600 10.5px/1 Inter,system-ui,sans-serif;padding:3px 6px;border-radius:4px;white-space:nowrap}
  .sbox:not(.flash) .slab{display:none}
  .sbox.flash{outline:2px dashed rgba(196,82,10,.8);outline-offset:-3px;transition:outline-color .6s}
  .sbox.flash.fade{outline-color:transparent}
  .mbox{position:fixed;pointer-events:none;outline:2px dashed #c026d3;background:rgba(192,38,211,.07)}
  .mbox.pin{outline:3px solid #c026d3;background:rgba(192,38,211,.14)}
  .card.pin{border-color:#c026d3;box-shadow:0 0 0 3px rgba(192,38,211,.25)}
  .ch{cursor:pointer}
  .ch .cb,.ch .tag{cursor:default}
  .ch .cb{cursor:pointer}
  .full{width:100%;height:46vh;font:11.5px/1.5 "JetBrains Mono",ui-monospace,Menlo,Consolas,monospace;border:1px solid #b4b4b4;border-radius:7px;padding:8px;resize:vertical;background:#fafafa;color:#222}
  .chg{border:1px solid #e3e3e3;border-radius:8px;overflow:hidden}
  .chg pre{margin:0;padding:6px 9px;font:11.5px/1.5 "JetBrains Mono",ui-monospace,Menlo,Consolas,monospace;white-space:pre-wrap;overflow-wrap:anywhere}
  .chg .was{background:#fff4f4;color:#7f1d1d}.chg .now{background:#ecfdf3;color:#14532d}
  .chg .lab{font-size:11.5px;font-weight:600;padding:4px 9px;background:#f4f4f4;color:#444}
  .cp{position:fixed;z-index:5;width:262px;background:#fff;border:1px solid #b4b4b4;border-radius:12px;box-shadow:0 14px 40px rgba(0,0,0,.3);padding:11px;display:flex;flex-direction:column;gap:9px;font-size:12px;pointer-events:auto}
  .cp-sv{position:relative;height:130px;border-radius:8px;cursor:crosshair;touch-action:none;background:linear-gradient(to top,#000,transparent),linear-gradient(to right,#fff,hsl(var(--h),100%,50%))}
  .knob{position:absolute;width:16px;height:16px;margin:-8px 0 0 -8px;border-radius:50%;border:2px solid #fff;box-shadow:0 0 0 1px rgba(0,0,0,.5);pointer-events:none}
  .sl{position:relative;height:14px;border-radius:999px;cursor:pointer;touch-action:none}
  .sl .knob{top:50%}
  .hue{background:linear-gradient(to right,#f00,#ff0,#0f0,#0ff,#00f,#f0f,#f00)}
  .alpha{background:linear-gradient(to right,transparent,var(--solid)),repeating-conic-gradient(#c8c8c8 0 25%,#fff 0 50%) 0 0/8px 8px}
  .lab2{display:flex;justify-content:space-between;font-size:11px;color:#5f5f5f;margin-bottom:-5px}
  .row{display:flex;gap:6px;align-items:center}
  .cmp{flex:none;width:42px;height:28px;border-radius:7px;overflow:hidden;display:flex;border:1px solid #b4b4b4;background:repeating-conic-gradient(#c8c8c8 0 25%,#fff 0 50%) 0 0/8px 8px}
  .cmp i{flex:1;background:var(--v)}
  .val{flex:1;min-width:0;height:28px;border:1px solid #b4b4b4;border-radius:7px;padding:0 7px;font:12px "JetBrains Mono",ui-monospace,Menlo,Consolas,monospace}
  .pal{display:flex;flex-wrap:wrap;gap:4px}
  .pal button{width:18px;height:18px;padding:0;border-radius:4px;border:1px solid rgba(0,0,0,.25);background:linear-gradient(var(--c),var(--c)),repeating-conic-gradient(#c8c8c8 0 25%,#fff 0 50%) 0 0/6px 6px}
  .toast{position:fixed;left:50%;bottom:20px;transform:translateX(-50%);background:#1d1d1d;color:#fff;padding:8px 13px;border-radius:9px;font-size:12.5px;z-index:9;max-width:calc(100vw - 32px);pointer-events:none;box-shadow:0 8px 24px rgba(0,0,0,.3)}
  `;
  function build(){
    host = document.createElement('div');
    host.id = 'sdt-host';
    host.style.cssText = 'position:fixed;inset:0;z-index:2147483000;pointer-events:none';
    root = host.attachShadow({ mode: 'open' });
    root.innerHTML = `<style>${STYLE}</style><div class="wrapall">
      <div class="boxes"><div class="mboxes"></div><div class="sbox" hidden><span class="slab">✎ editing</span></div><div class="hbox" hidden><span class="hlab"></span></div></div>
      <aside class="panel ${ss.get(K_SIDE) || BOOT.side || ''}" aria-label="Style Deck">
        <div class="grip" title="Drag to make the panel taller or shorter"></div>
        <div class="bar">
        <header><b>Style Deck</b><span class="grow"></span>
          <span class="seg" title="Before = without your style.css"><button data-mode="before">Before</button><button data-mode="after">After</button></span>
          <button class="ib" data-side title="Move the panel: right, left or bottom of the screen">⇆</button><button class="ib" data-close title="Close (your draft is kept)">✕</button></header>
        <div class="tools"><button class="ib pri" data-pick>◎ Pick a part</button><button class="ib" data-pick3 title="Gives you 3 seconds to open a pop-up or menu first">Pick in 3 s</button><button class="ib" data-marker title="Show or hide the corner marks around the part you are editing">Marker: on</button><span class="st" id="st"></span></div>
        </div>
        <div class="notice" id="notice" hidden></div>
        <div class="draft" id="draft" hidden></div>
        <div class="body" id="body"></div>
        <div class="adv" id="adv">
          <button class="advbar" data-adv aria-expanded="false"><span class="advcar">▸</span> Advanced: variables on this page <span class="advn" id="advn"></span></button>
          <div class="advbody" id="advbody" hidden>
            <div class="advtop"><input class="advq" id="advq" placeholder="Filter by name or value, e.g. accent, --bc-, px" spellcheck="false" aria-label="Filter variables"><label class="advov"><input type="checkbox" id="advOnly"> Only overridden</label></div>
            <div class="hint" style="padding:2px 10px 6px">Overriding a variable changes every place on the page that uses it. To change just one part, pick it and use <b>Only this part</b> under “Variables this part uses”.</div>
            <div class="advlist" id="advlist"></div>
          </div>
        </div>
      </aside>
      <div class="cp" id="cp" hidden>
        <div class="cp-sv" id="sv"><span class="knob" id="svk"></span></div>
        <div class="lab2"><span>Colour</span></div>
        <div class="sl hue" id="hue"><span class="knob" id="huek"></span></div>
        <div class="lab2"><span>Transparency</span><span id="atx"></span></div>
        <div class="sl alpha" id="alpha"><span class="knob" id="alk"></span></div>
        <div class="row"><span class="cmp"><i id="old"></i><i id="new"></i></span><input class="val" id="val" spellcheck="false" aria-label="Colour value"><span class="seg" id="fmt"><button data-f="hex">HEX</button><button data-f="rgb">RGB</button></span></div>
        <div class="row"><button class="ib" id="copy">Copy</button><span class="grow"></span><button class="ib" id="cancel">Cancel</button><button class="ib pri" id="done">Done</button></div>
        <div class="lab2"><span>Colours already in your style.css</span></div>
        <div class="pal" id="pal"></div>
        <div class="lab2" id="vpalh"><span>Colour variables: use the variable instead of a fixed colour</span></div>
        <div id="vpal"></div>
      </div>
      <div class="ac" id="ac" hidden></div>
      <div class="toast" id="toast" hidden></div></div>`;
    document.body.appendChild(host);
    // keep the page's own key/input handlers out of our panel
    ['keydown', 'keyup', 'keypress', 'input', 'change'].forEach((t) => host.addEventListener(t, (e) => e.stopPropagation()));
    const guard = (fn) => (e) => { try { fn(e); } catch (err) { showErr(err); } };
    root.addEventListener('pointerdown', (e) => {
      const sp = e.target.closest && e.target.closest('[data-spin]'); if (!sp) return;
      e.preventDefault(); stopSpin();
      spinTimer = setTimeout(function rep(){ try { spinStep(sp); } catch (err) { stopSpin(); return; } spinTimer = setTimeout(rep, 70); }, 450);
    });
    ['pointerup', 'pointercancel', 'pointerleave'].forEach((ev) => root.addEventListener(ev, stopSpin, true));
    root.addEventListener('click', guard(onClick));
    root.addEventListener('input', guard(onInput));
    root.addEventListener('toggle', (e) => {
      const d = e.target; if (!d.matches || !d.matches('details[data-lazyvars]')) return;
      if (d.open) { varsOpen.add(d.dataset.lazyvars); fillVars(d); } else varsOpen.delete(d.dataset.lazyvars);
    }, true);
    root.addEventListener('change', guard((e) => {
      if (e.target.id === 'advOnly') { renderAdv(); return; }
      const oi = e.target.closest && e.target.closest('[data-onlyin]');
      if (oi) { const v = varByKey(oi.dataset.onlyin), uses = v && partUsage.get(v.name); if (uses && oi.value.trim()) { onlyHere(v, uses, oi.value.trim()); toast(`Only this part now uses ${oi.value.trim()} instead of ${v.name}.`); } return; }
      const vi = e.target.closest && e.target.closest('[data-varin]'); if (!vi) return;
      const v = varByKey(vi.dataset.varin); if (!v || vi.value.trim() === v.value) return;
      setVar(v, vi.value.trim()); render(); renderAdv(); toast(`${v.name} changed everywhere it is used.`);
    }));
    // bottom panel: redraw when the window gets wide/narrow enough to need a different number of columns
    let rsT = null;
    new ResizeObserver(() => {
      clearTimeout(rsT);
      rsT = setTimeout(() => {
        const p = root && root.querySelector('.panel'); if (!p || !p.classList.contains('bottom')) return;
        if (dockCols(!selEl) !== lastCols) { try { render(); } catch (err) { showErr(err); } }
        else { try { placeAll(); } catch (err) {} }
      }, 120);
    }).observe(root.querySelector('.panel'));
    // drag the top edge of the bottom panel to resize it
    const grip = root.querySelector('.grip');
    grip.addEventListener('pointerdown', (e) => {
      e.preventDefault(); grip.setPointerCapture(e.pointerId);
      const mv = (ev) => { ss.set('sd-bh', String(Math.round(Math.max(180, Math.min(innerHeight - 80, innerHeight - ev.clientY))))); dockChanged(); };
      const up = () => { grip.removeEventListener('pointermove', mv); grip.removeEventListener('pointerup', up); };
      grip.addEventListener('pointermove', mv); grip.addEventListener('pointerup', up);
    });
    root.addEventListener('keydown', guard(onKey));
    root.addEventListener('focusin', (e) => { const ta = e.target.closest && e.target.closest('textarea[data-k]'); if (ta) { ta.dataset.touched = '1'; selCard(+ta.dataset.k); } });
    root.addEventListener('mouseover', (e) => { const c = e.target.closest && e.target.closest('.card'); showMatches(c ? cards[+c.dataset.k] : null); });
    root.addEventListener('mouseleave', () => showMatches(null), true);
    wirePicker(); wireAC();
  }
  const $ = (s) => root.querySelector(s);

  function label(el){
    if (!el || !el.tagName) return '';
    let s = el.tagName.toLowerCase();
    if (el.id) s += '#' + el.id;
    const cl = [...el.classList].slice(0, 3); if (cl.length) s += '.' + cl.join('.');
    return s;
  }
  function render(){
    if (!open) return;
    root.querySelectorAll('[data-mode]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.mode === mode)));
    $('[data-pick]').classList.toggle('on', picking);
    $('[data-pick]').textContent = picking ? '◎ Picking… (Esc stops)' : '◎ Pick a part';
    $('#st').textContent = picking ? 'Click, or press Enter (good for hover menus). ↑ bigger part, ↓ smaller.' : '';
    renderDraft();
    const b = $('#body');
    cards = [];
    if (view === 'css') { b.innerHTML = cssView(); return; }
    if (view === 'conflict' && conflict) { b.innerHTML = safe('The save clash', conflictView); return; }
    let html = '';
    if (!link) html += '<div class="warn">Custom WebUI CSS is not loading a style.css on this page (is it switched on?). You can still look, but the page shows no changes.</div>';
    if (lastErr) { html += errBox('Something', lastErr); lastErr = null; }
    const bottom = $('.panel').classList.contains('bottom');
    // bottom panel: how many columns fit right now (they merge as the window gets narrower)
    const ncols = bottom ? dockCols(!selEl) : 0;
    lastCols = ncols;
    $('.panel').classList.toggle('one', bottom && ncols === 1);
    if (!selEl) {
      const note = `<div class="note"><b>Click “Pick a part”</b>, then click anything on this page. You’ll see the rules from your style.css that change it, and you can edit them here: the page updates as you type.<br><br>Nothing is written to your server. Your edits are a draft in this browser until you discard them.<br><br>Variables for the whole page are under <b>Advanced</b> at the bottom of this panel.</div>`;
      let pageHTML = '', commonHTML = '';
      const listErr = safe('The list of your rules', () => {
        const used = rules.filter((r) => ruleEls(r).length);
        const common = new Set(used.filter((r) => safeBool(() => isCommonRule(r))));
        const pageR = used.filter((r) => !common.has(r)), commonR = used.filter((r) => common.has(r));
        pageHTML = `<h4>Your rules for this page (${pageR.length}) <span class="hint" style="text-transform:none;letter-spacing:0">Click one to outline what it changes.</span></h4>`
          + (pageR.length ? pageR.map(cardHTML).join('') : '<div class="hint">None of your rules are only for this page.</div>');
        commonHTML = `<details class="common" ${ncols >= 3 ? 'open' : ''}><summary>Unraid-wide rules: header, buttons, tables… (${commonR.length})</summary><div class="stack">${commonR.map(cardHTML).join('')}</div></details>`;
        return '';
      });
      if (ncols >= 3) html += `<div class="bcol">${note}${listErr}</div><div class="bcol code">${pageHTML}</div><div class="bcol code">${commonHTML}</div>`;
      else if (ncols === 2) html += `<div class="bcol">${note}${listErr}</div><div class="bcol code">${pageHTML}${commonHTML}</div>`;
      else html += `<div class="col-a">${note}</div><div class="col-b">${listErr}${pageHTML}${commonHTML}</div>`;
    } else {
      const chain = []; for (let n = selEl; n && n !== document.documentElement && chain.length < 7; n = n.parentElement) chain.unshift(n);
      chainEls = chain;
      const crumbs = `<div class="crumbs">${chain.map((n, i) => `<button data-crumb="${i}" class="${n === selEl ? 'cur' : ''}" title="Select ${esc(label(n))}">${esc(label(n))}</button>`).join('<i>›</i>')}</div>`;
      const sh = shadowHost(selEl);
      const warn = sh ? `<div class="warn">This part is inside a <b>sealed box</b> (<code>${esc(hostSel(sh))}</code>): the page draws it so outside CSS can’t reach it, and Custom WebUI CSS can’t either. Style Deck can: rules marked <b>Reaches inside</b> are put into the box. New rules here are marked for you; for others, press <b>Reach inside</b>.</div>` : '';
      const addrow = `<div class="addrow"><button class="ib pri big" data-newrule title="Adds an empty rule for this part to the code">+ New rule for this part</button><button class="ib pri big" data-newrule="hover" title="A rule that only applies while the mouse is on this part">+ New hover rule</button><button class="ib clr" data-clear title="Stop editing this part (the panel stays open)">✕ Clear</button></div>`;
      const look = safe('How it looks now', () => `<details><summary>How it looks now (${esc(label(selEl))})</summary>${lookHTML(selEl)}</details>`);
      const code = `<div id="rulesArea" style="display:flex;flex-direction:column;gap:10px">${safe('The code for this part', rulesHTML)}</div>`;
      let q = null; const qErr = ncols >= 2 ? safe('Quick style', () => { q = quickHTML(true); return ''; }) : '';
      if (ncols >= 2 && q) {
        const A = `${crumbs}${warn}${addrow}<div class="quick">${q.head}${q.hint}</div>`;
        const CT = `<div class="quick"><div class="qgrid">${q.colours}${q.text}</div></div>`;
        const BX = `<div class="quick"><div class="qgrid">${q.box}</div></div>`;
        const C = `<div class="bcol code">${code}</div>`;
        if (ncols >= 4) html += `<div class="bcol">${A}${look}</div><div class="bcol">${CT}</div><div class="bcol box">${BX}</div>${C}`;
        else if (ncols === 3) html += `<div class="bcol">${A}${CT}${look}</div><div class="bcol box">${BX}</div>${C}`;
        else html += `<div class="bcol box">${A}${CT}${BX}${look}</div>${C}`;
      } else if (ncols >= 2) {
        html += `<div class="bcol">${crumbs}${warn}${addrow}${qErr}${look}</div><div class="bcol code">${code}</div>`;
      } else {
        html += `<div class="col-a">${crumbs}${warn}${addrow}${safe('Quick style', quickHTML)}${look}</div><div class="col-b">${code}</div>`;
      }
    }
    b.innerHTML = html;
    try { placeAll(); fillOpenVars(); } catch (e) { showErr(e); }
  }

  /* ---------- keep one broken piece from breaking the whole panel ---------- */
  let lastErr = null;
  function errText(e){ return `${e && e.message ? e.message : e} ${((e && e.stack) || '').split('\n').slice(0, 2).join(' ← ').slice(0, 220)}`; }
  function errBox(label, e){ return `<div class="err"><b>${esc(label)} hit a problem.</b> The rest of the panel still works. Please tell Claude: <code>${esc(errText(e))}</code></div>`; }
  function safe(label, fn){ try { return fn(); } catch (e) { console.error('[Style Deck]', label, e); return errBox(label, e); } }
  function safeBool(fn){ try { return !!fn(); } catch (e) { return false; } }
  function showErr(e){
    console.error('[Style Deck]', e);
    if (!root) return;
    const b = $('#body'); if (b) b.insertAdjacentHTML('afterbegin', errBox('Something', e));
    toast('Style Deck hit a problem: ' + (e && e.message ? e.message : e));
  }
  addEventListener('error', (e) => { if (open && /sd-panel\.js/.test(e.filename || '')) showErr(e.error || e.message); });
  addEventListener('unhandledrejection', (e) => { if (open && /sd-panel\.js/.test(String(e.reason && e.reason.stack))) showErr(e.reason); });

  /* variables load only when their section is opened (scanning every stylesheet is the heaviest job) */
  const varsOpen = new Set();
  function lazyVars(kind, title){
    return `<details class="vars" data-lazyvars="${kind}" ${varsOpen.has(kind) ? 'open' : ''}><summary>${title}</summary><div class="vbody"><div class="hint" style="padding:4px 10px">Looking…</div></div></details>`;
  }
  function fillVars(d){
    const kind = d.dataset.lazyvars, body = d.querySelector('.vbody');
    body.innerHTML = safe('The variables list', () => {
      const list = kind === 'part' ? (selEl ? varsUsedBy(selEl) : []) : collectVars();
      d.querySelector('summary').textContent = `${kind === 'part' ? 'Variables this part uses' : 'Variables on this page'} (${list.length})`;
      return list.length ? varsBody(list, kind) : '<div class="hint" style="padding:4px 10px 8px">None found.</div>';
    });
  }
  function fillOpenVars(){ root.querySelectorAll('details[data-lazyvars][open]').forEach(fillVars); }
  function rulesHTML(){
    const chain = chainEls;
    const own = rules.filter((r) => ruleMatches(r, selEl)), ownSet = new Set(own);
    const par = rules.filter((r) => !ownSet.has(r) && INHERIT.test(text.slice(r.start, r.end)) && chain.slice(0, -1).some((n) => ruleMatches(r, n)));
    const commonSet = new Set(own.filter((r) => safeBool(() => isCommonRule(r))));
    const ownPage = own.filter((r) => !commonSet.has(r)), ownCommon = own.filter((r) => commonSet.has(r));
    return `<h4>The code for this part (${own.length})<span class="grow"></span><label style="text-transform:none;letter-spacing:0;font-weight:500;color:#444;display:flex;gap:5px;align-items:center" title="Shows your :hover rules as if the mouse were on this part"><input type="checkbox" data-hoverforce ${hoverForce ? 'checked' : ''}>Show as hovered</label></h4>`
      + (own.length ? ownPage.map(cardHTML).join('') : '<div class="hint">None of your rules change this part yet. Use Quick style above, or add a rule.</div>')
      + (ownCommon.length ? `<div class="subh">Unraid-wide rules that also reach this part (${ownCommon.length})</div>${ownCommon.map(cardHTML).join('')}` : '')
      + lazyVars('part', 'Variables this part uses')
      + (par.length ? `<details><summary>From parts around it: text colour and fonts (${par.length})</summary><div style="display:flex;flex-direction:column;gap:8px;padding:0 8px 8px">${par.map(cardHTML).join('')}</div></details>` : '');
  }
  function renderRules(){
    const area = root && root.querySelector('#rulesArea'); if (!area) return;
    cards = []; area.innerHTML = safe('The code for this part', rulesHTML);
    try { placeAll(); fillOpenVars(); } catch (e) { showErr(e); }
  }

  /* ---------- Quick style: controls that write the rule for you ---------- */
  let qstate = 'normal';
  const SHADOWS = { none: 'none', soft: '2px 2px 4px rgba(0, 0, 0, 0.15)', strong: '2px 4px 12px rgba(0, 0, 0, 0.35)' };
  const QROWS = [
    ['sec', 'Colours'],
    ['background-color', 'Background', 'color'], ['color', 'Text colour', 'color'], ['border-color', 'Border colour', 'color'],
    ['sec', 'Box'],
    ['border-radius', 'Corners', 'range', 0, 24],
    ['border-width', 'Border', 'border'],
    ['padding', 'Padding', 'sides', 0, 40],
    ['margin', 'Margin', 'sides', -20, 40],
    ['box-shadow', 'Shadow', 'shadow'],
    ['opacity', 'Opacity', 'pct'],
    ['sec', 'Text'],
    ['font-size', 'Text size', 'range', 8, 32],
    ['font-weight', 'Bold', 'bold'],
    ['text-transform', 'Letters', 'seg', [['none', 'As typed'], ['uppercase', 'UPPER'], ['lowercase', 'lower'], ['capitalize', 'Title']]],
    ['text-align', 'Align', 'seg', [['left', 'Left'], ['center', 'Centre'], ['right', 'Right']]],
  ];
  const SIDES = ['top', 'right', 'bottom', 'left'];
  const sidesOpen = new Set();
  // the value the part has right now, for properties whose computed value is per side
  function nowOf(p){
    const cs = getComputedStyle(selEl);
    const alias = { 'border-color': 'border-top-color', 'border-width': 'border-top-width', 'border-style': 'border-top-style', 'border-radius': 'border-top-left-radius', padding: 'padding-top', margin: 'margin-top' };
    return cs.getPropertyValue(alias[p] || p).trim();
  }
  const quickSel = () => suggest(selEl) + (qstate === 'hover' ? ':hover' : '');
  const reEsc = (s) => s.replace(/[.*+?^${}()|[\]\\-]/g, '\\$&');
  // Quick style writes into a rule that already targets exactly this part (keeps style.css tidy); only if none, a new one.
  function quickRule(create){
    const hov = qstate === 'hover', sh = shadowHost(selEl), hs = sh ? hostSel(sh) : null, scope = sh ? sh.shadowRoot : document;
    let want = []; try { want = [...scope.querySelectorAll(suggest(selEl))]; } catch (e) {}
    const wantSet = new Set(want);
    const same = rules.filter((r) => {
      if (r.media || !!r.hover !== hov || /::/.test(r.sel) || (insideOf(r) || null) !== hs || !ruleMatches(r, selEl)) return false;
      const block = text.slice(r.start, r.end); if (/[{}]/.test(block.slice(block.indexOf('{') + 1, -1))) return false;
      const els = ruleEls(r); return els.length === want.length && els.every((e) => wantSet.has(e));
    });
    let r = same[same.length - 1] || rules.find((x) => x.sel === quickSel());
    if (!r && create) {
      const mark = sh ? `  /* inside ${hs} */\n` : '';
      text = text.replace(/\s*$/, '') + `\n\n/* Quick style (Style Deck) */\n${quickSel()} {\n${mark}}\n`;
      rules = parse(text); r = rules.find((x) => x.sel === quickSel());
    }
    return r;
  }
  function declGet(r, prop){
    const m = text.slice(r.start, r.end).match(new RegExp('(?:^|[\\n{;])\\s*' + reEsc(prop) + '\\s*:\\s*([^;\\n}]*)', 'i'));
    return m ? m[1].replace(/!important/, '').trim() : null;
  }
  const quickGet = (prop) => { const r = quickRule(false); return r ? declGet(r, prop) : null; };
  function setDeclIn(r, prop, value){
    const block = text.slice(r.start, r.end), re = new RegExp('(\\n|\\{)[ \\t]*' + reEsc(prop) + '\\s*:[^;\\n}]*;?', 'i');
    let nb;
    if (value == null) nb = block.replace(re, (m, a) => (a === '{' ? '{' : ''));
    else if (re.test(block)) nb = block.replace(re, (m, a) => `${a === '{' ? '{\n' : '\n'}  ${prop}: ${value} !important;`);
    else nb = block.replace(/\s*\}\s*$/, `\n  ${prop}: ${value} !important;\n}`);
    text = text.slice(0, r.start) + nb + text.slice(r.end);
    rules = parse(text); applyLive(); saveDraft(); renderDraft();
  }
  function setProp(prop, value, quiet){
    const r = quickRule(value != null); if (!r) return;
    setDeclIn(r, prop, value); if (!quiet) renderRules();
  }
  // a declaration in a rule chosen by selector (used for variable overrides); creates the rule if needed
  function upsertDecl(sel, prop, value, insideHost, comment){
    const find = () => rules.find((x) => x.sel === sel && !x.media && (insideOf(x) || null) === (insideHost || null));
    let r = find();
    if (!r && value == null) return;
    if (!r) {
      const mark = insideHost ? `  /* inside ${insideHost} */\n` : '';
      text = text.replace(/\s*$/, '') + `\n\n${comment}\n${sel} {\n${mark}}\n`;
      rules = parse(text); r = find(); if (!r) return;
    }
    setDeclIn(r, prop, value);
  }

  /* shadow: presets plus sliders */
  let shadowEdit = false;
  function parseShadow(s){
    if (!s || s === 'none') return null;
    const first = splitSel(s)[0] || ''; // top-level commas
    const col = (first.match(/rgba?\([^)]*\)|#[0-9a-f]{3,8}\b|\b[a-z]{3,20}\b/i) || ['rgba(0, 0, 0, 0.2)'])[0];
    const n = (first.replace(col, '').match(/-?[\d.]+(?=px|\b)/g) || []).map(Number);
    return { x: n[0] || 0, y: n[1] || 0, b: n[2] || 0, s: n[3] || 0, c: col };
  }
  const buildShadow = (o) => `${o.x}px ${o.y}px ${o.b}px ${o.s}px ${o.c}`;
  const curShadow = () => parseShadow(quickGet('box-shadow') || getComputedStyle(selEl).boxShadow) || { x: 2, y: 2, b: 4, s: 0, c: 'rgba(0, 0, 0, 0.15)' };

  /* ---------- page rules vs Unraid-wide rules ---------- */
  const GENERIC_TOK = /^(Theme--|nav-|tablesorter|switch-button|tooltipster|dropdown|modal|title$|usage|UnraidUPC|fa$|fa-|icon-|orange$|green$|red$|blue$|button$|ui-)/i;
  const contentRoot = () => document.querySelector('#displaybox .content') || document.querySelector('.content');
  function isCommonRule(r){
    if (insideOf(r)) return false;
    const els = ruleEls(r), cr = contentRoot();
    // touches something outside the page's own content (header, menu…): Unraid-wide
    if (cr && els.some((e) => e.nodeType === 1 && !cr.contains(e) && e !== document.body && e !== document.documentElement && e.getRootNode() === document)) return true;
    const toks = (base(r.sel).match(/[.#][\w-]+/g) || []).map((t) => t.slice(1));
    if (!toks.length) return true; // only element names (button, input, table…): every page has them
    return toks.every((t) => GENERIC_TOK.test(t));
  }

  /* ---------- CSS variables: find them, show them, change them everywhere ---------- */
  let varCache = null, varCacheT = 0;
  function walkRules(list, cb){ for (const r of list) { if (r.style && r.selectorText) cb(r); if (r.cssRules) { try { walkRules(r.cssRules, cb); } catch (e) {} } } }
  function originOf(sheet, h){
    if (h) return { key: 'host:' + hostSel(h), label: 'Inside ' + hostSel(h) };
    const node = sheet.ownerNode, href = sheet.href || '';
    if (node && node.id === 'sdt-live') return { key: 'mine', label: 'Your style.css' };
    const m = href.match(/\/plugins\/([^/]+)\//);
    if (m && !/^dynamix/i.test(m[1])) return { key: 'p:' + m[1], label: 'Plugin: ' + m[1] };
    if (m || /\/webGui\//.test(href)) return { key: 'unraid', label: 'Unraid (every page)' };
    if (!href) return { key: 'page', label: 'This page' };
    return { key: 'other', label: href.split('/').pop().split('?')[0] };
  }
  function allScopes(){ const out = [{ rt: document, h: null }]; document.querySelectorAll('*').forEach((e) => { if (e.shadowRoot && e !== host) out.push({ rt: e.shadowRoot, h: e }); }); return out; }
  function isColourVal(v){
    if (!v || /^-?[\d.]+(px|rem|em|%|s|ms)?$/.test(v)) return false;
    if (parseColor(v)) return true;
    try { return CSS.supports('color', v) && !/^(inherit|initial|unset|currentcolor)$/i.test(v); } catch (e) { return false; }
  }
  function collectVars(){
    if (varCache && Date.now() - varCacheT < 1500) return varCache;
    const map = new Map();
    allScopes().forEach(({ rt, h }) => {
      [...rt.styleSheets, ...(rt.adoptedStyleSheets || [])].forEach((sh) => {
        if (sh.ownerNode === link || (sh.ownerNode && sh.ownerNode.hasAttribute && sh.ownerNode.hasAttribute('data-sdt'))) return;
        let list; try { list = sh.cssRules; } catch (e) { return; }
        const org = originOf(sh, h);
        walkRules(list, (r) => {
          for (let i = 0; i < r.style.length; i++) {
            const name = r.style[i]; if (!name.startsWith('--')) continue;
            const key = name + '|' + (h ? hostSel(h) : '');
            let v = map.get(key);
            if (!v) { v = { key, name, host: h ? hostSel(h) : null, hostEl: h, sels: new Set(), mineSels: new Set(), origins: new Map() }; map.set(key, v); }
            (org.key === 'mine' ? v.mineSels : v.sels).add(r.selectorText); if (!v.origins.has(org.key)) v.origins.set(org.key, org.label);
          }
        });
      });
    });
    const list = [];
    map.forEach((v) => { try {
      const rt = v.hostEl ? v.hostEl.shadowRoot : document;
      const defs = v.sels.size ? v.sels : v.mineSels; // override where the page defines it (not where we already did)
      const active = [...defs].filter((s) => { if (/:root|:host/.test(s)) return true; try { return !!rt.querySelector(base(s)); } catch (e) { return false; } });
      let el = v.hostEl ? v.hostEl : document.documentElement;
      // ":root, :host" (Unraid 7's web-component CSS): on the main page that is the root element, inside a box it is the box
      for (const s of active) { if (/:root|:host/.test(s)) { el = v.hostEl || document.documentElement; break; } try { const e = rt.querySelector(base(s)); if (e) { el = e; break; } } catch (e) {} }
      if (!el || el.nodeType !== 1) el = document.documentElement;
      const value = getComputedStyle(el).getPropertyValue(v.name).trim(); if (!value) return;
      const ors = [...v.origins.entries()], o = ors.find(([k]) => k !== 'mine') || ors[0];
      list.push({ ...v, active, value, okey: o[0], olabel: o[1], kind: isColourVal(value) ? 'colour' : (/^-?[\d.]+(px|rem|em|%)$/.test(value) ? 'size' : 'other') });
    } catch (e) { /* one odd variable must not stop the list */ } });
    varCache = list; varCacheT = Date.now(); return list;
  }
  // variables named by the page's rules (any stylesheet) that style this element
  function varsUsedBy(el){
    partUsage.clear();
    const names = new Set(), sh = shadowHost(el), scopesHere = sh ? [{ rt: sh.shadowRoot }] : [{ rt: document }];
    scopesHere.forEach(({ rt }) => [...rt.styleSheets, ...(rt.adoptedStyleSheets || [])].forEach((s) => {
      let list; try { list = s.cssRules; } catch (e) { return; }
      walkRules(list, (r) => {
        const css = r.style.cssText; if (!css.includes('var(--')) return;
        let ok = false; try { ok = el.matches(base(r.selectorText)); } catch (e) {} if (!ok) return;
        // "prop: value" pairs as written (cssText keeps shorthands like "border: 1px solid var(--line)")
        css.split(/;(?![^(]*\))/).forEach((d) => {
          const k = d.indexOf(':'); if (k < 0) return;
          const prop = d.slice(0, k).trim(), tpl = d.slice(k + 1).trim(); if (!prop || prop.startsWith('--')) return;
          (tpl.match(/var\(\s*(--[\w-]+)/g) || []).forEach((m) => {
            const name = m.replace(/^var\(\s*/, ''); names.add(name);
            const arr = partUsage.get(name) || []; if (!arr.some((u) => u.prop === prop)) arr.push({ prop, tpl }); partUsage.set(name, arr);
          });
        });
      });
    }));
    const hs = sh ? hostSel(sh) : null, all = collectVars();
    return [...names].map((n) => all.find((v) => v.name === n && v.host === hs) || all.find((v) => v.name === n)).filter(Boolean);
  }
  function varRow(v, mode){
    const ov = varOverride(v);
    const val = v.kind === 'colour'
      ? `<button class="qsw" data-var="${esc(v.key)}" style="--c:${esc(v.value)}" title="Change ${esc(v.name)} everywhere it is used"></button><code class="vv">${esc(v.value)}</code>`
      : `<input class="vin" data-varin="${esc(v.key)}" value="${esc(v.value)}" spellcheck="false" title="Type a new value and press Enter: it changes everywhere ${esc(v.name)} is used">`;
    let extra = '';
    if (mode === 'part') {
      const uses = partUsage.get(v.name) || [];
      if (uses.length) extra = `<div class="vuse">used by ${uses.map((u) => `<code>${esc(u.prop)}</code>`).join(', ')}<span class="grow"></span>`
        + (v.kind === 'colour'
          ? `<button class="ib sm" data-onlyhere="${esc(v.key)}" title="Give only this part its own value; the variable stays as it is everywhere else">Only this part</button>`
          : `<input class="vin sm" data-onlyin="${esc(v.key)}" placeholder="only this part…" spellcheck="false" title="Type a value for only this part and press Enter; the variable stays as it is everywhere else">`)
        + '</div>';
    }
    const ovHTML = ov != null ? `<span class="tag ovt" title="You overrode this variable for the whole page">overridden</span><button class="qx" data-varreset="${esc(v.key)}" title="Remove the override (back to the page’s own value)">↺</button>` : '';
    return `<div class="vrow${ov != null ? ' ov' : ''}"><code class="vn" title="${esc(v.name)}">${esc(v.name)}</code><span class="vc">${ovHTML}${val}</span>${extra}</div>`;
  }
  function varsBody(list, mode, noIntro){
    const groups = new Map();
    list.slice().sort((a, b) => (a.kind === 'colour' ? 0 : 1) - (b.kind === 'colour' ? 0 : 1) || a.name.localeCompare(b.name))
      .forEach((v) => { if (!groups.has(v.okey)) groups.set(v.okey, { label: v.olabel, items: [] }); groups.get(v.okey).items.push(v); });
    const order = (k) => (k === 'mine' ? 3 : k === 'unraid' ? 2 : k.startsWith('p:') || k.startsWith('host:') || k === 'page' ? 0 : 1);
    const body = [...groups.entries()].sort((a, b) => order(a[0]) - order(b[0])).map(([k, g]) => `<div class="vgh">${esc(g.label)} <span>(${g.items.length})</span></div>${g.items.map((v) => varRow(v, mode)).join('')}`).join('');
    return (noIntro ? '' : `<div class="hint" style="padding:0 10px 6px">${mode === 'part' ? 'The colour or value on the right changes the variable everywhere. <b>Only this part</b> gives just this part its own value.' : 'A variable is one value used in many places. Changing it here changes every place that uses it.'}</div>`) + body;
  }
  // the override Style Deck wrote for this variable (null if none)
  // the value this draft gives the variable, if the draft changed it (null if not changed)
  function varRule(v){
    const sel = (v.active.length ? v.active : [v.host ? ':host' : ':root']).join(', ');
    return rules.find((x) => x.sel === sel && !x.media && (insideOf(x) || null) === (v.host || null));
  }
  // what your saved style.css says for it, when it is defined in your own file
  function varOrigValue(v){
    // new rules are always added at the end, so your original rules keep their position
    const r = varRule(v); if (!r || r.i >= origRules.length || rules.length < origRules.length) return null;
    const o = origRules[r.i], m = orig.slice(o.start, o.end).match(new RegExp('(?:^|[\\n{;])\\s*' + reEsc(v.name) + '\\s*:\\s*([^;\\n}]*)', 'i'));
    return m ? m[1].replace(/!important/, '').trim() : null;
  }
  function varOverride(v){
    const r = varRule(v); if (!r) return null;
    const cur = declGet(r, v.name); if (cur == null) return null;
    if (r.i < origRules.length && rules.length >= origRules.length) return cur === varOrigValue(v) ? null : cur; // your own definition, unchanged
    return cur;
  }
  // "Only this part": write the property on this part with the variable swapped for a fixed value
  const partUsage = new Map(); // variable name -> [{ prop, tpl }]
  const varRe = (name) => new RegExp('var\\(\\s*' + reEsc(name) + '\\s*(,[^)]*)?\\)', 'g');
  function onlyHere(v, uses, val){
    uses.forEach((u) => setProp(u.prop, u.tpl.replace(/!important/g, '').trim().replace(varRe(v.name), val), true));
    renderRules();
  }

  /* ---------- Advanced: every variable on the page, any kind, sticky at the bottom of the panel ---------- */
  let advOpen = false;
  function renderAdv(){
    if (!root) return;
    $('[data-adv]').setAttribute('aria-expanded', String(advOpen));
    $('.advcar').textContent = advOpen ? '▾' : '▸';
    $('#advbody').hidden = !advOpen;
    $('.panel').classList.toggle('advopen', advOpen);
    if (!advOpen) return;
    $('#advlist').innerHTML = safe('The variables list', () => {
      const q = $('#advq').value.trim().toLowerCase(), only = $('#advOnly').checked;
      let list = collectVars();
      $('#advn').textContent = `(${list.length})`;
      if (q) list = list.filter((v) => v.name.toLowerCase().includes(q) || v.value.toLowerCase().includes(q) || v.olabel.toLowerCase().includes(q));
      if (only) list = list.filter((v) => varOverride(v) != null);
      const shown = list.slice(0, 250);
      return (shown.length ? varsBody(shown, 'page', true) : '<div class="hint" style="padding:6px 10px">No variables match.</div>')
        + (list.length > 250 ? `<div class="hint" style="padding:4px 10px 8px">Showing 250 of ${list.length}. Type in the filter to narrow it down.</div>` : '');
    });
  }

  /* ---------- where the panel sits: right, left, or bottom (resizable) ---------- */
  // columns that fit across the bottom panel right now (each needs about a side panel's width)
  let lastCols = 0;
  function dockCols(pageView){
    const w = ($('.panel') || {}).clientWidth || innerWidth;
    if (pageView) return w >= 1150 ? 3 : w >= 760 ? 2 : 1;
    return w >= 1420 ? 4 : w >= 1100 ? 3 : w >= 760 ? 2 : 1;
  }
  let padSaved = null;
  function dockChanged(){
    const p = $('.panel'), bottom = p.classList.contains('bottom');
    const h = Math.max(180, Math.min(innerHeight - 80, +ss.get('sd-bh') || Math.round(innerHeight * 0.42)));
    p.style.setProperty('--bh', h + 'px');
    if (padSaved === null) padSaved = document.documentElement.style.paddingBottom;
    // room under the page, so its bottom can still be scrolled into view above the panel
    document.documentElement.style.paddingBottom = bottom ? h + 'px' : padSaved;
    try { placeAll(); placePicker(); } catch (e) {}
  }
  function setVar(v, value){
    const sels = v.active.length ? v.active : [v.host ? ':host' : ':root'];
    upsertDecl(sels.join(', '), v.name, value, v.host, '/* Variables (Style Deck) */');
    varCache = null;
  }
  const varByKey = (k) => collectVars().find((v) => v.key === k);
  /* Quick style, compact: number boxes instead of sliders where a number is clearer, small carets that open
     per-side / per-corner boxes, and a Word-like toolbar for text. */
  const openQ = new Set(); // which carets are open: border-radius, padding, margin, box-shadow
  // in 2×2 order, so the boxes sit where the corners are
  const CORNERS = [['top-left', '↖', 'Top left'], ['top-right', '↗', 'Top right'], ['bottom-left', '↙', 'Bottom left'], ['bottom-right', '↘', 'Bottom right']];
  const ICON = {
    left: '<svg width="14" height="12" viewBox="0 0 14 12" aria-hidden="true"><path d="M1 1h12M1 4.5h8M1 8h12M1 11.5h8" stroke="currentColor" stroke-width="1.6"/></svg>',
    center: '<svg width="14" height="12" viewBox="0 0 14 12" aria-hidden="true"><path d="M1 1h12M3 4.5h8M1 8h12M3 11.5h8" stroke="currentColor" stroke-width="1.6"/></svg>',
    right: '<svg width="14" height="12" viewBox="0 0 14 12" aria-hidden="true"><path d="M1 1h12M5 4.5h8M1 8h12M5 11.5h8" stroke="currentColor" stroke-width="1.6"/></svg>',
  };
  function quickHTML(parts){
    const val = (p) => { const s = quickGet(p); return s != null ? s : nowOf(p); };
    const n = (v) => { const x = parseFloat(v); return isNaN(x) ? 0 : Math.round(x * 100) / 100; };
    const xBtn = (p, on) => (on ? `<button class="qx" data-qreset="${p}" title="Remove this change">↺</button>` : '');
    const car = (k, what) => `<button class="qcar" data-qopen="${k}" aria-expanded="${openQ.has(k)}" title="${openQ.has(k) ? 'Hide' : 'Set'} ${what}">${openQ.has(k) ? '▾' : '▸'}</button>`;
    // [ 2 px ▲▼ ]: our own up/down buttons after the unit (the browser's own arrows are hidden)
    const spin = '<span class="spin"><button tabindex="-1" data-spin="1" aria-label="Up">▲</button><button tabindex="-1" data-spin="-1" aria-label="Down">▼</button></span>';
    const num = (p, v, o = {}) => `<span class="qnum"><input type="number" data-qnum="${p}" data-unit="${o.unit == null ? 'px' : o.unit}" value="${v}"${o.min != null ? ` min="${o.min}"` : ''}${o.max != null ? ` max="${o.max}"` : ''} step="${o.step || 1}" aria-label="${esc(o.label || p)}">${o.unit === '' ? '' : `<i>${o.unit || 'px'}</i>`}${spin}</span>`;
    const LINE = {
      solid: '<svg width="22" height="10" aria-hidden="true"><line x1="2" y1="5" x2="20" y2="5" stroke="currentColor" stroke-width="2"/></svg>',
      dashed: '<svg width="22" height="10" aria-hidden="true"><line x1="2" y1="5" x2="20" y2="5" stroke="currentColor" stroke-width="2" stroke-dasharray="5 3"/></svg>',
      dotted: '<svg width="22" height="10" aria-hidden="true"><line x1="2" y1="5" x2="21" y2="5" stroke="currentColor" stroke-width="2.2" stroke-dasharray="0.1 3.6" stroke-linecap="round"/></svg>',
      none: 'none',
    };
    const row = (label, ctl, reset, caret) => `<span class="qn">${label}${caret || ''}</span><span class="qc">${ctl}</span><span>${reset}</span>`;
    const sub = (items) => `<div class="qsub">${items}</div>`;
    const field = (lab, inner, title) => `<label class="qf" title="${esc(title || lab)}"><span>${lab}</span>${inner}</label>`;
    const colour = (p, label) => { const s = quickGet(p), v = s != null ? s : nowOf(p); return row(label, `<button class="qsw" data-qcolor="${p}" style="--c:${esc(v)}" title="Pick a colour"></button><code>${esc(v)}</code>`, xBtn(p, s != null)); };
    const anySet = (props) => props.some((p) => quickGet(p) != null);

    const hCol = '<span class="qsec">Colours</span>' + colour('background-color', 'Background') + colour('color', 'Text colour') + colour('border-color', 'Border colour');

    let h = '<span class="qsec">Box</span>';
    const cornerProps = CORNERS.map(([c]) => `border-${c}-radius`);
    const rad = n(val('border-radius'));
    h += row('Corners', `<span class="qline">${num('border-radius', rad, { min: 0, label: 'Corners' })}<input type="range" class="qslide" min="0" max="30" value="${rad}" data-qrange="border-radius" data-unit="px" aria-label="Corners slider"></span>`, xBtn('border-radius', anySet(['border-radius', ...cornerProps])), car('border-radius', 'each corner'));
    if (openQ.has('border-radius')) h += sub(CORNERS.map(([c, ic, t]) => field(ic, num(`border-${c}-radius`, n(val(`border-${c}-radius`)), { min: 0, label: t }), t)).join(''));

    const bst = quickGet('border-style') || nowOf('border-style');
    const styleSeg = (prop, cur) => `<span class="seg sm lines">${['solid', 'dashed', 'dotted', 'none'].map((s) => `<button data-qseg="${prop}" data-v="${s}" aria-pressed="${cur === s}" title="${s[0].toUpperCase() + s.slice(1)}" aria-label="${s}">${LINE[s]}</button>`).join('')}</span>`;
    const sideBorderProps = SIDES.flatMap((s) => [`border-${s}-width`, `border-${s}-style`, `border-${s}-color`]);
    h += row('Border', `<span class="qline">${num('border-width', n(val('border-width')), { min: 0, label: 'Border width' })}${styleSeg('border-style', bst)}</span>`,
      xBtn('border-width', anySet(['border-width', 'border-style', ...sideBorderProps])), car('border-width', 'each side'));
    if (openQ.has('border-width')) {
      h += `<div class="qsub one">${SIDES.map((s) => {
        const c = val(`border-${s}-color`);
        return `<span class="bside"><span class="bl">${s[0].toUpperCase() + s.slice(1)}</span>${num(`border-${s}-width`, n(val(`border-${s}-width`)), { min: 0, label: `Border ${s} width` })}`
          + `${styleSeg(`border-${s}-style`, quickGet(`border-${s}-style`) || nowOf(`border-${s}-style`))}`
          + `<button class="qsw sm" data-qcolor="border-${s}-color" style="--c:${esc(c)}" title="Border ${s} colour"></button></span>`;
      }).join('')}</div>`;
    }

    [['padding', 'Padding', 0], ['margin', 'Margin', null]].forEach(([p, label, min]) => {
      const sideProps = SIDES.map((s) => `${p}-${s}`);
      h += row(label, num(p, n(val(p)), { min, label }), xBtn(p, anySet([p, ...sideProps])), car(p, 'each side'));
      if (openQ.has(p)) h += sub(SIDES.map((s) => field(s[0].toUpperCase() + s.slice(1), num(`${p}-${s}`, n(val(`${p}-${s}`)), { min, label: `${label} ${s}` }))).join(''));
    });

    const shSet = quickGet('box-shadow'), shCur = Object.keys(SHADOWS).find((k) => SHADOWS[k] === shSet) || '';
    h += row('Shadow', `<span class="seg sm">${Object.keys(SHADOWS).map((k) => `<button data-qshadow="${k}" aria-pressed="${shCur === k}">${k[0].toUpperCase() + k.slice(1)}</button>`).join('')}</span>`, xBtn('box-shadow', shSet != null), car('box-shadow', 'the shadow'));
    if (openQ.has('box-shadow')) {
      const o = curShadow();
      h += sub([['x', 'Across'], ['y', 'Down'], ['b', 'Blur'], ['s', 'Spread']].map(([k, lab]) => field(lab, `<span class="qnum"><input type="number" data-qsh="${k}" value="${o[k]}"${k === 'b' ? ' min="0"' : ''} aria-label="Shadow ${lab}"><i>px</i>${spin}</span>`)).join('')
        + field('Colour', `<button class="qsw" data-qshc style="--c:${esc(o.c)}" title="Shadow colour (can be see-through)"></button>`));
    }

    const op = quickGet('opacity'), opv = Math.round((op != null ? parseFloat(op) : parseFloat(nowOf('opacity') || '1')) * 100);
    h += row('Opacity', `<input type="range" min="0" max="100" value="${opv}" data-qrange="opacity" data-unit="" data-scale="100" aria-label="Opacity"><code data-qval="opacity">${opv}%</code>`, xBtn('opacity', op != null));

    // text: one toolbar, like a word processor
    const fw = val('font-weight'), fwN = fw === 'bold' ? 700 : fw === 'normal' ? 400 : parseInt(fw, 10) || 400;
    const deco = quickGet('text-decoration-line') || nowOf('text-decoration-line') || '';
    const fst = quickGet('font-style') || nowOf('font-style');
    const tt = quickGet('text-transform'), ta = quickGet('text-align');
    const tb = (attrs, on, lab, title) => `<button class="tb" ${attrs} aria-pressed="${on}" title="${title}">${lab}</button>`;
    const textProps = ['font-size', 'font-weight', 'font-style', 'text-decoration-line', 'text-transform', 'text-align'];
    const hBox = h; h = '';
    h += `<span class="qsec">Text ${anySet(textProps) ? '<button class="qx" data-qreset="text" title="Remove all text changes">↺</button>' : ''}</span>`
      + '<div class="qtool">'
      + field('Size', num('font-size', n(val('font-size')), { min: 6, label: 'Text size' }))
      + field('Weight', num('font-weight', fwN, { min: 100, max: 900, step: 100, unit: '', label: 'Font weight' }), 'Font weight: 400 is normal, 700 is bold')
      + `<span class="tg">${tb('data-qtog="bold"', fwN >= 600, '<b>B</b>', 'Bold')}${tb('data-qtog="italic"', fst === 'italic', '<i>I</i>', 'Italic')}${tb('data-qtog="underline"', /underline/.test(deco), '<u>U</u>', 'Underline')}${tb('data-qtog="line-through"', /line-through/.test(deco), '<s>S</s>', 'Strike-through')}</span>`
      + `<span class="tg">${['left', 'center', 'right'].map((v) => tb(`data-qseg="text-align" data-v="${v}"`, ta === v, ICON[v], { left: 'Align left', center: 'Centre', right: 'Align right' }[v])).join('')}</span>`
      + `<span class="tg">${[['none', 'Ab', 'Letters as typed'], ['uppercase', 'AB', 'UPPER CASE'], ['lowercase', 'ab', 'lower case'], ['capitalize', 'Ab Cd', 'Title Case']].map(([v, lab, t]) => tb(`data-qseg="text-transform" data-v="${v}"`, tt === v, lab, t)).join('')}</span>`
      + '</div>';

    const hText = h;
    const head = `<div class="qh"><b>Quick style</b><span class="seg"><button data-qstate="normal" aria-pressed="${qstate === 'normal'}">Normal</button><button data-qstate="hover" aria-pressed="${qstate === 'hover'}">When hovered</button></span></div>`;
    const where = (() => {
      const r = quickRule(false);
      if (r && r.i < origRules.length) return `Changes go into your existing rule at <b>line ${r.line}</b> (<code>${esc(r.sel)}</code>).`;
      return `Changes are written as a rule for <code>${esc(quickSel())}</code>.`;
    })();
    const hint = `<div class="hint" style="padding:0 10px 8px">${qstate === 'hover' ? 'Showing the part as if the mouse were on it. ' : ''}${where}</div>`;
    // bottom panel: the pieces go into separate columns
    if (parts) return { head, hint, colours: hCol, box: hBox, text: hText };
    return `<div class="quick">${head}<div class="qgrid">${hCol}${hBox}${hText}</div>${hint}</div>`;
  }
  function setQState(s){
    qstate = s; hoverForce = s === 'hover'; setHover(hoverForce); applyLive(); render();
  }
  let chainEls = [];
  function lookHTML(el){
    const cs = getComputedStyle(el);
    const rows = [['Text colour', cs.color], ['Background', cs.backgroundColor], ['Border', `${cs.borderTopWidth} ${cs.borderTopStyle} ${cs.borderTopColor}`], ['Corners', cs.borderRadius], ['Shadow', cs.boxShadow], ['Padding', cs.padding], ['Margin', cs.margin], ['Font', `${cs.fontWeight} ${cs.fontSize} / ${cs.lineHeight}`], ['Size', `${Math.round(el.getBoundingClientRect().width)} × ${Math.round(el.getBoundingClientRect().height)} px`]];
    return `<div class="look">${rows.map(([k, v]) => {
      const vv = String(v).replace(COLOR_RE, (c) => `<span class="sq" style="--c:${c}"></span>${c}`);
      return `<span>${k}</span><code data-copy="${esc(v)}" title="Click to copy">${vv}</code>`;
    }).join('')}</div>`;
  }
  function cardHTML(r){
    const k = cards.length; cards.push({ start: r.start, end: r.end, ri: r.i });
    return `<div class="card ${r.i === pinnedRi ? 'pin' : ''}" data-k="${k}"><div class="ch" title="Click to outline what this rule changes on the page">${headHTML(k)}</div><div class="ed"><div class="gut"></div><div class="edin"><pre aria-hidden="true">${highlight(text.slice(r.start, r.end))}</pre><textarea data-k="${k}" spellcheck="false" autocapitalize="off" autocomplete="off" aria-label="Rule at line ${r.line}">${esc(text.slice(r.start, r.end))}</textarea></div></div></div>`;
  }
  function origOf(c){ return rules.length === origRules.length && origRules[c.ri] ? orig.slice(origRules[c.ri].start, origRules[c.ri].end) : null; }
  /* Health check for a rule on the picked part: is each line valid CSS, and does it actually win? */
  let probeEl = null;
  function probe(){
    if (!probeEl || !probeEl.isConnected) { probeEl = document.createElement('div'); probeEl.id = 'sdt-probe'; probeEl.style.cssText = 'position:absolute;left:-9999px;top:0;visibility:hidden;pointer-events:none'; document.body.appendChild(probeEl); }
    return probeEl;
  }
  // the browser draws borders and some sizes in whole screen pixels (7.12px shows as 7px): that is not "beaten"
  function sameValue(a, b){
    if (a === b) return true;
    const num = /-?\d*\.?\d+/g, na = a.match(num) || [], nb = b.match(num) || [];
    if (na.length !== nb.length || a.replace(num, '#') !== b.replace(num, '#')) return false;
    return na.every((x, i) => Math.abs(parseFloat(x) - parseFloat(nb[i])) <= 1);
  }
  function ruleHealth(r){
    if (!selEl || !r.sel || !ruleMatches(r, selEl)) return [];
    const css = text.slice(r.start, r.end), body = css.slice(css.indexOf('{') + 1, css.lastIndexOf('}')).replace(/\/\*[\s\S]*?\*\//g, '');
    if (/[{}]/.test(body)) return []; // nested rules: skip
    const out = [], skipCompare = /::/.test(r.sel) || (r.media && !matchMedia(r.media).matches) || (r.hover && !hoverForce) || (insideOf(r) && !shadowHost(selEl)) || (!insideOf(r) && shadowHost(selEl));
    body.split(/;|\n/).map((s) => s.trim()).filter(Boolean).forEach((d) => {
      const m = d.match(/^(--[\w-]+|[a-z-]+)\s*:\s*(.+)$/i);
      if (!m) { if (/[\s#(]/.test(d)) out.push({ bad: true, msg: `“${d}” isn’t understood (missing “:”?)` }); return; } // a lone word is probably still being typed
      const prop = m[1].toLowerCase(), raw = m[2].trim(), val = raw.replace(/!important\s*$/i, '').trim();
      if (prop.startsWith('--')) return;
      // the test box needs a border/outline style, or any border width measures as 0
      const p = probe(); p.style.cssText = 'position:absolute;left:-9999px;top:0;visibility:hidden;pointer-events:none;border-style:solid;outline-style:solid';
      p.style.setProperty(prop, val);
      if (!p.style.getPropertyValue(prop)) { out.push({ bad: true, msg: `“${val}” isn’t a valid value for ${prop}` }); return; }
      if (skipCompare || /var\(|%|em\b|calc\(|inherit|initial|unset|currentcolor|auto/i.test(val)) return;
      // read with transitions off, so a fade between colours isn't mistaken for "beaten"
      const tr = selEl.style.getPropertyValue('transition'), trp = selEl.style.getPropertyPriority('transition');
      selEl.style.setProperty('transition', 'none', 'important');
      const want = getComputedStyle(p).getPropertyValue(prop), got = getComputedStyle(selEl).getPropertyValue(prop);
      if (tr) selEl.style.setProperty('transition', tr, trp); else selEl.style.removeProperty('transition');
      if (want && got && !sameValue(want, got)) out.push({ prop, msg: `${prop} is beaten by another rule` });
    });
    return out;
  }
  function headHTML(k){
    const c = cards[k], r = rules[c.ri] || {}, cur = text.slice(c.start, c.end), o = origOf(c);
    const isNew = c.ri >= origRules.length, ed = !isNew && o != null && o !== cur;
    const n = r.sel ? ruleEls(r).length : 0;
    const ins = r.sel ? insideOf(r) : null, sh = shadowHost(selEl);
    const health = r.sel ? ruleHealth(r) : [];
    const healthHTML = health.map((h) => h.bad ? `<span class="tag bad">✕ ${esc(h.msg)}</span>`
      : `<span class="tag wn">⚠ ${esc(h.msg)}</span><button class="cb" data-win="${esc(h.prop)}" title="Adds !important so this line wins">Make it win</button>`).join('');
    return `<b>Line ${r.line || '?'}${r.endLine > r.line ? '–' + r.endLine : ''}</b>` + healthHTML
      + (isNew ? '<span class="tag ed">New</span>' : '') + (ed ? '<span class="tag ed">Edited</span>' : '')
      + (ins ? `<span class="tag hv" title="Put inside ${esc(ins)}">Reaches inside</span>` : (sh ? '<span class="tag bad">can’t reach inside</span><button class="cb" data-reach title="Mark this rule so Style Deck puts it inside the box">Reach inside</button>' : ''))
      + (r.hover ? '<span class="tag hv">hover</span>' : '') + (r.media ? `<span class="tag" title="@media ${esc(r.media)}">screen size rule</span>` : '')
      + (r.broken ? '<span class="tag bad">selector the browser can’t read</span>' : `<span class="tag" title="Parts of this page it applies to">${n} here</span>`)
      + '<span class="grow"></span>' + (ed ? '<button class="cb" data-undo title="Back to what is in style.css">Undo</button>' : '')
      + '<button class="cb add" data-ins title="Insert a colour where the cursor is"><span class="rb"></span>Add colour</button>';
  }

  /* code highlighting under each transparent textarea (same as the mockup) */
  function highlight(css){
    // colour tokens (hex, rgb(), and colour names in values) first, as placeholders, so the syntax colouring can't break them
    const tk = toks(css); let marked = '', i = 0;
    tk.forEach((t, k) => { marked += esc(css.slice(i, t.start)) + '\u0001' + k + '\u0002'; i = t.end; });
    marked += esc(css.slice(i));
    const raw = css.split('\n'), htmlLines = marked.split('\n');
    let depth = 0;
    const out = htmlLines.map((html, li) => {
      const line = raw[li] || '';
      if (depth === 0) {
        const at = html.indexOf('{');
        if (at > 0) html = `<span class="hs">${html.slice(0, at)}</span>${html.slice(at)}`;
        else if (at < 0 && !html.includes('}') && html.trim() && !/^\s*\/\*/.test(html)) html = `<span class="hs">${html}</span>`;
      } else html = html.replace(/^(\s*)(--[\w-]+|[a-z-]+)(\s*:)/, '$1<span class="hp">$2</span>$3');
      html = html.replace(/\/\*.*?\*\//g, (m) => `<span class="hc">${m}</span>`);
      depth = Math.max(0, depth + (line.match(/\{/g) || []).length - (line.match(/\}/g) || []).length);
      return html;
    }).join('\n').replace(/\u0001(\d+)\u0002/g, (m, k) => { const v = tk[+k].val, c = tk[+k].col || v; return `<span class="cv" data-k="${k}" style="--c:${esc(c)}">${esc(v)}</span>`; });
    return out + (css.endsWith('\n') ? ' ' : '');
  }
  // CSS colour names, recognised only in property values (so ".Theme--white" in a selector is not a colour)
  const NAMED = new Set(('aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue blueviolet brown burlywood cadetblue chartreuse chocolate coral cornflowerblue cornsilk crimson cyan darkblue darkcyan darkgoldenrod darkgray darkgreen darkgrey darkkhaki darkmagenta darkolivegreen darkorange darkorchid darkred darksalmon darkseagreen darkslateblue darkslategray darkslategrey darkturquoise darkviolet deeppink deepskyblue dimgray dimgrey dodgerblue firebrick floralwhite forestgreen fuchsia gainsboro ghostwhite gold goldenrod gray green greenyellow grey honeydew hotpink indianred indigo ivory khaki lavender lavenderblush lawngreen lemonchiffon lightblue lightcoral lightcyan lightgoldenrodyellow lightgray lightgreen lightgrey lightpink lightsalmon lightseagreen lightskyblue lightslategray lightslategrey lightsteelblue lightyellow lime limegreen linen magenta maroon mediumaquamarine mediumblue mediumorchid mediumpurple mediumseagreen mediumslateblue mediumspringgreen mediumturquoise mediumvioletred midnightblue mintcream mistyrose moccasin navajowhite navy oldlace olive olivedrab orange orangered orchid palegoldenrod palegreen paleturquoise palevioletred papayawhip peachpuff peru pink plum powderblue purple rebeccapurple red rosybrown royalblue saddlebrown salmon sandybrown seagreen seashell sienna silver skyblue slateblue slategray slategrey snow springgreen steelblue tan teal thistle tomato turquoise violet wheat white whitesmoke yellow yellowgreen transparent').split(' '));
  function toks(css){
    const out = [...css.matchAll(COLOR_RE)].map((m) => ({ start: m.index, end: m.index + m[0].length, val: m[0] }));
    const masked = css.replace(/\/\*[\s\S]*?\*\//g, (m) => ' '.repeat(m.length)); // ignore words inside comments
    for (const m of masked.matchAll(/(^|[{;\n])(\s*)(--[\w-]+|[a-z-]+)(\s*:)([^;{}\n]*)/gi)) {
      const v0 = m.index + m[1].length + m[2].length + m[3].length + m[4].length;
      for (const n of m[5].matchAll(/(?<![\w#-])[a-z]{3,20}(?![\w-(])/gi)) {
        if (!NAMED.has(n[0].toLowerCase())) continue;
        const s = v0 + n.index;
        if (!out.some((t) => s >= t.start && s < t.end)) out.push({ start: s, end: s + n[0].length, val: n[0] });
      }
    }
    // var(--x) that holds a colour: show its real colour
    for (const m of css.matchAll(/var\((--[\w-]+)\)/g)) {
      const col = resolveVar(m[1]);
      if (col && isColourVal(col) && !out.some((t) => m.index >= t.start && m.index < t.end)) out.push({ start: m.index, end: m.index + m[0].length, val: m[0], col });
    }
    return out.sort((a, b) => a.start - b.start);
  }
  function resolveVar(name){
    const el = selEl && selEl.isConnected ? selEl : document.documentElement;
    try { return getComputedStyle(el).getPropertyValue(name).trim(); } catch (e) { return ''; }
  }
  function placeSwatches(card){
    const gut = card.querySelector('.gut'), spans = [...card.querySelectorAll('pre .cv')], per = {}, seen = {};
    spans.forEach((sp) => { per[sp.offsetTop] = (per[sp.offsetTop] || 0) + 1; });
    gut.innerHTML = spans.map((sp) => {
      const top = sp.offsetTop, n = seen[top] = (seen[top] || 0) + 1, many = per[top] > 1;
      if (n > 2) return '';
      const v = sp.textContent, c = sp.style.getPropertyValue('--c') || v, y = Math.round(top + sp.offsetHeight / 2 - (many ? 6 : 7));
      return `<button class="gsw" data-tk="${sp.dataset.k}" style="--c:${esc(c)};top:${y}px;left:${many ? (n === 1 ? 1 : 15) : 7}px;${many ? 'width:12px;height:12px;' : ''}" title="${esc(v)}: click to change or copy"></button>`;
    }).join('');
  }
  const placeAll = () => root && root.querySelectorAll('.card').forEach(placeSwatches);
  const cardEl = (k) => root.querySelector(`.card[data-k="${k}"]`);
  function refreshCard(k){
    const el = cardEl(k); if (!el) return;
    el.querySelector('pre').innerHTML = highlight(text.slice(cards[k].start, cards[k].end));
    el.querySelector('.ch').innerHTML = headHTML(k);
    placeSwatches(el);
  }
  function editCard(k, val, keepTa){
    const c = cards[k], oldLen = c.end - c.start, d = val.length - oldLen, oldEnd = c.end;
    text = text.slice(0, c.start) + val + text.slice(c.end);
    c.end += d;
    cards.forEach((o, j) => { if (j !== k && o.start >= oldEnd) { o.start += d; o.end += d; } });
    rules = parse(text);
    if (!keepTa) { const ta = cardEl(k) && cardEl(k).querySelector('textarea'); if (ta) ta.value = val; }
    applyLive(); refreshCard(k); saveDraft(); renderDraft(); // apply first, so the health check sees the new value
  }
  function selCard(k){ root.querySelectorAll('.card.sel').forEach((e) => e.classList.remove('sel')); const el = cardEl(k); if (el) el.classList.add('sel'); }

  /* ---------- draft bar + "what would be saved" ---------- */
  function changes(){
    const now = parse(text), out = [];
    if (now.length >= origRules.length) {
      origRules.forEach((r, i) => { const a = orig.slice(r.start, r.end), b = text.slice(now[i].start, now[i].end); if (a !== b) out.push({ line: r.line, was: a, now: b }); });
      now.slice(origRules.length).forEach((r) => out.push({ line: null, was: null, now: text.slice(r.start, r.end) }));
      return out;
    }
    return null;
  }
  function renderDraft(){
    renderNotice();
    const el = $('#draft'); if (!el) return;
    if (text === orig) { el.hidden = true; el.innerHTML = ''; return; }
    const ch = changes();
    el.hidden = false;
    el.innerHTML = `<span>● ${ch ? ch.length + ' rule' + (ch.length === 1 ? '' : 's') + ' changed' : 'Changed'}, not saved yet.</span>`
      + `<span class="drow"><button class="ib pri" data-save ${saving ? 'disabled' : ''}>${saving ? 'Saving…' : 'Save'}</button><button class="ib" data-showcss>${view === 'css' ? '← Back' : 'Show the CSS'}</button><button class="ib" data-discard>Discard</button></span>`;
  }
  // a short note under the top bar: not set up yet, or Custom WebUI CSS also on
  function renderNotice(){
    const el = $('#notice'); if (!el) return;
    let h = '';
    if (!serverExists) {
      h = `<div class="nt info"><span class="ic">i</span><div>Style Deck has no CSS file yet. <a href="${SETTINGS_URL}">Open Settings › Style Deck</a> to import your Custom WebUI CSS, or just start: your first Save creates the file.</div></div>`;
    } else if (ccState && ccState.enabled && sdCfg.BOTH_OK !== 'yes' && !ss.get('sd-both-later')) {
      h = bothAsk
        ? `<div class="nt warn"><span class="ic">!</span><div>Switch Custom WebUI CSS off? It stays installed with its file; you can switch it back on in its own settings.<div class="drow"><button class="ib pri" data-both="off">Switch it off</button><button class="ib" data-both="cancel">Cancel</button></div></div></div>`
        : `<div class="nt warn"><span class="ic">!</span><div>Custom WebUI CSS is also on: some rules load twice.<div class="drow"><button class="ib pri" data-both="fix">Fix</button><button class="ib" data-both="later">Later</button></div></div></div>`;
    }
    el.hidden = !h; el.innerHTML = h;
  }
  function cssView(){
    const ch = changes();
    return `<div class="note">This is what <b>Save</b> writes to your style.css (a backup of the current file is kept first).${INSIDE_RE.test(text) ? '<br><br><b>Rules marked “inside”</b> are put into sealed boxes by Style Deck; Custom WebUI CSS can’t do that, so they only work while Style Deck is on.' : ''}</div>`
      + (ch ? ch.map((c) => `<div class="chg"><div class="lab">${c.line ? 'Line ' + c.line : 'New rule'}</div>${c.was != null ? `<pre class="was">${esc(c.was)}</pre>` : ''}<pre class="now">${esc(c.now)}</pre></div>`).join('') : '<div class="warn">The rules no longer line up with the file (a brace was added or removed), so only the whole file is shown.</div>')
      + `<h4>Whole file with your changes <span class="grow"></span><button class="ib" data-copyall>Copy whole file</button></h4><textarea class="full" readonly>${esc(text)}</textarea>`;
  }

  /* ---------- saving ---------- */
  // what is written: missing ; added, and a line that is only an unfinished word turned into a comment (it would break the next line)
  function forSave(t){
    const lines = fixSemis(t).split('\n'); let depth = 0;
    return lines.map((l) => {
      const code = l.replace(/\/\*.*?\*\//g, '');
      const out = depth > 0 && /^\s*-*[a-z][a-z-]*\s*$/i.test(code) ? l.replace(/^(\s*)(.*?)(\s*)$/, '$1/* $2 */$3') : l;
      depth = Math.max(0, depth + (code.match(/\{/g) || []).length - (code.match(/\}/g) || []).length);
      return out;
    }).join('\n');
  }
  // the same map the server builds (include/sd.php sd_inside_rules): sealed box -> its rules
  function insideMap(t){
    const map = {};
    parse(t).forEach((r) => {
      if (r.media === 'not all') return;
      let block = t.slice(r.start, r.end); const m = block.match(INSIDE_RE); if (!m) return;
      if (r.media) block = '@media ' + r.media + ' {\n' + block + '\n}';
      map[m[1]] = (map[m[1]] || '') + block + '\n';
    });
    return Object.keys(map).length ? map : null;
  }
  function saveNote(){
    const ch = changes(); if (!ch) return 'Edited in the panel';
    return ch.length + ' rule' + (ch.length === 1 ? '' : 's') + ' changed (' + ch.slice(0, 3).map((c) => (c.line ? 'line ' + c.line : 'new rule')).join(', ') + (ch.length > 3 ? ', …' : '') + ')';
  }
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
  async function doSave(force){
    if (saving) return;
    saving = true; renderDraft();
    const toWrite = forSave(text);
    try {
      const { status, j } = await post({ action: 'save', text: toWrite, base: serverHash, note: saveNote(), force: force ? '1' : '0' });
      if (status === 409 && j.conflict) { conflict = j; view = 'conflict'; render(); return; }
      if (!j.ok) throw new Error(j.error || ('HTTP ' + status));
      text = toWrite; orig = toWrite; origRules = parse(orig); rules = parse(text); serverMtime = j.mtime; serverHash = j.hash; serverExists = true;
      ls.set(K_DRAFT, null); conflict = null; if (view === 'conflict' || view === 'css') view = 'main';
      if (link) link.href = '/plugins/style.deck/live/style.css?v=' + j.mtime; // the page loads the new file once the panel closes
      if (window.SD_BOOT && BOOT.on !== false) window.SD_BOOT.inside = insideMap(toWrite); // and sd-core uses the new sealed-box rules
      applyLive(); render();
      const at = new Date(j.mtime * 1000).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
      toast(j.backup ? `Saved. Backup kept: ${at}.` : 'Saved.');
    } catch (e) { toast('Could not save: ' + e.message); }
    finally { saving = false; renderDraft(); }
  }
  // the file changed since this page loaded it: show the rules that differ, and let the person choose
  function conflictView(){
    const theirs = conflict.css || '', tr = parse(theirs), mine = text, mr = parse(mine), diffs = [];
    const n = Math.max(tr.length, mr.length);
    for (let i = 0; i < n && diffs.length < 6; i++) {
      const a = tr[i] ? theirs.slice(tr[i].start, tr[i].end) : null, b = mr[i] ? mine.slice(mr[i].start, mr[i].end) : null;
      if (a !== b) diffs.push({ a, b });
    }
    const at = new Date(conflict.mtime * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    return `<div class="warn"><b>Your CSS was saved somewhere else at ${at}</b>, after you opened it here (another tab, or Settings › Style Deck). Nothing has been overwritten.</div>`
      + (diffs.length ? diffs.map((d) => `<div class="cmp"><div class="c mine"><div class="h">Yours (this tab)</div><pre>${d.b != null ? esc(d.b) : '(not in yours)'}</pre></div><div class="c theirs"><div class="h">Saved at ${at}</div><pre>${d.a != null ? esc(d.a) : '(not in the saved one)'}</pre></div></div>`).join('') : '<div class="hint">The two versions differ only in spacing or comments.</div>')
      + `<div class="drow" style="margin-top:4px"><button class="ib pri" data-conflict="mine">Keep mine (replace the saved one)</button><button class="ib" data-conflict="theirs">Keep the saved one</button><button class="ib" data-conflict="cancel">Cancel</button></div>`
      + '<div class="hint">Keep mine still keeps a backup of the saved one first (Settings › Style Deck › Backups).</div>';
  }

  /* ---------- outlines on the page ---------- */
  // Purple outlines: while pointing at a card (dashed), or pinned by clicking one (solid, stays until another click).
  let pinnedRi = null, matchPinned = false;
  function showMatches(c){
    if (c) { const r = rules[c.ri]; matchEls = r ? ruleEls(r).slice(0, 150) : []; matchPinned = c.ri === pinnedRi; return; }
    const r = pinnedRi != null ? rules[pinnedRi] : null;
    matchEls = r ? ruleEls(r).slice(0, 150) : []; matchPinned = !!r;
  }
  function pinCard(k, quiet){
    const c = cards[k]; if (!c) return;
    root.querySelectorAll('.card.pin').forEach((e) => e.classList.remove('pin'));
    if (pinnedRi === c.ri && !quiet) { pinnedRi = null; showMatches(null); return; } // click again: unpin
    pinnedRi = c.ri; const el = cardEl(k); if (el) el.classList.add('pin');
    showMatches(null);
    const vis = matchEls.filter((e) => { const r = e.getBoundingClientRect(); return r.width || r.height; });
    if (!quiet) {
      if (!matchEls.length) toast('Nothing on this page uses this rule right now.');
      else if (!vis.length) toast(`This rule changes ${matchEls.length} part${matchEls.length > 1 ? 's' : ''}, but ${matchEls.length > 1 ? 'they are' : 'it is'} hidden right now (in a closed menu or pop-up).`);
      else toast(`This rule changes ${matchEls.length} part${matchEls.length > 1 ? 's' : ''}: outlined in purple. Click the card again to clear.`);
    }
    const first = vis[0];
    if (first) { const r = first.getBoundingClientRect(); if (r.bottom < 0 || r.top > innerHeight || r.right < 0 || r.left > innerWidth) first.scrollIntoView({ block: 'center', behavior: 'smooth' }); }
  }
  function box(el, b, pad){
    if (!el || !el.isConnected) { b.hidden = true; return; }
    const r = el.getBoundingClientRect();
    b.hidden = false; Object.assign(b.style, { left: r.left - pad + 'px', top: r.top - pad + 'px', width: r.width + pad * 2 + 'px', height: r.height + pad * 2 + 'px' });
  }
  function loop(){
    if (!open || !root) return;
    heal(++frame % 30 === 0);
    box(picking ? hoverEl : null, $('.hbox'), 0);
    box(showMarker ? selEl : null, $('.sbox'), 7);
    const mb = $('.mboxes');
    while (mb.children.length < matchEls.length) { const d = document.createElement('div'); d.className = 'mbox'; mb.appendChild(d); }
    [...mb.children].forEach((d, i) => { d.classList.toggle('pin', matchPinned); box(matchEls[i] || null, d, 1); });
    requestAnimationFrame(loop);
  }

  /* ---------- picking a part of the page ---------- */
  function deepAt(x, y){
    let el = document.elementFromPoint(x, y);
    if (!el || el === host) return null;
    while (el && el.shadowRoot) { const inner = el.shadowRoot.elementFromPoint(x, y); if (!inner || inner === el) break; el = inner; }
    return el;
  }
  function startPick(){ picking = true; render(); }
  function stopPick(){ picking = false; hoverEl = null; clearInterval(countdown); countdown = null; if (open) render(); }
  // remember how to find the picked part again: some pages (Backup Check) redraw themselves and replace it
  let selPath = null, showMarker = true;
  function flashMarker(){
    const b = root && root.querySelector('.sbox'); if (!b) return;
    b.classList.remove('fade'); b.classList.add('flash');
    setTimeout(() => b.classList.add('fade'), 700); setTimeout(() => b.classList.remove('flash', 'fade'), 1400);
  }
  function select(el){
    flashMarker();
    setHover(false); hoverForce = false; qstate = 'normal'; selEl = el; view = 'main'; pinnedRi = null; matchEls = [];
    const sh = shadowHost(el), sel = suggest(el), scope = sh ? sh.shadowRoot : document;
    let idx = 0; try { idx = Math.max(0, [...scope.querySelectorAll(sel)].indexOf(el)); } catch (e) {}
    selPath = { host: sh ? hostSel(sh) : null, sel, idx };
    applyLive(); render();
  }
  function refind(){
    if (!selPath) return;
    const scope = selPath.host ? (document.querySelector(selPath.host) || {}).shadowRoot : document; if (!scope) return;
    let list = []; try { list = [...scope.querySelectorAll(selPath.sel)]; } catch (e) {}
    const el = list[selPath.idx] || list[0];
    if (el) { selEl = el; if (hoverForce) setHover(true); }
  }
  addEventListener('mousemove', (e) => {
    lastXY = { x: e.clientX, y: e.clientY };
    if (!picking || !root) return;
    const el = deepAt(e.clientX, e.clientY);
    if (pickStack.length && el && pickStack[0] === el) return; // keep a ↑-grown outline while the mouse stays on the same spot
    pickStack = []; hoverEl = el;
    if (hoverEl) $('.hlab').textContent = label(hoverEl);
  }, true);
  const blocker = (e) => {
    if (!picking) return;
    if (host && e.composedPath().includes(host)) return;
    e.preventDefault(); e.stopImmediatePropagation();
    if (e.type === 'click') { const el = deepAt(e.clientX, e.clientY); try { stopPick(); if (el) select(el); } catch (err) { showErr(err); } }
  };
  ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'click', 'dblclick', 'auxclick', 'contextmenu', 'touchstart', 'touchend'].forEach((t) => addEventListener(t, blocker, { capture: true, passive: false }));
  // While picking: Enter picks what is outlined (the mouse can stay on a hover menu), ↑ / ↓ grow or shrink the outline.
  let pickStack = [];
  addEventListener('keydown', (e) => {
    if (!picking) return;
    const k = e.key;
    if (!['Escape', 'Enter', 'ArrowUp', 'ArrowDown'].includes(k)) return;
    e.preventDefault(); e.stopImmediatePropagation();
    if (k === 'Escape') { stopPick(); return; }
    if (k === 'Enter') { const el = hoverEl; stopPick(); if (el) select(el); return; }
    if (k === 'ArrowUp' && hoverEl && hoverEl.parentElement && hoverEl.parentElement !== document.documentElement) { pickStack.push(hoverEl); hoverEl = hoverEl.parentElement; }
    if (k === 'ArrowDown' && pickStack.length) hoverEl = pickStack.pop();
    if (hoverEl && root) $('.hlab').textContent = label(hoverEl);
  }, true);

  function setHover(on){
    document.querySelectorAll('[data-sdt-hover]').forEach((n) => n.removeAttribute('data-sdt-hover'));
    if (on && selEl) for (let n = selEl; n && n.nodeType === 1; n = n.parentElement) n.setAttribute('data-sdt-hover', '');
  }
  function suggest(el){
    const parts = [];
    for (let n = el; n && n !== document.body && parts.length < 3; n = n.parentElement) {
      if (n.id && !/\d{3,}/.test(n.id)) { parts.unshift('#' + CSS.escape(n.id)); break; }
      const cl = [...n.classList].slice(0, 2).map((c) => '.' + CSS.escape(c)).join('');
      if (n === el || cl) parts.unshift((cl && n !== el ? '' : n.tagName.toLowerCase()) + cl);
    }
    return parts.join(' ');
  }

  /* ---------- events ---------- */
  function onClick(e){
    const t = e.target;
    const m = t.closest('[data-mode]'); if (m) { mode = m.dataset.mode; applyLive(); render(); return; }
    if (t.closest('[data-close]')) { doClose(); return; }
    if (t.closest('[data-side]')) {
      const order = ['', 'left', 'bottom'], p = $('.panel');
      const now = p.classList.contains('bottom') ? 'bottom' : p.classList.contains('left') ? 'left' : '';
      const next = order[(order.indexOf(now) + 1) % order.length];
      p.classList.remove('left', 'bottom'); if (next) p.classList.add(next);
      ss.set(K_SIDE, next || null); dockChanged(); render(); return; // the bottom uses its own column layout
    }
    if (t.closest('[data-adv]')) { advOpen = !advOpen; renderAdv(); return; }
    const vr = t.closest('[data-varreset]');
    if (vr) {
      const v = varByKey(vr.dataset.varreset); if (!v) return;
      const mine = varOrigValue(v); // defined in your own style.css: put your value back rather than deleting your line
      setVar(v, mine); render(); renderAdv();
      toast(mine != null ? `${v.name} is back to your saved value (${mine}).` : `${v.name} is back to the page’s own value.`);
      return;
    }
    const oh = t.closest('[data-onlyhere]');
    if (oh) {
      const v = varByKey(oh.dataset.onlyhere), uses = v && partUsage.get(v.name); if (!uses || !uses.length) return;
      const snap = text;
      openPickerFor(`[data-onlyhere="${oh.dataset.onlyhere.replace(/"/g, '\\"')}"]`, v.value, (val) => onlyHere(v, uses, val), () => restoreText(snap));
      return;
    }
    if (t.closest('[data-pick]')) { picking ? stopPick() : startPick(); return; }
    if (t.closest('[data-pick3]')) {
      let n = 3; $('#st').textContent = `Picking in ${n}…`; clearInterval(countdown);
      countdown = setInterval(() => { n--; if (n > 0) { $('#st').textContent = `Picking in ${n}…`; return; } clearInterval(countdown); countdown = null; $('#st').textContent = ''; const el = deepAt(lastXY.x, lastXY.y); if (el) select(el); else toast('Nothing under the mouse.'); }, 1000);
      toast('Open the pop-up or menu now, and leave the mouse over the part you want.'); return;
    }
    const cr = t.closest('[data-crumb]'); if (cr) { select(chainEls[+cr.dataset.crumb]); return; }
    const sp = t.closest('[data-spin]'); if (sp) { spinStep(sp); return; }
    if (t.closest('[data-save]')) { doSave(false); return; }
    const cf = t.closest('[data-conflict]');
    if (cf) {
      const k = cf.dataset.conflict;
      if (k === 'mine') { doSave(true); return; }
      if (k === 'theirs') { orig = conflict.css || ''; text = orig; serverMtime = conflict.mtime; serverHash = conflict.hash; origRules = parse(orig); rules = parse(text); ls.set(K_DRAFT, null); conflict = null; view = 'main'; applyLive(); render(); toast('Now showing the saved CSS. Your draft was dropped.'); return; }
      conflict = null; view = 'main'; render(); return;
    }
    const bo = t.closest('[data-both]');
    if (bo) {
      const k = bo.dataset.both;
      if (k === 'fix') { bothAsk = true; renderNotice(); return; }
      if (k === 'cancel') { bothAsk = false; renderNotice(); return; }
      if (k === 'later') { ss.set('sd-both-later', '1'); renderNotice(); return; }
      if (k === 'off') {
        post({ action: 'customcss', on: '0' }).then(({ j }) => {
          if (!j.ok) { toast('Could not switch it off: ' + (j.error || 'unknown problem')); return; }
          ccState = j.customcss; bothAsk = false; renderNotice();
          toast('Custom WebUI CSS is switched off. Reloading the page…'); setTimeout(() => location.reload(), 1200);
        });
        return;
      }
    }
    if (t.closest('[data-clear]')) { closePicker(true); setHover(false); hoverForce = false; qstate = 'normal'; selEl = null; selPath = null; pinnedRi = null; matchEls = []; applyLive(); render(); return; }
    const mk = t.closest('[data-marker]'); if (mk) { showMarker = !showMarker; mk.textContent = 'Marker: ' + (showMarker ? 'on' : 'off'); if (showMarker) flashMarker(); return; }
    const qs = t.closest('[data-qstate]'); if (qs) { setQState(qs.dataset.qstate); return; }
    const qc = t.closest('[data-qcolor]');
    if (qc) {
      const p = qc.dataset.qcolor, was = quickGet(p);
      openPickerFor(`[data-qcolor="${p}"]`, was || getComputedStyle(selEl).getPropertyValue(p === 'border-color' ? 'border-top-color' : p), (v) => setProp(p, v), () => setProp(p, was));
      return;
    }
    const qsh = t.closest('[data-qshadow]'); if (qsh) { setProp('box-shadow', SHADOWS[qsh.dataset.qshadow]); render(); return; }
    if (t.closest('[data-qshadowedit]')) { shadowEdit = !shadowEdit; render(); return; }
    if (t.closest('[data-qshc]')) {
      const snap = text;
      openPickerFor('[data-qshc]', curShadow().c, (v) => { const o = curShadow(); o.c = v; setProp('box-shadow', buildShadow(o)); }, () => restoreText(snap));
      return;
    }
    const vb = t.closest('[data-var]');
    if (vb) {
      const v = varByKey(vb.dataset.var); if (!v) return;
      const snap = text;
      openPickerFor(`[data-var="${vb.dataset.var.replace(/"/g, '\\"')}"]`, v.value, (val) => setVar(v, val), () => restoreText(snap));
      return;
    }
    const qb = t.closest('[data-qbold]'); if (qb) { setProp('font-weight', qb.dataset.qbold); render(); return; }
    const qr = t.closest('[data-qreset]');
    if (qr) {
      const p = qr.dataset.qreset;
      if (p === 'text') { ['font-size', 'font-weight', 'font-style', 'text-decoration-line', 'text-transform', 'text-align'].forEach((x) => setProp(x, null, true)); renderRules(); render(); return; }
      if (p === 'padding' || p === 'margin') SIDES.forEach((s) => setProp(`${p}-${s}`, null, true));
      if (p === 'border-radius') CORNERS.forEach(([c]) => setProp(`border-${c}-radius`, null, true));
      if (p === 'border-width') { setProp('border-style', null, true); SIDES.forEach((s) => ['width', 'style', 'color'].forEach((k) => setProp(`border-${s}-${k}`, null, true))); }
      setProp(p, null); render(); return;
    }
    const qo = t.closest('[data-qopen]'); if (qo) { const k = qo.dataset.qopen; openQ.has(k) ? openQ.delete(k) : openQ.add(k); render(); return; }
    const qt = t.closest('[data-qtog]');
    if (qt) {
      const k = qt.dataset.qtog, cs = getComputedStyle(selEl);
      if (k === 'bold') { const w = parseInt(cs.fontWeight, 10) || 400; setProp('font-weight', w >= 600 ? '400' : '700'); }
      if (k === 'italic') setProp('font-style', cs.fontStyle === 'italic' ? 'normal' : 'italic');
      if (k === 'underline' || k === 'line-through') {
        const lines = new Set((quickGet('text-decoration-line') || cs.textDecorationLine || '').split(/\s+/).filter((x) => x && x !== 'none'));
        lines.has(k) ? lines.delete(k) : lines.add(k);
        setProp('text-decoration-line', lines.size ? [...lines].join(' ') : 'none');
      }
      render(); return;
    }
    const qsd = t.closest('[data-qsides]'); if (qsd) { const p = qsd.dataset.qsides; sidesOpen.has(p) ? sidesOpen.delete(p) : sidesOpen.add(p); render(); return; }
    const qsg = t.closest('[data-qseg]');
    if (qsg) {
      const p = qsg.dataset.qseg, v = qsg.dataset.v;
      if (p === 'border-style') SIDES.forEach((s) => { if (quickGet(`border-${s}-style`) != null) setProp(`border-${s}-style`, null, true); }); // all sides replaces single sides
      setProp(p, quickGet(p) === v ? null : v); render(); return;
    } // pressing the chosen one again removes it
    const cp = t.closest('[data-copy]'); if (cp) { copyText(cp.dataset.copy); return; }
    if (t.closest('[data-showcss]')) { view = view === 'css' ? 'main' : 'css'; render(); return; }
    if (t.closest('[data-copyall]')) { copyText(text, 'Whole file copied.'); return; }
    if (t.closest('[data-discard]')) { text = orig; rules = parse(text); pinnedRi = null; matchEls = []; ls.set(K_DRAFT, null); view = 'main'; applyLive(); render(); toast('Draft discarded. The page shows your saved style.css again.'); return; }
    if (t.closest('[data-hoverforce]')) { hoverForce = t.closest('[data-hoverforce]').checked; setHover(hoverForce); applyLive(); return; }
    const nr = t.closest('[data-newrule]');
    if (nr) {
      const hov = nr.dataset.newrule === 'hover', sel0 = suggest(selEl), sel = hov ? sel0 + ':hover' : sel0;
      const sh = shadowHost(selEl), mark = sh ? `  /* inside ${hostSel(sh)} */\n` : '';
      const add = `\n\n/* added in Style Deck */\n${sel} {\n${mark}  \n}\n`;
      text = text.replace(/\s*$/, '') + add; rules = parse(text);
      if (hov) { hoverForce = true; setHover(true); }
      applyLive(); saveDraft(); render();
      const own = root.querySelectorAll('#rulesArea > .card'), last = own[own.length - 1], ta = last && last.querySelector('textarea');
      if (ta) { const p = ta.value.lastIndexOf('}') - 1; ta.focus({ preventScroll: true }); ta.setSelectionRange(p, p); last.scrollIntoView({ block: 'center', behavior: 'smooth' }); }
      toast(`New ${hov ? 'hover ' : ''}rule for “${sel0}”${sh ? ', inside ' + hostSel(sh) : ''}. Start typing a property: suggestions appear.`); return;
    }
    const card = t.closest('.card');
    if (card) {
      const k = +card.dataset.k, c = cards[k], ta = card.querySelector('textarea');
      const g = t.closest('.gsw'); if (g) { const tk = toks(text.slice(c.start, c.end))[+g.dataset.tk]; if (tk) openPicker(k, tk.start, tk.end); return; }
      if (t.closest('[data-ins]')) { if (!ta.dataset.touched) { toast('First click in the code where the colour should go.'); ta.focus(); return; } openPicker(k, ta.selectionStart, ta.selectionEnd); return; }
      if (t.closest('[data-undo]')) { closePicker(true); editCard(k, origOf(c)); return; }
      const win = t.closest('[data-win]');
      if (win) {
        const prop = win.dataset.win, v = text.slice(c.start, c.end);
        const nv = v.replace(new RegExp('((?:^|[\\n{;])\\s*' + prop.replace(/[-]/g, '\\-') + '\\s*:[^;\\n}]*?)(\\s*)(;|\\n|\\})'), (m, a, sp, end) => (/!important/i.test(a) ? m : a + ' !important' + sp + end));
        editCard(k, nv); toast(`${prop} now has !important, so it wins over the page’s own styles.`); return;
      }
      if (t.closest('[data-reach]')) {
        const sh = shadowHost(selEl); if (!sh) return;
        const v = text.slice(c.start, c.end), at = v.indexOf('{') + 1;
        editCard(k, v.slice(0, at) + `\n  /* inside ${hostSel(sh)} */` + v.slice(at));
        toast('Marked: this rule now goes inside the box too.'); return;
      }
      if (t.closest('.ch') && !t.closest('button')) { pinCard(k); return; }
      if (t === ta && pinnedRi !== c.ri) pinCard(k);
      if (t === ta && ta.selectionStart === ta.selectionEnd) {
        const tk = toks(ta.value).find((x) => ta.selectionStart >= x.start && ta.selectionStart <= x.end);
        if (tk) openPicker(k, tk.start, tk.end);
      }
    }
  }
  // ▲▼ next to a number box: one step per click, and repeating while held down
  function spinStep(btn){
    const inp = btn.closest('.qnum').querySelector('input'), step = +inp.step || 1;
    let v = (parseFloat(inp.value) || 0) + step * +btn.dataset.spin;
    if (inp.min !== '' && v < +inp.min) v = +inp.min;
    if (inp.max !== '' && v > +inp.max) v = +inp.max;
    inp.value = String(Math.round(v * 100) / 100);
    inp.dispatchEvent(new Event('input', { bubbles: true }));
  }
  let spinTimer = null;
  const stopSpin = () => { clearTimeout(spinTimer); spinTimer = null; };
  function restoreText(snap){ text = snap; rules = parse(text); varCache = null; applyLive(); saveDraft(); renderDraft(); }
  function onInput(e){
    if (e.target.id === 'advq') { renderAdv(); return; }
    const qs2 = e.target.closest && e.target.closest('[data-qsh]');
    if (qs2) { if (qs2.value === '' || isNaN(+qs2.value)) return; const o = curShadow(); o[qs2.dataset.qsh] = +qs2.value; setProp('box-shadow', buildShadow(o)); const lab = root.querySelector(`[data-qshv="${qs2.dataset.qsh}"]`); if (lab) lab.textContent = qs2.value + 'px'; return; }
    const rg = e.target.closest && e.target.closest('[data-qrange],[data-qnum]');
    if (rg) {
      if (rg.value === '' || isNaN(+rg.value)) return; // half-typed number: wait
      const p = rg.dataset.qrange || rg.dataset.qnum, unit = rg.dataset.unit != null ? rg.dataset.unit : 'px', scale = +rg.dataset.scale || 1;
      const val = unit === '' ? String(+rg.value / scale) : rg.value + unit;
      // the all-sides / all-corners value replaces any single-side / single-corner values
      if (p === 'padding' || p === 'margin') SIDES.forEach((s) => { if (quickGet(`${p}-${s}`) != null) setProp(`${p}-${s}`, null, true); });
      if (p === 'border-radius') CORNERS.forEach(([c]) => { if (quickGet(`border-${c}-radius`) != null) setProp(`border-${c}-radius`, null, true); });
      if (p === 'border-width') SIDES.forEach((s) => { if (quickGet(`border-${s}-width`) != null) setProp(`border-${s}-width`, null, true); });
      // a border width needs a border style to show (all sides, or just this side)
      if (/^border(-(top|right|bottom|left))?-width$/.test(p)) { const sp3 = p.replace('-width', '-style'); if (nowOf(sp3) === 'none' && quickGet(sp3) == null) setProp(sp3, 'solid', true); }
      setProp(p, val);
      const lab = root.querySelector(`[data-qval="${p}"]`); if (lab) lab.textContent = rg.value + (unit === '' ? '%' : unit);
      // keep a number box and its slider (Corners) showing the same value
      root.querySelectorAll(`[data-qnum="${p}"],[data-qrange="${p}"]`).forEach((x) => { if (x !== rg) x.value = rg.value; });
      // and an all-sides / all-corners value shows in each side's / corner's box too
      const subs = p === 'border-radius' ? CORNERS.map(([c]) => `border-${c}-radius`) : (p === 'padding' || p === 'margin') ? SIDES.map((s) => `${p}-${s}`) : p === 'border-width' ? SIDES.map((s) => `border-${s}-width`) : [];
      subs.forEach((sp2) => { const x = root.querySelector(`[data-qnum="${sp2}"]`); if (x) x.value = rg.value; });
      return;
    }
    const ta = e.target.closest && e.target.closest('textarea[data-k]'); if (!ta) return;
    if (!$('#cp').hidden) closePicker(true);
    editCard(+ta.dataset.k, ta.value, true);
    if (!e.inputType || e.inputType.startsWith('insert')) updateAC(ta); else closeAC();
  }
  function onKey(e){
    const ta = e.target.closest && e.target.closest('textarea[data-k]');
    if (ta && ac && !$('#ac').hidden) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); ac.idx = (ac.idx + (e.key === 'ArrowDown' ? 1 : -1) + ac.items.length) % ac.items.length; drawAC(); return; }
      if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); acceptAC(ac.idx); return; }
      if (e.key === 'Escape') { e.preventDefault(); closeAC(); return; }
    }
    if (ta && e.key === ' ' && e.ctrlKey) { e.preventDefault(); updateAC(ta, true); return; }
    // Enter: finish the property with ; if it has none, and keep the indent
    if (ta && e.key === 'Enter' && !e.shiftKey && !e.ctrlKey && !e.altKey) {
      e.preventDefault();
      const v = ta.value, pos = ta.selectionStart, ls = v.lastIndexOf('\n', pos - 1) + 1;
      const line = v.slice(ls, pos), rest = v.slice(pos, (v.indexOf('\n', pos) + 1 || v.length + 1) - 1);
      const depth = [...v.slice(0, pos)].reduce((d, ch) => (ch === '{' ? d + 1 : ch === '}' ? Math.max(0, d - 1) : d), 0);
      const indent = (line.match(/^\s*/) || [''])[0] + (/\{\s*$/.test(line) ? '  ' : '');
      const semi = depth > 0 && !rest.trim() && /^\s*(--[\w-]+|[a-z-]+)\s*:\s*\S/i.test(line) && !/[;{},(]\s*$/.test(line) ? ';' : '';
      ta.setRangeText(semi + '\n' + indent, pos, ta.selectionEnd, 'end');
      ta.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertLineBreak' }));
      return;
    }
    if (ta && e.key === 'Tab' && !e.shiftKey) { e.preventDefault(); ta.setRangeText('  ', ta.selectionStart, ta.selectionEnd, 'end'); ta.dispatchEvent(new Event('input', { bubbles: true })); }
    if (e.key === 'Escape' && !$('#cp').hidden) closePicker(false);
  }

  /* ---------- auto-complete: properties, values, and class names that exist on this page ---------- */
  const COMMON = ['color', 'background', 'background-color', 'border', 'border-color', 'border-radius', 'border-bottom', 'border-top', 'padding', 'padding-top', 'padding-left', 'margin', 'margin-top', 'margin-bottom', 'font-size', 'font-weight', 'line-height', 'width', 'height', 'max-width', 'min-width', 'display', 'box-shadow', 'opacity', 'gap', 'text-transform', 'text-align', 'text-decoration', 'cursor', 'outline', 'transition'];
  const VALUES = {
    display: ['none', 'block', 'inline-block', 'flex', 'inline-flex', 'grid', 'contents'], position: ['static', 'relative', 'absolute', 'fixed', 'sticky'],
    'text-transform': ['none', 'uppercase', 'lowercase', 'capitalize'], 'font-weight': ['normal', 'bold', '400', '500', '600', '700'],
    'font-style': ['normal', 'italic'], 'text-align': ['left', 'center', 'right', 'justify'], 'white-space': ['normal', 'nowrap', 'pre', 'pre-wrap'],
    overflow: ['visible', 'hidden', 'auto', 'scroll'], 'overflow-x': ['visible', 'hidden', 'auto', 'scroll'], 'overflow-y': ['visible', 'hidden', 'auto', 'scroll'],
    visibility: ['visible', 'hidden'], cursor: ['pointer', 'default', 'text', 'move', 'not-allowed', 'help'], 'box-sizing': ['border-box', 'content-box'],
    'flex-direction': ['row', 'column', 'row-reverse', 'column-reverse'], 'flex-wrap': ['wrap', 'nowrap'], 'justify-content': ['flex-start', 'center', 'flex-end', 'space-between', 'space-around'],
    'align-items': ['stretch', 'flex-start', 'center', 'flex-end', 'baseline'], 'border-style': ['solid', 'dashed', 'dotted', 'none'],
    'text-decoration': ['none', 'underline', 'line-through'], float: ['none', 'left', 'right'], 'vertical-align': ['middle', 'top', 'bottom', 'baseline'],
    'list-style': ['none'], 'pointer-events': ['auto', 'none'], border: ['none', '1px solid '], outline: ['none'], 'box-shadow': ['none', '2px 2px 4px '], 'font-family': ['inherit', 'monospace', 'sans-serif'],
  };
  const GLOBAL = ['auto', 'none', 'transparent', 'inherit', 'initial', 'unset', '0', '!important'];
  const COLOURISH = /color|background|border|shadow|outline|fill|stroke|^--/;
  let PROPS = null, ac = null;
  function props(){
    if (!PROPS) {
      const s = new Set([...getComputedStyle(document.documentElement)].filter((p) => !p.startsWith('-')));
      ['margin', 'padding', 'border', 'background', 'font', 'flex', 'grid', 'gap', 'inset', 'outline', 'overflow', 'transition', 'animation', 'border-radius', 'text-decoration', 'list-style', 'place-items', 'columns'].forEach((p) => s.add(p));
      PROPS = [...s].sort();
    }
    return PROPS;
  }
  function acContext(ta){
    const v = ta.value, pos = ta.selectionStart; if (pos !== ta.selectionEnd) return null;
    const before = v.slice(0, pos).replace(/\/\*[\s\S]*?\*\//g, (m) => ' '.repeat(m.length));
    let depth = 0; for (const ch of before) { if (ch === '{') depth++; else if (ch === '}') depth = Math.max(0, depth - 1); }
    if (depth === 0) { const m = before.match(/[.#][\w-]*$/); return m ? { kind: 'sel', partial: m[0], from: pos - m[0].length, pos } : null; }
    const seg = before.slice(Math.max(before.lastIndexOf(';'), before.lastIndexOf('{'), before.lastIndexOf('\n')) + 1);
    let m = seg.match(/^\s*(--[\w-]*|[a-z-]*)$/i);
    if (m) return { kind: 'prop', partial: m[1], from: pos - m[1].length, pos };
    m = seg.match(/^\s*(--[\w-]+|[a-z-]+)\s*:\s*(.*)$/i);
    if (m) { const vm = m[2].match(/(var\(--[\w-]*|[#\w!-]*)$/), partial = vm ? vm[0] : ''; return { kind: 'val', prop: m[1].toLowerCase(), partial, from: pos - partial.length, pos, fresh: !m[2].trim() }; }
    return null;
  }
  function acItems(c, forced){
    const p = c.partial.toLowerCase(), rank = (list) => [...list.filter((x) => x.toLowerCase().startsWith(p)), ...list.filter((x) => !x.toLowerCase().startsWith(p) && x.toLowerCase().includes(p))];
    if (c.kind === 'sel') {
      const isId = p[0] === '#', q = p.slice(1), names = new Set();
      document.querySelectorAll(isId ? '[id]' : '[class]').forEach((el) => { if (el === host) return; if (isId) names.add(el.id); else el.classList.forEach((n) => names.add(n)); });
      return rank([...names].filter((n) => n && n.toLowerCase().includes(q)).sort()).slice(0, 14).map((n) => {
        const count = isId ? 1 : document.getElementsByClassName(n).length;
        return { label: (isId ? '#' : '.') + n, insert: (isId ? '#' : '.') + CSS.escape(n), hint: `${count} on this page` };
      });
    }
    if (c.kind === 'prop') {
      if (!p && !forced) return [];
      const vars = [...new Set(text.match(/--[\w-]+(?=\s*:)/g) || [])];
      const list = p.startsWith('--') ? vars : [...COMMON.filter((x) => x.startsWith(p)), ...props().filter((x) => !COMMON.includes(x))];
      return rank(list).filter((x, i, a) => a.indexOf(x) === i).slice(0, 14).map((x) => ({ label: x, insert: x + ': ', hint: COMMON.includes(x) ? 'common' : '' }));
    }
    if (c.kind === 'val') {
      if (!c.fresh && !p && !forced) return [];
      if (p.startsWith('var(')) {
        const vars = [...new Set(text.match(/--[\w-]+(?=\s*:)/g) || [])].map((v) => `var(${v})`);
        return rank(vars).slice(0, 14).map((v) => ({ label: v, insert: v, hint: 'variable' }));
      }
      const out = [];
      if (COLOURISH.test(c.prop) && (!p || '🎨'.includes(p) || p === '#')) out.push({ label: '🎨 Pick a colour…', pick: true, hint: '' });
      const list = [...(VALUES[c.prop] || []), ...GLOBAL.filter((g) => !(VALUES[c.prop] || []).includes(g)), 'var(--'];
      rank(list).slice(0, 14).forEach((v) => out.push({ label: v, insert: v, hint: v === 'var(--' ? 'use a variable' : '' }));
      return out;
    }
    return [];
  }
  function caretXY(ta){
    const m = document.createElement('div'); m.className = 'mirror';
    m.textContent = ta.value.slice(0, ta.selectionStart);
    const mk = document.createElement('span'); mk.textContent = '​'; m.appendChild(mk);
    ta.parentElement.appendChild(m); const r = mk.getBoundingClientRect(); m.remove();
    return { x: r.left, y: r.bottom };
  }
  function updateAC(ta, forced){
    const c = acContext(ta); if (!c) { closeAC(); return; }
    const items = acItems(c, forced);
    if (!items.length || (items.length === 1 && items[0].insert === c.partial)) { closeAC(); return; }
    ac = { ta, k: +ta.dataset.k, items, idx: 0, from: c.from, kind: c.kind };
    drawAC();
    const el = $('#ac'), xy = caretXY(ta), h = el.offsetHeight, w = el.offsetWidth;
    el.style.left = clamp(xy.x, 8, innerWidth - w - 8) + 'px';
    el.style.top = (xy.y + 4 + h > innerHeight - 8 ? xy.y - h - 22 : xy.y + 4) + 'px';
  }
  function drawAC(){
    const el = $('#ac'); el.hidden = false;
    el.innerHTML = ac.items.map((it, i) => `<div class="aci ${i === ac.idx ? 'on' : ''}" data-aci="${i}">${esc(it.label)}${it.hint ? `<small>${esc(it.hint)}</small>` : ''}</div>`).join('')
      + '<div class="ac-foot">↑↓ choose · Enter or Tab to insert · Esc to close · Ctrl+Space to ask</div>';
    const on = el.querySelector('.aci.on'); if (on) on.scrollIntoView({ block: 'nearest' });
  }
  function closeAC(){ ac = null; if (root) $('#ac').hidden = true; }
  function acceptAC(i){
    const it = ac.items[i], ta = ac.ta, from = ac.from, pos = ta.selectionStart, k = ac.k, kind = ac.kind;
    closeAC();
    if (it.pick) { ta.setRangeText('', from, pos, 'end'); ta.dispatchEvent(new Event('input', { bubbles: true })); closeAC(); openPicker(k, from, from); return; }
    let ins = it.insert;
    if (kind === 'val' && !ins.endsWith(' ') && !ins.endsWith('(--') && /^[ \t]*(\n|$|\})/.test(ta.value.slice(pos))) ins += ';';
    ta.setRangeText(ins, from, pos, 'end');
    ta.dispatchEvent(new Event('input', { bubbles: true }));
    // (after a colour property, the value list shows with "Pick a colour…" first: the user chooses)
  }
  const COLOR_PROPS = /^(color|background|background-color|border(-(top|right|bottom|left))?-color|outline-color|text-decoration-color|fill|stroke|caret-color|accent-color|column-rule-color)$/i;
  function wireAC(){
    $('#ac').addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); const it = e.target.closest('[data-aci]'); if (it && ac) acceptAC(+it.dataset.aci); });
    root.addEventListener('focusout', (e) => {
      const ta = e.target.closest && e.target.closest('textarea[data-k]'); if (!ta) return;
      setTimeout(() => { if (ac && root.activeElement !== ac.ta) closeAC(); }, 120);
      // leaving a rule: write any missing ; into the draft too, so "Show the CSS" is correct
      const fixed = fixSemis(ta.value); if (fixed !== ta.value && cards[+ta.dataset.k]) editCard(+ta.dataset.k, fixed);
    });
    root.querySelector('.body').addEventListener('scroll', closeAC, { passive: true });
  }

  /* ---------- colour picker with transparency ---------- */
  const cp = { k: null, start: 0, end: 0, orig: null, fmt: 'hex', h: 20, s: 1, v: 1, a: 1, changed: false };
  let lastColour = { r: 196, g: 82, b: 10, a: 1 };
  const hsv2rgb = (h, s, v) => { const f = (n) => { const k = (n + h / 60) % 6; return v - v * s * Math.max(0, Math.min(k, 4 - k, 1)); }; return { r: Math.round(f(5) * 255), g: Math.round(f(3) * 255), b: Math.round(f(1) * 255) }; };
  function rgb2hsv(r, g, b){ r /= 255; g /= 255; b /= 255; const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn; let h = 0; if (d) { if (mx === r) h = ((g - b) / d) % 6; else if (mx === g) h = (b - r) / d + 2; else h = (r - g) / d + 4; h *= 60; if (h < 0) h += 360; } return { h, s: mx ? d / mx : 0, v: mx }; }
  let cx2d = null;
  function parseColor(t, depth){
    t = String(t).trim(); let m;
    if ((m = t.match(/^var\((--[\w-]+)\)$/))) return (depth || 0) < 5 ? parseColor(resolveVar(m[1]), (depth || 0) + 1) : null;
    if (NAMED.has(t.toLowerCase())) {
      if (t.toLowerCase() === 'transparent') return { r: 0, g: 0, b: 0, a: 0 };
      cx2d = cx2d || document.createElement('canvas').getContext('2d');
      cx2d.fillStyle = '#000'; cx2d.fillStyle = t; t = String(cx2d.fillStyle);
    }
    if ((m = t.match(/^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i))) { let x = m[1]; if (x.length < 5) x = x.split('').map((c) => c + c).join(''); return { r: parseInt(x.slice(0, 2), 16), g: parseInt(x.slice(2, 4), 16), b: parseInt(x.slice(4, 6), 16), a: x.length === 8 ? Math.round(parseInt(x.slice(6, 8), 16) / 2.55) / 100 : 1 }; }
    if ((m = t.match(/^rgba?\(\s*([\d.]+%?)[\s,]+([\d.]+%?)[\s,]+([\d.]+%?)(?:[\s,/]+([\d.]+%?))?\s*\)$/i))) { const ch = (v) => clamp(Math.round(v.endsWith('%') ? parseFloat(v) * 2.55 : +v), 0, 255); const al = m[4] == null ? 1 : (m[4].endsWith('%') ? parseFloat(m[4]) / 100 : +m[4]); return { r: ch(m[1]), g: ch(m[2]), b: ch(m[3]), a: clamp(al) }; }
    return null;
  }
  const hh = (n) => n.toString(16).padStart(2, '0');
  const fmtColor = (c, f) => f === 'hex' ? '#' + hh(c.r) + hh(c.g) + hh(c.b) + (c.a < 1 ? hh(Math.round(c.a * 255)) : '') : (c.a < 1 ? `rgba(${c.r}, ${c.g}, ${c.b}, ${+c.a.toFixed(2)})` : `rgb(${c.r}, ${c.g}, ${c.b})`);
  const cur = () => ({ ...hsv2rgb(cp.h, cp.s, cp.v), a: Math.round(cp.a * 100) / 100 });
  function setFrom(c){ const x = rgb2hsv(c.r, c.g, c.b); if (x.s > 0 && x.v > 0) cp.h = x.h; cp.s = x.s; cp.v = x.v; cp.a = c.a; }
  function draw(skipField){
    const c = cur(), v = fmtColor(c, cp.fmt), solid = `rgb(${c.r},${c.g},${c.b})`;
    $('#sv').style.setProperty('--h', cp.h);
    Object.assign($('#svk').style, { left: cp.s * 100 + '%', top: (1 - cp.v) * 100 + '%', background: solid });
    $('#huek').style.left = cp.h / 360 * 100 + '%'; $('#huek').style.background = `hsl(${cp.h},100%,50%)`;
    $('#alpha').style.setProperty('--solid', solid); $('#alk').style.left = cp.a * 100 + '%';
    const p = Math.round(cp.a * 100); $('#atx').textContent = p === 100 ? '100% solid' : p === 0 ? 'fully see-through' : `${p}% solid, ${100 - p}% see-through`;
    $('#new').style.setProperty('--v', v); if (!skipField) $('#val').value = v;
    root.querySelectorAll('#fmt button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.f === cp.fmt)));
  }
  function placePicker(){
    const el = $('#cp'); if (el.hidden) return;
    let a;
    if (cp.custom) a = root.querySelector(cp.custom.anchorSel);
    else {
      const card = cardEl(cp.k); if (!card) return;
      const i = toks(text.slice(cards[cp.k].start, cards[cp.k].end)).findIndex((t) => t.start === cp.start);
      a = i >= 0 ? card.querySelector(`pre .cv[data-k="${i}"]`) : null;
      if (!a && cp.xy) a = { getBoundingClientRect: () => ({ left: cp.xy.x, top: cp.xy.y - 16, bottom: cp.xy.y }) };
      if (!a) a = card.querySelector('[data-ins]') || card;
    }
    if (!a) return;
    const r = a.getBoundingClientRect(), w = el.offsetWidth, h = el.offsetHeight;
    let top = r.bottom + 8; if (top + h > innerHeight - 8) top = Math.max(8, r.top - h - 8);
    el.style.left = clamp(r.left - 20, 8, innerWidth - w - 8) + 'px'; el.style.top = top + 'px';
  }
  function varPalette(){
    const sh = selEl ? shadowHost(selEl) : null, hs = sh ? hostSel(sh) : null;
    const cols = collectVars().filter((v) => v.kind === 'colour' && (!v.host || v.host === hs));
    const groups = new Map();
    cols.forEach((v) => { if (!groups.has(v.okey)) groups.set(v.okey, { label: v.olabel, items: [] }); groups.get(v.okey).items.push(v); });
    const html = [...groups.values()].map((g) => `<div class="vpg">${esc(g.label)}</div><div class="pal">${g.items.slice(0, 40).map((v) => `<button style="--c:${esc(v.value)}" data-vname="${esc(v.name)}" title="var(${esc(v.name)}) = ${esc(v.value)}"></button>`).join('')}</div>`).join('');
    $('#vpal').innerHTML = html; $('#vpalh').hidden = !html;
  }
  function palette(){
    const seen = new Map();
    toks(orig).forEach((t) => { const c = parseColor(t.val); if (c) { const k = fmtColor(c, 'hex'); if (!seen.has(k)) seen.set(k, t.val); } });
    return [...seen.values()].slice(0, 36);
  }
  function openPicker(k, start, end){
    closePicker(true);
    const val = text.slice(cards[k].start, cards[k].end).slice(start, end), c = parseColor(val);
    const ta = cardEl(k).querySelector('textarea');
    Object.assign(cp, { k, start, end, orig: end > start ? val : null, changed: false, custom: null, addedSemi: false, xy: null, fmt: /^rgb/i.test(val) ? 'rgb' : 'hex' });
    if (end === start) { ta.setSelectionRange(start, start); cp.xy = caretXY(ta); } // inserting: open at the cursor
    setFrom(c || lastColour);
    $('#old').style.setProperty('--v', cp.orig || 'transparent');
    $('#pal').innerHTML = palette().map((v) => `<button style="--c:${v}" data-v="${esc(v)}" title="${esc(v)}"></button>`).join('');
    try { varPalette(); } catch (e) { $('#vpal').innerHTML = ''; $('#vpalh').hidden = true; } // never let it stop the picker opening
    $('#cp').hidden = false; draw(); placePicker(); selCard(k);
    if (end > start) ta.setSelectionRange(start, end);
  }
  // Quick style colours: the picker reports to a callback instead of editing a card
  function openPickerFor(anchorSel, value, onChange, onCancel){
    closePicker(true);
    const c = parseColor(value);
    Object.assign(cp, { custom: { anchorSel, onChange, onCancel }, orig: value, changed: false, fmt: 'hex' });
    setFrom(c || lastColour);
    $('#old').style.setProperty('--v', value || 'transparent');
    $('#pal').innerHTML = palette().map((v) => `<button style="--c:${v}" data-v="${esc(v)}" title="${esc(v)}"></button>`).join('');
    try { varPalette(); } catch (e) { $('#vpal').innerHTML = ''; $('#vpalh').hidden = true; } // never let it stop the picker opening
    $('#cp').hidden = false; draw(); placePicker();
  }
  function writeColour(v){
    if (cp.custom) {
      cp.custom.onChange(v); cp.changed = true;
      const a = root.querySelector(cp.custom.anchorSel); if (a) { a.style.setProperty('--c', v); if (a.nextElementSibling) a.nextElementSibling.textContent = v; }
      return;
    }
    const c = cards[cp.k];
    let cur0 = text.slice(c.start, c.end);
    // a new colour right after a bare property name ("background-color|"): add the missing ": "
    if (v && cp.orig == null && cp.start === cp.end) {
      const ls = cur0.lastIndexOf('\n', cp.start - 1) + 1, before = cur0.slice(ls, cp.start);
      if (/^\s*(--[\w-]+|[a-z-]+)\s*$/i.test(before)) {
        const fixed = before.replace(/\s*$/, ': ');
        cur0 = cur0.slice(0, ls) + fixed + cur0.slice(cp.start);
        cp.start = cp.end = ls + fixed.length;
      }
    }
    let after = cur0.slice(cp.end);
    // finish the property with ; when the colour ends the line (and take it back out if a new colour is cancelled)
    if (v && !cp.addedSemi && /^[ \t]*(\n|$|\})/.test(after)) { after = ';' + after; cp.addedSemi = true; }
    else if (!v && cp.addedSemi && after.startsWith(';')) { after = after.slice(1); cp.addedSemi = false; }
    editCard(cp.k, cur0.slice(0, cp.start) + v + after);
    cp.end = cp.start + v.length; cp.changed = true;
    const ta = cardEl(cp.k).querySelector('textarea'); ta.setSelectionRange(cp.start, cp.end);
  }
  function changed(skipField){ draw(skipField); lastColour = cur(); writeColour(fmtColor(cur(), cp.fmt)); }
  function closePicker(keep){
    if (!root || $('#cp').hidden) return;
    const custom = cp.custom;
    if (!keep && cp.changed) { if (custom) custom.onCancel(); else writeColour(cp.orig || ''); }
    $('#cp').hidden = true; cp.custom = null;
    if (custom) { render(); renderAdv(); }
  }
  function wirePicker(){
    const drag = (el, fn) => el.addEventListener('pointerdown', (e) => {
      e.preventDefault(); el.setPointerCapture(e.pointerId);
      const mv = (ev) => { const r = el.getBoundingClientRect(); fn(clamp((ev.clientX - r.left) / r.width), clamp((ev.clientY - r.top) / r.height)); };
      const up = () => { el.removeEventListener('pointermove', mv); el.removeEventListener('pointerup', up); };
      el.addEventListener('pointermove', mv); el.addEventListener('pointerup', up); mv(e);
    });
    drag($('#sv'), (x, y) => { cp.s = x; cp.v = 1 - y; changed(); });
    drag($('#hue'), (x) => { cp.h = x * 360; changed(); });
    drag($('#alpha'), (x) => { cp.a = Math.round(x * 100) / 100; changed(); });
    $('#val').addEventListener('input', () => { const v = $('#val').value, c = parseColor(v); if (c) { cp.fmt = /^rgb/i.test(v.trim()) ? 'rgb' : 'hex'; setFrom(c); changed(true); } });
    $('#val').addEventListener('keydown', (e) => { if (e.key === 'Enter') closePicker(true); });
    $('#fmt').addEventListener('click', (e) => { const b = e.target.closest('[data-f]'); if (b) { cp.fmt = b.dataset.f; changed(); } });
    $('#vpal').addEventListener('click', (e) => {
      const b = e.target.closest('[data-vname]'); if (!b) return;
      const ref = `var(${b.dataset.vname})`;
      writeColour(ref); cp.changed = true; closePicker(true);
      toast(`Using ${ref}: if that variable changes, this follows.`);
    });
    $('#pal').addEventListener('click', (e) => { const b = e.target.closest('[data-v]'); if (b) { const c = parseColor(b.dataset.v); if (c) { setFrom(c); changed(); } } });
    $('#copy').addEventListener('click', () => copyText(fmtColor(cur(), cp.fmt)));
    $('#cancel').addEventListener('click', () => closePicker(false));
    $('#done').addEventListener('click', () => { if (!cp.changed) changed(); closePicker(true); });
    root.addEventListener('pointerdown', (e) => { const p = e.composedPath(); if ($('#cp').hidden || p.includes($('#cp')) || p.includes($('#ac')) || e.target.closest('[data-var]') || e.target.closest('[data-onlyhere]') || e.target.closest('[data-qshc]') || e.target.closest('.gsw') || e.target.closest('[data-ins]') || e.target.closest('[data-qcolor]')) return; closePicker(true); });
    document.addEventListener('pointerdown', (e) => { if (host && !e.composedPath().includes(host)) closePicker(true); });
    root.querySelector('.body').addEventListener('scroll', placePicker, { passive: true });
  }

  function copyText(t, msg){
    const ok = () => toast(msg || `Copied ${t}. Paste it anywhere with Ctrl+V.`);
    const fb = () => {
      const x = document.createElement('textarea'); x.value = t; x.style.cssText = 'position:fixed;top:0;left:0;opacity:0';
      document.body.appendChild(x); x.select(); let done = false; try { done = document.execCommand('copy'); } catch (e) {} x.remove();
      done ? ok() : toast('Copying was blocked by the browser.');
    };
    if (navigator.clipboard && window.isSecureContext) navigator.clipboard.writeText(t).then(ok, fb); else fb();
  }
  let tt;
  function toast(msg){ if (!root) return; const el = $('#toast'); el.textContent = msg; el.hidden = false; clearTimeout(tt); tt = setTimeout(() => { el.hidden = true; }, 4500); }
  addEventListener('resize', () => { placeAll(); });

  // sd-core.js loads this file and opens the panel (safe mode and the header icon are handled there)
  window.SDT = { toggle: () => (open ? doClose() : doOpen()), open: doOpen, close: doClose, select: (el) => open && select(el), heal: () => heal(true) };
})();
