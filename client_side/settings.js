// settings.js
(function () {
  "use strict";
  const KEY = "settings";
  const MODES = ["nice", "raw", "ask"];
  const providers = { chatgpt: "ChatGPT", deepseek: "DeepSeek", perplexity: "Perplexity" };
  const icons = { chatgpt: "chatgpt.png", deepseek: "deepseek-color.svg", perplexity: "perplexity.png" };
  const origins = {
    chatgpt: "https://chatgpt.com",
    deepseek: "https://chat.deepseek.com",
    perplexity: "https://www.perplexity.ai",
  };
  const PREFIX = "According to NICE guidelines, what is the answer for the following :\n\n";
  const defaults = {
    mode: "nice",
    order: ["perplexity", "chatgpt", "deepseek"],
    enabled: ["chatgpt", "deepseek", "perplexity"],
    popup: true,
    background: false,
    chatgptUrl: origins.chatgpt + "/",
    disabledSites: [],
    prompts: [],
  };

  function chatgptTarget(raw) {
    if (typeof raw !== "string") return null;
    const value = raw.trim();
    // Only accept direct links. Reject credentials, redirects, parameters and
    // dot segments before the URL parser can silently normalize them away.
    if (!/^https:\/\/chatgpt\.com(?:\/[a-zA-Z0-9_/-]*)?$/.test(value)) return null;
    const path = new URL(value).pathname.replace(/\/$/, "") || "/";
    let kind;
    if (path === "/") kind = "home";
    else if (/^\/g\/g-p-[A-Za-z0-9_-]+\/project$/.test(path)) kind = "project";
    else if (/^\/g\/g-(?!p-)[A-Za-z0-9][\w-]*$/.test(path)) kind = "gpt";
    else if (/^(?:\/g\/g-[A-Za-z0-9][\w-]*)?\/c\/[A-Za-z0-9][\w-]*$/.test(path)) kind = "chat";
    else return null;
    return { url: origins.chatgpt + path, kind };
  }

  function normalize(raw) {
    const out = structuredClone(defaults);
    if (!raw || typeof raw !== "object") return out;
    const ids = Object.keys(providers);
    if (MODES.includes(raw.mode)) out.mode = raw.mode;
    if (Array.isArray(raw.order)) {
      out.order = [...new Set([...raw.order.filter((id) => ids.includes(id)), ...ids])];
    }
    if (Array.isArray(raw.enabled)) {
      const en = [...new Set(raw.enabled.filter((id) => ids.includes(id)))];
      if (en.length) out.enabled = en;
    }
    out.popup = raw.popup !== false;
    out.background = raw.background === true;
    // Only a missing preference means a regular new chat. A damaged value
    // must never send a project selection to a different destination.
    if (Object.hasOwn(raw, "chatgptUrl")) out.chatgptUrl = chatgptTarget(raw.chatgptUrl)?.url ?? "";
    if (Array.isArray(raw.disabledSites)) {
      out.disabledSites = [
        ...new Set(raw.disabledSites.map((s) => String(s).trim().toLowerCase()).filter(Boolean)),
      ];
    }
    if (Array.isArray(raw.prompts)) {
      const taken = new Set([...ids, ...MODES]);
      out.prompts = raw.prompts
        .filter((p) => typeof p?.text === "string" && p.text.trim())
        .map((p, i) => {
          let id = typeof p.id === "string" ? p.id.trim() : "";
          if (!/^[\w-]{1,80}$/.test(id) || taken.has(id)) id = crypto.randomUUID();
          taken.add(id);
          return {
            id,
            name: (String(p.name || "").trim() || "Prompt " + (i + 1)).slice(0, 60),
            text: String(p.text || "").slice(0, 2000),
          };
        });
    }
    return out;
  }

  async function load() {
    const data = await chrome.storage.local.get(KEY);
    return normalize(data[KEY]);
  }

  async function save(settings) {
    const s = normalize(settings);
    await chrome.storage.local.set({ [KEY]: s });
    return s;
  }

  function choices(settings) {
    return [
      { id: "nice", name: "NICE + selection" },
      { id: "raw", name: "Selection only" },
      ...settings.prompts,
    ];
  }

  function format(settings, selection, choice) {
    const s = normalize(settings || {});
    const sel = selection == null ? "" : String(selection);
    if (s.mode !== "ask") {
      return s.mode === "nice" ? PREFIX + sel : sel;
    }
    if (choice === "nice") return PREFIX + sel;
    if (choice === "raw") return sel;
    const p = s.prompts.find((x) => x.id === choice);
    if (!p) throw new Error("Unknown prompt");
    return p.text + "\n\n" + sel;
  }

  globalThis.SelectionSettings = {
    defaults,
    normalize,
    load,
    save,
    format,
    choices,
    chatgptTarget,
    providers,
    icons,
    origins,
  };
})();
