(() => {
  const S = globalThis.SelectionSettings;
  if (!S || !chrome?.runtime) return;
  const DRAG_MIN = 4;
  let host = null,
    root = null,
    gen = 0,
    snap = null,
    locked = false;
  let anchor = null,
    listeners = false,
    down = null;

  const hostContains = (e) => host && (e.composedPath?.() || []).includes(host);
  const editable = (el) =>
    !!(el?.isContentEditable || el?.closest?.("input,textarea,select,[role=textbox]"));

  const css = new CSSStyleSheet();
  css.replaceSync(`
    .bar{display:flex;flex-wrap:wrap;align-items:center;gap:5px;background:#0e3533;color:#d8f3ef;
      border:1px solid #26625e;border-radius:11px;padding:8px;font:13px/1.35 system-ui,sans-serif;
      box-sizing:border-box;box-shadow:0 6px 18px rgba(0,0,0,.25);max-width:min(390px,100vw - 16px);
      max-height:calc(100vh - 16px);overflow:auto}
    .mode{width:100%;font-size:11px;font-weight:600;letter-spacing:.02em;color:#a6e4df;padding:0 3px 2px}
    button{display:inline-flex;flex:auto;justify-content:center;align-items:center;gap:6px;
      background:#f4fbfa;color:#093a36;overflow-wrap:anywhere;min-width:0;border:0;border-radius:6px;
      padding:7px 9px;font:500 13px system-ui,sans-serif;cursor:pointer}
    button:hover,button:focus-visible{background:#a6e4df;outline:2px solid #55b9b0}
    img{width:18px;height:18px;object-fit:contain}
    .msg{color:#fff;padding:2px 4px}
  `);

  function ensure() {
    if (host) return;
    host = document.createElement("div");
    host.id = "selection-actions";
    host.style.cssText =
      "all:initial!important;position:fixed!important;z-index:2147483647!important;display:block!important;width:max-content!important;top:0!important;left:0!important;";
    const sh = host.attachShadow({ mode: "closed" });
    sh.adoptedStyleSheets = [css];
    root = document.createElement("div");
    root.className = "bar";
    sh.appendChild(root);
    document.documentElement.appendChild(host);
  }

  function place() {
    if (!host || !anchor) return;
    const r = host.getBoundingClientRect(),
      v = { w: innerWidth, h: innerHeight };
    let x = anchor.x + 8,
      y = anchor.y + 12;
    if (x + r.width > v.w - 8) x = v.w - r.width - 8;
    if (y + r.height > v.h - 8) y = Math.min(anchor.y - r.height - 12, v.h - r.height - 8);
    host.style.setProperty("left", Math.max(8, x) + "px", "important");
    host.style.setProperty("top", Math.max(8, y) + "px", "important");
  }
  function watch(on) {
    if (on === listeners) return;
    listeners = on;
    const method = on ? "addEventListener" : "removeEventListener";
    window[method]("scroll", place, true);
    window[method]("resize", place);
  }
  function show() {
    place();
    watch(true);
  }
  function hide() {
    gen++;
    locked = false;
    snap = anchor = down = null;
    host?.remove();
    host = root = null;
    watch(false);
  }

  const btn = (label, icon, fn) => {
    const b = document.createElement("button");
    if (icon) {
      const i = document.createElement("img");
      i.src = icon;
      i.alt = "";
      b.appendChild(i);
    }
    b.appendChild(document.createTextNode(label));
    b.addEventListener("mousedown", (e) => e.preventDefault());
    b.addEventListener("click", (e) => {
      e.stopPropagation();
      if (e.isTrusted && e.detail < 2 && hostContains(e) && !locked) fn();
    });
    return b;
  };

  function render(cfg, provider) {
    ensure();
    root.replaceChildren();
    const m = document.createElement("span");
    m.className = "mode";
    m.textContent = provider
      ? S.providers[provider] + " · Choose a prompt"
      : { nice: "NICE + selection", raw: "Selection only", ask: "Choose each time" }[cfg.mode];
    root.appendChild(m);
    if (provider) {
      for (const p of S.choices(cfg))
        root.appendChild(btn(p.name, null, () => send(cfg, provider, p.id)));
    } else {
      for (const id of cfg.order) {
        if (!cfg.enabled.includes(id)) continue;
        root.appendChild(
          btn(S.providers[id] || id, chrome.runtime.getURL(S.icons[id]), () =>
            cfg.mode === "ask" ? render(cfg, id) : send(cfg, id, cfg.mode)
          )
        );
      }
    }
    show();
  }

  function note(msg, retry) {
    root.replaceChildren();
    const s = document.createElement("span");
    s.className = "msg";
    s.textContent = msg;
    root.appendChild(s);
    if (retry) root.appendChild(btn("Try again", null, retry));
    show();
  }

  // Chrome exposes getRandomValues on HTTP pages where randomUUID is unavailable.
  function actionId() {
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  }

  async function send(cfg, provider, choice) {
    if (locked) return;
    locked = true;
    const current = gen;
    note("Opening " + S.providers[provider] + "…");
    try {
      const res = await chrome.runtime.sendMessage({
        type: "send",
        provider,
        selection: snap.text,
        choice,
        id: actionId(),
        mode: cfg.mode,
      });
      if (current !== gen) return;
      if (res?.state === "blocked") {
        locked = false;
        note(res.reason || "Not sent", () => send(cfg, provider, choice));
      } else if (res?.state === "sent" || res?.state === "opened") hide();
      else note("Check provider tab");
    } catch {
      if (current === gen) note("Check provider tab");
    }
  }

  async function open(e) {
    const my = ++gen;
    const selection = window.getSelection();
    const text = selection?.toString();
    if (
      !text?.trim() ||
      editable(e.target) ||
      editable(selection.anchorNode?.parentElement) ||
      editable(selection.focusNode?.parentElement)
    )
      return;
    const cfg = await S.load().catch(() => null);
    if (my !== gen || !cfg || locked) return;
    if (!cfg.popup || cfg.disabledSites.includes(location.hostname)) return;
    snap = { text };
    anchor = { x: e.clientX, y: e.clientY };
    render(cfg);
  }

  document.addEventListener(
    "mousedown",
    (e) => {
      if (!e.isTrusted || hostContains(e)) return;
      hide();
      down = e.button === 0 && !editable(e.target) ? { x: e.clientX, y: e.clientY } : null;
    },
    true
  );

  document.addEventListener(
    "mouseup",
    (e) => {
      const d = down;
      down = null;
      if (!e.isTrusted || e.button !== 0 || !d || hostContains(e)) return;
      if (Math.hypot(e.clientX - d.x, e.clientY - d.y) < DRAG_MIN) return;
      open(e);
    },
    true
  );

  document.addEventListener(
    "keydown",
    (e) => {
      if (e.key === "Escape") hide();
    },
    true
  );

  chrome.storage.onChanged.addListener((ch, area) => {
    if (area === "local" && ch.settings) hide();
  });
})();
