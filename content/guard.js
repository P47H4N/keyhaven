// SecureVault clickjacking guard (classic script, loaded before content.js in the same world).
// Answers two questions before anything is filled:
//   1. Is this field really visible to the user?  (not hidden through a parent's opacity,
//      visibility, clip-path, a zero-size box, or pushed off-screen)
//   2. Is it on top?  (no transparent overlay or other element covering it)
// and one about our own dropdown: was the click really on our UI, while it was fully visible?
// Defends against the DOM-based extension clickjacking shown at DEF CON 33 (2025).
// Also loaded by tools/preview/attacks.html to test it against those tricks.
(() => {
  if (globalThis.__svGuard) return;

  const MIN_OPACITY = 0.6;   // a parent fading the field below this counts as hidden
  const MIN_SIZE = 4;        // px; smaller fields are treated as invisible
  const MIN_SHOWN_MS = 350;  // our dropdown must be on screen this long before a click counts

  const parentOf = (n) => n.parentElement || (n.getRootNode?.() instanceof ShadowRoot ? n.getRootNode().host : null);

  function hasOpacityFilter(cs) {
    const m = /opacity\(\s*([\d.]+)(%?)\s*\)/.exec(cs.filter || '');
    if (!m) return false;
    const v = Number(m[1]) / (m[2] ? 100 : 1);
    return v < MIN_OPACITY;
  }

  /** Visible through the whole ancestor chain (opacity multiplies down the tree). */
  function visibleChain(el) {
    let alpha = 1;
    for (let n = el; n && n.nodeType === 1; n = parentOf(n)) {
      const cs = getComputedStyle(n);
      if (cs.display === 'none' || cs.visibility === 'hidden' || cs.visibility === 'collapse') return false;
      alpha *= Number(cs.opacity);
      if (alpha < MIN_OPACITY || hasOpacityFilter(cs)) return false;
      if (cs.clipPath && cs.clipPath !== 'none') return false;
      if (cs.clip && cs.clip !== 'auto') return false;
    }
    return true;
  }

  function inViewport(r) {
    return r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth;
  }

  /** elementFromPoint that also looks inside open shadow roots. */
  function deepHit(x, y) {
    let e = document.elementFromPoint(x, y);
    while (e?.shadowRoot) {
      const inner = e.shadowRoot.elementFromPoint(x, y);
      if (!inner || inner === e) break;
      e = inner;
    }
    return e;
  }

  const covers = (hit, el) => hit === el || el.contains(hit) || (hit instanceof HTMLLabelElement && hit.control === el);

  /** Nothing else is drawn on top of the field (checked at a few points across it). */
  function onTop(el) {
    const r = el.getBoundingClientRect();
    if (!inViewport(r)) return false;
    const y = Math.min(Math.max(r.top + r.height / 2, 1), innerHeight - 1);
    const xs = [r.left + r.width / 2, r.left + Math.min(8, r.width / 4), r.right - Math.min(8, r.width / 4)];
    return xs.some((x) => {
      const hit = deepHit(Math.min(Math.max(x, 1), innerWidth - 1), y);
      return hit && covers(hit, el);
    });
  }

  /** Big enough, visible through every parent. Used for every field a fill writes to. */
  function isReallyVisible(el) {
    if (!el?.isConnected) return false;
    const r = el.getBoundingClientRect();
    if (r.width < MIN_SIZE || r.height < MIN_SIZE) return false;
    // Far off-screen (left: -9999px) is a classic hiding trick; scrolled-away fields are fine.
    if (r.right < -50 || r.left > Math.max(innerWidth, document.documentElement.scrollWidth) + 50) return false;
    return visibleChain(el);
  }

  /** The field the user is filling: visible and not covered by anything. */
  function canFillAnchor(el) {
    return isReallyVisible(el) && onTop(el);
  }

  /**
   * Was this click on our own UI genuine? `host` is our <securevault-ui> element,
   * `shownAt` the time the dropdown appeared.
   */
  function genuineClick(e, host, shownAt, now = performance.now()) {
    if (!e.isTrusted) return false;
    if (now - shownAt < MIN_SHOWN_MS) return false;
    if (!visibleChain(host)) return false;
    // Keyboard activation (Enter/Space) has no pointer position; it can't be overlaid.
    if (e.detail === 0 && e.clientX === 0 && e.clientY === 0) return true;
    const hit = document.elementFromPoint(e.clientX, e.clientY);
    return hit === host;
  }

  /**
   * Inside an iframe the page around the frame is out of reach: it could make the whole frame
   * transparent or lay something over it. IntersectionObserver v2 (trackVisibility) asks the
   * browser itself whether the element is drawn unobscured, through every parent frame.
   * Resolves false when the browser cannot tell (no v2 support, e.g. Firefox) or it is hidden.
   */
  function frameVisible(el, timeoutMs = 600) {
    return new Promise((resolve) => {
      let done = false;
      const finish = (v) => { if (!done) { done = true; io?.disconnect(); clearTimeout(timer); resolve(v); } };
      let io = null;
      try {
        io = new IntersectionObserver((entries) => {
          const e = entries[entries.length - 1];
          if (typeof e.isVisible !== 'boolean') return finish(false);
          if (e.isVisible) finish(true);
        }, { trackVisibility: true, delay: 100, threshold: [0.5] });
        io.observe(el);
      } catch {
        finish(false);
        return;
      }
      const timer = setTimeout(() => finish(false), timeoutMs);
    });
  }

  globalThis.__svGuard = { isReallyVisible, canFillAnchor, onTop, visibleChain, genuineClick, frameVisible, MIN_SHOWN_MS };
})();
