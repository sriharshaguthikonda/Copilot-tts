// options.js
(function () {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const SS = globalThis.SelectionSettings;
  const SAMPLE = "How does regular exercise affect sleep?";
  let s,
    editing = null,
    statusTimer;

  function el(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
  }

  function setStatus(msg) {
    $("status").textContent = msg;
    clearTimeout(statusTimer);
    statusTimer = setTimeout(() => {
      $("status").textContent = "";
    }, 3000);
  }

  function renderSample() {
    const pre = $("sample"),
      sel = $("askChoice");
    let choice;
    if (s.mode === "ask") {
      const previous = sel.value;
      sel.hidden = false;
      sel.textContent = "";
      for (const { id, name } of SS.choices(s)) sel.add(new Option(name, id));
      sel.value = previous;
      if (sel.selectedIndex < 0) sel.value = "nice";
      choice = sel.value;
    } else sel.hidden = true;
    pre.textContent = SS.format(s, SAMPLE, choice);
  }

  function renderPrompts() {
    $("promptsCard").hidden = s.mode !== "ask";
    const list = $("promptList");
    list.textContent = "";
    s.prompts.forEach((p, i) => {
      const li = el("li");
      li.appendChild(el("span", "pname", p.name));
      li.appendChild(el("span", "ptext", p.text));
      const eb = el("button", "btn tiny", "Edit");
      eb.type = "button";
      eb.setAttribute("aria-label", "Edit prompt " + p.name);
      eb.addEventListener("click", () => {
        editing = p.id;
        $("pName").value = p.name;
        $("pText").value = p.text;
        $("pAdd").textContent = "Save prompt";
        $("pCancel").hidden = false;
        $("pName").focus();
      });
      const db = el("button", "btn tiny danger", "Delete");
      db.type = "button";
      db.setAttribute("aria-label", "Delete prompt " + p.name);
      db.addEventListener("click", () => {
        s.prompts.splice(i, 1);
        if (editing === p.id) resetPromptForm();
        renderAll();
      });
      const w = el("span", "pbtns");
      w.append(eb, db);
      li.appendChild(w);
      list.appendChild(li);
    });
  }

  function resetPromptForm() {
    editing = null;
    $("promptForm").reset();
    $("pAdd").textContent = "Add prompt";
    $("pCancel").hidden = true;
  }

  function renderProviders() {
    const list = $("provList");
    list.textContent = "";
    s.order.forEach((id, i) => {
      const li = el("li", "prow");
      const cb = el("input");
      cb.type = "checkbox";
      cb.checked = s.enabled.includes(id);
      cb.setAttribute("aria-label", "Enable " + SS.providers[id]);
      cb.addEventListener("change", () => {
        if (!cb.checked && s.enabled.length <= 1) {
          cb.checked = true;
          setStatus("Keep at least one provider enabled.");
          return;
        }
        s.enabled = cb.checked ? [...s.enabled, id] : s.enabled.filter((x) => x !== id);
      });
      const lab = el("label", "plabel");
      const logo = el("img");
      logo.src = SS.icons[id];
      logo.alt = "";
      logo.width = logo.height = 20;
      lab.append(cb, logo, el("span", null, SS.providers[id]));
      const up = el("button", "btn tiny", "\u25B2");
      up.type = "button";
      up.disabled = i === 0;
      up.setAttribute("aria-label", "Move " + SS.providers[id] + " up");
      const dn = el("button", "btn tiny", "\u25BC");
      dn.type = "button";
      dn.disabled = i === s.order.length - 1;
      dn.setAttribute("aria-label", "Move " + SS.providers[id] + " down");
      const mv = (d) => {
        const j = i + d;
        [s.order[i], s.order[j]] = [s.order[j], s.order[i]];
        renderProviders();
        list.children[j].querySelector("button:enabled").focus();
      };
      up.addEventListener("click", () => mv(-1));
      dn.addEventListener("click", () => mv(1));
      li.append(lab, up, dn);
      list.appendChild(li);
    });
  }

  function renderSites() {
    const list = $("siteList");
    list.textContent = "";
    s.disabledSites.forEach((h, i) => {
      const li = el("li");
      li.appendChild(el("span", "shost", h));
      const b = el("button", "btn tiny danger", "Remove");
      b.type = "button";
      b.setAttribute("aria-label", "Remove " + h);
      b.addEventListener("click", () => {
        s.disabledSites.splice(i, 1);
        renderSites();
      });
      li.appendChild(b);
      list.appendChild(li);
    });
  }

  function renderAll() {
    renderPrompts();
    renderProviders();
    renderSites();
    renderSample();
  }

  function renderChatgpt() {
    const input = $("chatgptUrl");
    const target = SS.chatgptTarget(input.value);
    input.setAttribute("aria-invalid", String(!target));
    $("chatgptInfo").classList.toggle("invalid", !target);
    $("chatgptInfo").textContent = target ? {
      home: "Each selection starts a regular new chat.",
      project: "Each selection starts a new chat in this project.",
      gpt: "Each selection starts a new chat with this custom GPT.",
      chat: "Each selection adds a message to this existing conversation.",
    }[target.kind] : "Use a direct https://chatgpt.com/ link without parameters or a fragment.";
    return target;
  }

  function bind() {
    $("chatgptUrl").addEventListener("input", renderChatgpt);
    $("newChat").addEventListener("click", () => {
      $("chatgptUrl").value = SS.defaults.chatgptUrl;
      renderChatgpt();
    });
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== "local" || !changes.settings) return;
      const next = SS.normalize(changes.settings.newValue).chatgptUrl;
      if (s.chatgptUrl === next) return;
      // Keep changes made from the toolbar when saving unrelated options.
      if ($("chatgptUrl").value === s.chatgptUrl) {
        $("chatgptUrl").value = next;
        renderChatgpt();
      }
      s.chatgptUrl = next;
    });
    document.querySelectorAll('input[name="mode"]').forEach((r) =>
      r.addEventListener("change", () => {
        s.mode = r.value;
        renderAll();
      })
    );
    $("askChoice").addEventListener("change", renderSample);
    $("promptForm").addEventListener("submit", (e) => {
      e.preventDefault();
      const name = $("pName").value.trim(),
        text = $("pText").value.trim();
      if (!name || !text) return;
      const id = editing || crypto.randomUUID();
      if (editing)
        Object.assign(
          s.prompts.find((x) => x.id === id),
          { name, text }
        );
      else s.prompts.push({ id, name, text });
      resetPromptForm();
      renderAll();
      $("askChoice").value = id;
      renderSample();
    });
    $("pCancel").addEventListener("click", resetPromptForm);
    $("popupOn").addEventListener("change", (e) => {
      s.popup = e.target.checked;
    });
    $("background").addEventListener("change", (e) => {
      s.background = e.target.checked;
    });
    const addSite = () => {
      const input = $("siteInput").value.trim();
      let v;
      try {
        const url = new URL(/^https?:\/\//i.test(input) ? input : "https://" + input);
        if (url.username || url.password || url.hostname.includes("*")) throw new Error();
        v = url.hostname;
      } catch {
        setStatus("Enter a valid hostname.");
        return;
      }
      if (!s.disabledSites.includes(v)) s.disabledSites.push(v);
      $("siteInput").value = "";
      renderSites();
    };
    $("siteAdd").addEventListener("click", addSite);
    $("siteInput").addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        addSite();
      }
    });
    $("save").addEventListener("click", async () => {
      const destination = renderChatgpt();
      if (!destination) {
        setStatus("Check the ChatGPT link.");
        $("chatgptUrl").focus();
        return;
      }
      if (s.mode === "ask" && ($("pName").value || $("pText").value)) {
        $("promptForm").requestSubmit();
        if ($("pName").value || $("pText").value) return;
      }
      if ($("siteInput").value.trim()) {
        addSite();
        if ($("siteInput").value) return;
      }
      const btn = $("save");
      btn.disabled = true;
      try {
        s.chatgptUrl = destination.url;
        $("chatgptUrl").value = destination.url;
        await SS.save(s);
        setStatus("Saved");
      } catch {
        setStatus("Save failed.");
      }
      btn.disabled = false;
    });
  }

  function applyState() {
    const r = document.querySelector('input[name="mode"][value="' + s.mode + '"]');
    if (r) r.checked = true;
    $("popupOn").checked = s.popup;
    $("background").checked = s.background;
    $("chatgptUrl").value = s.chatgptUrl;
    renderChatgpt();
  }

  async function init() {
    try {
      s = await SS.load();
    } catch {
      $("status").textContent = "Unable to load settings.";
      $("save").disabled = true;
      return;
    }
    applyState();
    renderAll();
    bind();
  }
  document.addEventListener("DOMContentLoaded", init);
})();
