/* Style Deck core: small, runs on every page.
 *  - safe mode: add ?safe to a page's address to see it without your CSS (?sdsafe still works too)
 *  - puts the rules marked "inside #host" into that sealed box (shadow root), and keeps them there when the page redraws
 *  - loads the side panel (sd-panel.js) only when you open it */
(() => {
  if (window.SDCORE) return;
  const boot = window.SD_BOOT || {};
  const SAFE = /[?&](sd)?safe(=[^&]*)?(&|$)/.test(location.search);
  let paused = false; // the open panel shows your draft instead

  /* ---------- safe mode ---------- */
  function safeMode(){
    document.querySelectorAll('#sd-css, #sd-css-black, link[href*="/plugins/custom.css/style"]').forEach((l) => { l.media = 'not all'; });
    if (document.getElementById('sd-safe')) return;
    const b = document.createElement('div'); b.id = 'sd-safe';
    b.style.cssText = 'position:fixed;left:12px;bottom:12px;z-index:2147483001;background:#1d1d1d;color:#fff;font:600 13px/1.4 system-ui,sans-serif;padding:8px 12px;border-radius:9px;box-shadow:0 6px 18px rgba(0,0,0,.35)';
    b.innerHTML = 'Safe mode: your CSS is off on this page. <a style="color:#9db5ea;margin-left:6px" href="' + location.pathname + '">Leave safe mode</a>';
    document.body.appendChild(b);
  }

  /* ---------- rules that go inside sealed boxes ---------- */
  function inside(){
    if (SAFE || !boot.inside) return;
    Object.keys(boot.inside).forEach((hs) => {
      let hosts = []; try { hosts = document.querySelectorAll(hs); } catch (e) { return; }
      hosts.forEach((h) => {
        if (!h.shadowRoot) return;
        let st = h.shadowRoot.querySelector('style[data-sd-inside]');
        if (paused) { if (st) st.remove(); return; }
        if (!st) { st = document.createElement('style'); st.setAttribute('data-sd-inside', ''); }
        if (st.textContent !== boot.inside[hs]) st.textContent = boot.inside[hs];
        if (st !== h.shadowRoot.lastElementChild) h.shadowRoot.appendChild(st); // keep it last, so it wins
      });
    });
  }

  /* ---------- your CSS always loads last ----------
     When two rules are equally strong, the one loaded last wins. Unraid puts Style Deck's <link> near the end of <head>,
     but plugin pages often load their own CSS later, in the page body. So move ours to the very end of the page, and
     again if the page adds more CSS afterwards. (The open panel's live copy sits right after it, so it moves too.) */
  let moving = false;
  function loadLast(){
    if (moving || !document.body) return;
    const mine = ['sd-css', 'sd-css-black', 'sdt-live'].map((id) => document.getElementById(id)).filter(Boolean);
    if (!mine.length) return;
    const all = [...document.querySelectorAll('link[rel="stylesheet"], style')].filter((n) => !n.closest('#sdt-host') && n.getRootNode() === document);
    const lastOther = all.filter((n) => !mine.includes(n)).pop();
    if (!lastOther || (lastOther.compareDocumentPosition(mine[0]) & Node.DOCUMENT_POSITION_FOLLOWING)) return; // already after everything
    moving = true;
    mine.forEach((n) => document.body.appendChild(n));
    moving = false;
  }

  /* ---------- the panel, loaded on first use ---------- */
  let loading = null;
  function withPanel(fn){
    if (window.SDT) { fn(); return; }
    if (!loading) {
      loading = new Promise((res, rej) => { const s = document.createElement('script'); s.src = boot.panel; s.onload = res; s.onerror = rej; document.head.appendChild(s); });
    }
    loading.then(() => window.SDT && fn()).catch(() => alert('Style Deck could not load its panel. Reload the page and try again.'));
  }

  window.SDCORE = {
    safe: SAFE,
    toggle: () => withPanel(() => window.SDT.toggle()),
    open: () => withPanel(() => window.SDT.open()),
    pauseInside: (p) => { paused = !!p; inside(); },
  };

  const start = () => {
    if (SAFE) safeMode();
    inside();
    setInterval(inside, 1500); // pages like Backup Check redraw their box
    loadLast();
    addEventListener('load', loadLast);
    // pages that add CSS later (for example when a dialog opens): keep ours last
    let t = null;
    new MutationObserver((list) => {
      if (moving) return;
      if (list.some((m) => [...m.addedNodes].some((n) => n.nodeName === 'LINK' || n.nodeName === 'STYLE'))) { clearTimeout(t); t = setTimeout(loadLast, 50); }
    }).observe(document.documentElement, { childList: true, subtree: true });
    let open = null; try { open = sessionStorage.getItem('sd-open'); } catch (e) {}
    if (open) window.SDCORE.open(); // the panel was open on the previous page
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();
