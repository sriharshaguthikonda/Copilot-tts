// provider.js — SelectionProvider.run({provider,action,text,id}) -> {state,reason}
// Isolated-world, repeat-injectable, classic script. No background messaging.
(() => {
  "use strict";
  const SP = (globalThis.SelectionProvider ||= {});
  if (SP.__loaded) return;
  SP.__loaded = true;

  const CRLF = /\r\n?/g,
    NBSP = /\u00a0/g;
  const norm = (s) =>
    String(s || "")
      .replace(CRLF, "\n")
      .replace(NBSP, " ");
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const q1 = (selector) => document.querySelector(selector);
  const visible = (selector, root = document) => [...root.querySelectorAll(selector)].filter(vis);
  const enabled = (el) =>
    !el.matches(":disabled, [readonly]") && !el.closest('[aria-disabled="true"],[inert]');
  const vis = (el) => {
    if (!el?.isConnected || el.closest('[hidden],[aria-hidden="true"]')) return false;
    if (el.checkVisibility && !el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }))
      return false;
    const cs = getComputedStyle(el);
    if (cs.display === "none" || cs.visibility === "hidden" || +cs.opacity === 0) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  };
  const input = globalThis.PromptQueueInput;
  const readText = (el) => norm(input.getInputCurrentTextQuiet(el));

  // Chromium adds blank lines between <p> blocks in innerText. A solitary
  // <br> is the editable placeholder, not a draft or an extra line.
  const readEditor = (el) => {
    const blocks = [...el.childNodes];
    if (blocks.length && blocks.every((c) => c.nodeName === "P")) {
      return norm(
        blocks
          .map((p) => (p.childNodes.length === 1 && p.firstChild.nodeName === "BR" ? "" : p.innerText))
          .join("\n")
      );
    }
    return readText(el);
  };

  const host = () => location.origin;
  const isChatGPT = () => host() === "https://chatgpt.com";
  const isDeepSeek = () => host() === "https://chat.deepseek.com";
  const isPerplexity = () => host() === "https://www.perplexity.ai";

  const dw = globalThis.driftwatch?.use(globalThis.driftwatch.packs["chatgpt.com"]);
  const stop =
    'button[aria-label^="Stop" i], [role=button][aria-label^="Stop" i], [data-testid=stop-button]';
  const cgEditor = () => {
    const form = dw.resolve("composerForm", document);
    const editor = dw.resolve("composer", document);
    if (!form.ok || !editor.ok || !vis(editor.el) || !enabled(editor.el))
      return {
        ok: false,
        wait: !editor.el && editor.reason !== "ambiguous",
        reason: "The ChatGPT editor is unavailable.",
      };
    const editors = visible(
      "[data-composer-markdown][contenteditable=true][role=textbox], #prompt-textarea[contenteditable=true]"
    );
    if (form.els.length !== 1 || editors.length !== 1 || !form.el.contains(editor.el))
      return { ok: false, reason: "Could not identify a single ChatGPT editor." };
    return { ok: true, el: editor.el, form: form.el };
  };
  const cgSend = (form) => {
    const r = dw.resolve("sendButton", document, { state: "composing" });
    const buttons = visible(
      'button[aria-label="Send"][type=submit], button[data-testid=send-button]',
      form
    );
    return r.ok && buttons.length === 1 && r.el === buttons[0] && enabled(r.el) && r.el.form === form
      ? r.el
      : null;
  };
  const cgStop = () => {
    const r = dw.resolve("stopButton", document, { state: "streaming" });
    return (r.ok && vis(r.el)) || visible(stop).length > 0;
  };
  const cgHistory = () =>
    !!q1(
      "[data-message-author-role=user],[data-message-author-role=assistant]," +
        '[data-content-search-unit-key$=":user"],[data-content-search-unit-key$=":assistant"]'
    );
  const userSelector = '[data-message-author-role=user],[data-content-search-unit-key$=":user"]';
  // Some layouts put both markers on nested elements in a single turn.
  const cgUserNodes = () =>
    [...document.querySelectorAll(userSelector)].filter((el) => !el.querySelector(userSelector));
  const turnKey = (el) =>
    el.closest("[data-message-id]")?.dataset.messageId ||
    el.closest("[data-content-search-unit-key]")?.dataset.contentSearchUnitKey ||
    el;
  const cgEcho = (text, previousKeys) => {
    // Loading older messages can increase the count and replace DOM nodes.
    // Confirm only a new user turn after the last one we saw before entry.
    const turns = cgUserNodes();
    const keys = turns.map(turnKey);
    const last = previousKeys.length ? keys.lastIndexOf(previousKeys.at(-1)) : -1;
    if (previousKeys.length && last === -1) return false;
    return turns.some((el, i) =>
      i > last && !previousKeys.includes(keys[i]) && vis(el) && readText(el) === norm(text)
    );
  };

  // ---------- DeepSeek ----------
  const dsEditor = () => {
    const editors = visible("textarea#chat-input,textarea.ds-scroll-area");
    if (editors.length !== 1 || !enabled(editors[0]))
      return {
        ok: false,
        wait: editors.length === 0,
        reason: "Could not identify a single DeepSeek editor.",
      };
    const el = editors[0];
    return { ok: true, el, form: el.closest("form") || el.parentElement };
  };
  const dsSend = (form) => {
    // Some versions place the icon outside the immediate textarea wrapper.
    let root = form;
    for (
      let depth = 0;
      root && root !== document.body && depth < 6;
      depth++, root = root.parentElement
    ) {
      const cands = visible("button,[role=button]", root).filter((b) => {
        if (b.closest("form") !== form.closest("form")) return false;
        const label = (b.getAttribute("aria-label") || b.textContent || "").trim();
        return (
          /^send(?: message)?$/i.test(label) ||
          (b.matches(".ds-icon-button") && b.querySelector('svg path[d^="M8.3125 0.981587"]'))
        );
      });
      if (cands.length)
        return cands.length === 1 && enabled(cands[0]) && !cands[0].matches(".ds-icon-button--disabled")
          ? cands[0]
          : null;
      if (root.matches("form,main,[role=main]")) break;
    }
    return null;
  };
  const dsStop = () =>
    visible(stop + ', .ds-stop-button, :is(button,[role=button]):has(svg path[d^="M2 4.88"])').length >
    0;
  const dsHistory = () => !!q1(".ds-message");
  const dsEcho = (text) => {
    const want = norm(text);
    return [...document.querySelectorAll(".ds-message:not(:has(.ds-markdown))")]
      .filter(vis)
      .some((el) => readText(el) === want);
  };

  // ---------- Perplexity ----------
  const onSearch = () => isPerplexity() && /^\/search(?:\/|$)/.test(location.pathname);
  const pxQuery = (text) =>
    onSearch() &&
    visible(
      'input[type=search],textarea[name=q],input[name=q],[contenteditable=true][role=textbox],main h1,[data-testid="query-text"]'
    ).some((el) => readText(el) === norm(text));

  const attachmentPresent = () =>
    !!q1(
      '.ds-attachment,[data-testid="file-thumbnail"],[data-testid="attachment"],[data-testid^="attachment-"],[aria-label*="Remove file" i],[aria-label*="Remove attachment" i]'
    ) || [...document.querySelectorAll("input[type=file]")].some((el) => el.files.length > 0);

  const historyPresent = () => (isChatGPT() ? cgHistory() : dsHistory());
  const streaming = () => (isChatGPT() ? cgStop() : dsStop());
  const chatEditor = () => (isChatGPT() ? cgEditor() : dsEditor());
  const atDestination = (target) =>
    location.href === (isChatGPT() ? target?.url : location.origin + "/");
  const checkEditor = (target) => {
    if (!atDestination(target)) return { ok: false, reason: "The chat destination changed." };
    const continuing = isChatGPT() && target.kind === "chat";
    if (streaming() || (!continuing && historyPresent()))
      return { ok: false, reason: "A conversation is already in progress." };
    if (continuing && (!cgUserNodes().some(vis) || visible('[data-testid="thread-loading"]').length))
      return { ok: false, wait: true, reason: "The saved conversation has not loaded." };
    if (attachmentPresent()) return { ok: false, reason: "The chat contains an attachment." };
    const ed = chatEditor();
    if (!ed.ok) return ed;
    if (readEditor(ed.el) !== "") return { ok: false, reason: "A draft is already in the editor." };
    return ed;
  };

  const boundedPoll = async (fn, ms) => {
    const t0 = Date.now();
    for (;;) {
      const v = fn();
      if (v) return v;
      if (Date.now() - t0 >= ms) return null;
      await sleep(100);
    }
  };

  const runSend = async (text, target) => {
    const pre = checkEditor(target);
    if (!pre.ok) return { state: "blocked", reason: pre.reason };
    const editor = pre.el;
    if (!input?.setTextInInput || !text.trim())
      return { state: "blocked", reason: "No usable text or input helper." };
    if (editor.isContentEditable && text.endsWith("\n"))
      return {
        state: "blocked",
        reason: "Reselect without the final line break. This editor can treat it as Send.",
      };

    // Focusing can restore a saved draft or remount the editor.
    editor.focus({ preventScroll: true });
    await sleep(0);
    const focused = checkEditor(target);
    if (!focused.ok || focused.el !== editor || focused.form !== pre.form)
      return { state: "blocked", reason: focused.reason || "The editor changed before insertion." };
    const want = norm(text);
    const previous = isChatGPT() ? cgUserNodes() : [];
    const previousKeys = previous.map(turnKey);
    const continuing = target?.kind === "chat";
    const historyChanged = () => {
      if (!continuing) return historyPresent();
      const current = cgUserNodes();
      return current.length !== previous.length || current.some((el, i) => el !== previous[i]);
    };
    input.setTextInInput(editor, text);
    await sleep(0);

    const deadline = Date.now() + 5000;
    while (true) {
      // An editor can submit on input. Once it clears or navigation starts,
      // only watch for the new user message. Never click again.
      if (!atDestination(target) || !editor.isConnected || historyChanged() || streaming() || !readEditor(editor))
        break;
      const current = chatEditor();
      if (!current.ok || current.el !== editor || current.form !== pre.form || attachmentPresent())
        break;
      if (readEditor(editor) !== want)
        return { state: "blocked", reason: "The text changed. Check the draft before sending." };
      const button = isChatGPT() ? cgSend(pre.form) : dsSend(pre.form);
      if (button) {
        button.click();
        break;
      }
      if (Date.now() >= deadline)
        return {
          state: "blocked",
          reason: "No enabled Send button. Check the draft in the provider tab.",
        };
      await sleep(100);
    }

    const got = await boundedPoll(() => {
      if (continuing && !atDestination(target)) return false;
      return isChatGPT() ? cgEcho(text, previousKeys) : dsEcho(text);
    }, 6500);
    if (got) return { state: "sent", reason: "A matching user message appeared." };
    const cleared = editor.isConnected && !readEditor(editor);
    return {
      state: "unknown",
      reason: cleared
        ? "The editor cleared without a matching message. Check the tab before trying again."
        : "No matching message appeared. Check the tab before trying again.",
    };
  };

  SP.run = async ({ provider, action, text, target } = {}) => {
    try {
      if (provider === "perplexity" && action === "verify") {
        const got = await boundedPoll(() => pxQuery(text), 4500);
        return got
          ? { state: "opened", reason: "The search page shows your query." }
          : { state: "unknown", reason: "Could not confirm the search query." };
      }
      if (!(provider === "chatgpt" && isChatGPT()) && !(provider === "deepseek" && isDeepSeek()))
        return { state: "blocked", reason: "The provider tab changed." };
      if (action === "probe") {
        const check = checkEditor(target);
        return check.ok
          ? { state: "ready", reason: "" }
          : { state: "blocked", wait: !!check.wait, reason: check.reason };
      }
      if (action === "send" && !SP.busy) {
        SP.busy = true;
        try {
          return await runSend(text, target);
        } finally {
          SP.busy = false;
        }
      }
      return { state: "blocked", reason: "The editor is busy." };
    } catch {
      return { state: "unknown", reason: "The page changed. Check the provider tab." };
    }
  };
})();
