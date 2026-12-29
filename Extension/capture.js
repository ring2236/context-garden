// One isolated controller per document, one authorization per conversation.
(() => {
  if (globalThis.contextGardenController === chrome.runtime.id) return;
  globalThis.contextGardenController = chrome.runtime.id;
  const { idFor, storageKey } = GardenLink;
  const current = () => idFor(location.href);
  const moving = "正在切换对话，消息加载完就可以继续。";
  let page = null;
  const hash = async (t) =>
    Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(t))), (n) =>
      n.toString(16).padStart(2, "0"),
    ).join("");

  // Treat the accessibility headings as boundaries. A current ChatGPT
  // layout renders one h4.sr-only before each turn, without data-turn or
  // data-message-author-role. Its generated heading need not have text.
  const skip = 'aside,nav,[hidden],[aria-hidden="true"],[inert],template,[role="dialog"]';
  const author = "[data-message-author-role]";
  const turn = 'article,section,[data-turn-id],[data-testid^="conversation-turn-"]';
  const labels = 'h4.sr-only,h5.sr-only,h6.sr-only,[role="heading"].sr-only';
  const content = '.whitespace-pre-wrap,[data-message-content],[data-testid="user-message"]';
  const copyUser =
    'button[aria-label="Copy message" i],button[aria-label="复制消息"],button[aria-label="複製訊息"],button[aria-label="复制讯息"],button[aria-label="Copier le message" i],button[aria-label="メッセージをコピー"]';
  const answer =
    'button[aria-label="Read aloud" i],button[aria-label="朗读"],button[aria-label="朗讀"],button[aria-label="Good response" i],button[aria-label="Bad response" i],[data-testid="good-response-turn-action-button"],[data-testid="bad-response-turn-action-button"],[data-testid="voice-play-turn-action-button"],[data-message-author-role=assistant],[data-turn=assistant],.markdown';
  const exclude =
    'form,[contenteditable=true],pre,code,.markdown,[data-message-author-role="assistant"],[data-turn="assistant"],[data-testid*="attachment"],[data-testid*="file-"]';
  function labeledTurns() {
    const out = [];
    let group;
    function finish() {
      if (!group) return;
      const { head, fields, copies, assistant } = group;
      // Extra screen reader headings (tools and status updates) are not
      // answers. Only count a reply with an actual body or action strip.
      if (assistant || (group.assistantLabel && fields.length && copies.length)) {
        out.push({ role: "assistant", node: head, id: "" });
        return;
      }
      // Never treat a generic "Copy" control or a pre-wrapped assistant
      // response as a user turn. Fail closed for mixed/ambiguous markup.
      if (fields.length !== 1 || copies.length !== 1 || !(fields[0].compareDocumentPosition(copies[0]) & 4))
        return;
      const field = fields[0];
      if (
        field.querySelector("button,[role=button],.markdown,textarea,input,img,video,[contenteditable=true]")
      )
        return;
      const id =
        field.closest("[data-message-id]")?.dataset.messageId ||
        field.closest("[data-turn-id]")?.dataset.turnId ||
        "";
      out.push({ node: field, role: "user", field, id });
    }
    for (const el of document.querySelectorAll([labels, content, copyUser, answer].join(","))) {
      if (el.matches(labels)) {
        if (el.closest("aside,nav,template,pre,code,.markdown,button,[contenteditable=true]")) continue;
        finish();
        // Some variants use the same copy icon for both speakers. Only
        // inspect an accessibility heading, never a message body here.
        const speaker = (el.getAttribute("aria-label") || el.textContent || "").trim();
        group = {
          head: el,
          fields: [],
          copies: [],
          assistant: false,
          assistantLabel: /^(?:chatgpt|assistant|gpt)\b/i.test(speaker),
        };
        continue;
      }
      if (!group || el.closest(skip)) continue;
      if (el.matches(answer)) group.assistant = true;
      else if (el.closest(exclude)) continue;
      else if (el.matches(copyUser)) group.copies.push(el);
      else if (
        el.matches(content) &&
        !el.closest("button,[role=button]") &&
        !group.fields.some((x) => x.contains(el))
      )
        group.fields.push(el);
    }
    finish();
    return out;
  }
  function messages() {
    const nodes = document.querySelectorAll(
      '[data-message-author-role="user"],[data-message-author-role="assistant"],[data-turn="user"],[data-turn="assistant"]',
    );
    const out = [];
    for (const node of nodes) {
      if (node.closest(skip)) continue;
      const role = node.dataset.messageAuthorRole || node.dataset.turn;
      if (!node.dataset.messageAuthorRole && node.querySelector(author)) continue;
      if (!node.dataset.messageAuthorRole && !node.matches(turn)) continue;
      const id = node.dataset.messageId || node.closest("[data-turn-id]")?.dataset.turnId || "";
      out.push({ node, role, id });
    }
    if (out.some((m) => m.role === "user")) return out;
    return labeledTurns();
  }

  function route() {
    const id = current();
    if (!page || id !== page.id) {
      const barriers = page ? new Map(page.barriers) : new Map();
      if (page?.id && page.last.length) barriers.set(page.id, page.last);
      barriers.delete(id);
      page = {
        id,
        key: storageKey(id),
        barriers,
        last: [],
        changedAt: Date.now(),
        busy: false,
        status: "",
        attention: false,
      };
    }
    return page;
  }
  function sample() {
    const p = route();
    if (!p.id) return { p, ready: false, users: [], turns: [] };
    const turns = messages();
    const users = turns.filter((m) => m.role === "user");
    const ids = new Set(turns.map((m) => m.id).filter(Boolean));
    const elements = new Set(turns.map((m) => m.node));
    for (const previous of p.barriers.values()) {
      if (previous.some((m) => (m.id ? ids.has(m.id) : elements.has(m.node)))) {
        p.changedAt = Date.now();
        return { p, ready: false, users: [], turns: [] };
      }
    }
    if (
      p.last.length !== users.length ||
      users.some((m, i) => m.node !== p.last[i]?.node || m.id !== p.last[i]?.id)
    ) {
      p.last = users;
      p.changedAt = Date.now();
    }
    const ready = users.length > 0 && Date.now() - p.changedAt >= 550;
    if (ready) p.barriers.clear();
    return { p, ready, users, turns };
  }
  function same(p) {
    return !!p.id && route() === p;
  }
  function active(p) {
    if (!same(p)) throw Error(moving);
  }
  async function config(p) {
    return (await chrome.storage.local.get(p.key))[p.key];
  }

  async function snapshot(p) {
    const view = sample();
    active(p);
    if (!view.ready) throw Error(moving);
    const rows = [];
    for (const { node, id, field: knownField } of view.users) {
      const field =
        knownField ||
        node.querySelector(".whitespace-pre-wrap, [data-message-content]") ||
        (node.dataset.messageAuthorRole ? node : null);
      if (!field) continue;
      const text = (field.innerText || "").trim();
      if (text) rows.push({ id, text, node });
    }
    if (!rows.length) throw Error("未识别到文字发言。请等消息加载完成后重试。");
    await Promise.all(
      rows.map(async (r) => {
        r.hash = await hash(r.id + "\n" + r.text);
      }),
    );
    const after = sample();
    if (
      !same(p) ||
      !after.ready ||
      view.users.length !== after.users.length ||
      view.users.some((m, i) => m.node !== after.users[i].node || m.id !== after.users[i].id)
    )
      throw Error(moving);
    return rows;
  }
  function matching(a, b) {
    return !!a && a.since === b.since && a.grant === b.grant;
  }
  // Some layouts do not expose message IDs. Single-word replies can then
  // repeat. Retain up to two adjacent hashes, never the earlier messages.
  function checkpoint(rows, i) {
    return {
      anchor: rows[i].hash,
      trail: rows[i].id ? [] : rows.slice(Math.max(0, i - 2), i).map((row) => row.hash),
    };
  }
  function position(rows, cfg, p) {
    if (!cfg.anchor) return -1;
    if (p.point?.since === cfg.since && p.point?.hash === cfg.anchor) {
      const exact = rows.findIndex((r) => r.node === p.point.node && r.hash === cfg.anchor);
      if (exact >= 0) return exact;
    }
    const trail = cfg.trail || [];
    // Resolve indistinguishable occurrences conservatively. Choosing the
    // earliest one could send history before the selected starting point.
    for (let i = rows.length - 1; i >= trail.length; --i) {
      if (rows[i].hash !== cfg.anchor) continue;
      if (trail.every((h, j) => h === rows[i - trail.length + j].hash)) return i;
    }
    return -1;
  }
  async function collect(p, firstRows) {
    if (p.busy || !same(p)) return;
    p.busy = true;
    try {
      const cfg = await config(p);
      if (!cfg) return;
      active(p);
      const rows = firstRows || (await snapshot(p));
      const cursor = position(rows, cfg, p);
      if (cfg.anchor && cursor < 0) {
        p.attention = true;
        p.status = "上次的位置暂时不可见。向上滚动加载旧消息，或重新选择起点。";
        return;
      }
      if (p.attention) {
        p.attention = false;
        p.status = "";
      }
      let from = cursor + 1,
        sent = 0,
        skipped = 0;
      while (from < rows.length) {
        let length = 0,
          items = [];
        // Every native request fits one worker batch. Never cut a message.
        while (from < rows.length && items.length < 140) {
          const text = rows[from].text,
            n = Array.from(text).length;
          if (n > 24000) {
            from++;
            skipped++;
            continue;
          }
          if (length + n > 24000) break;
          length += n;
          items.push(text);
          from++;
        }
        const before = await config(p);
        if (!matching(before, cfg) || before.anchor !== cfg.anchor) return;
        active(p);
        if (items.length) {
          const result = await chrome.runtime.sendMessage({
            type: "capture",
            id: p.id,
            items,
            grant: cfg.grant,
            since: cfg.since,
          });
          if (!result?.ok) throw Error(result?.error || "未能送到 Mac。");
          sent += items.length;
        }
        const latest = await config(p);
        if (!matching(latest, cfg) || latest.anchor !== cfg.anchor) return;
        Object.assign(cfg, checkpoint(rows, from - 1));
        await chrome.storage.local.set({ [p.key]: { ...cfg } });
        if (!same(p)) return;
        p.point = { since: cfg.since, node: rows[from - 1].node, hash: cfg.anchor };
        p.status =
          (sent ? "已送到 Mac " + sent + " 条 · " + new Date().toLocaleTimeString() : "") +
          (skipped ? "　已跳过 " + skipped + " 条超过 24,000 字的发言" : "");
      }
    } finally {
      p.busy = false;
    }
  }
  async function handle(msg) {
    const v = sample(),
      p = v.p;
    if (!p.id || msg.id !== p.id) return { error: moving };
    if (msg.op === "test") {
      if (!msg.grant) return { error: "请重新连接 Mac。" };
      return chrome.runtime.sendMessage({ type: "test", id: p.id, grant: msg.grant });
    }
    if (msg.op === "stop") {
      await chrome.storage.local.remove(p.key);
      p.point = null;
      p.status = "";
      p.attention = false;
    } else if (msg.op === "start") {
      if (!msg.grant) throw Error("请重新连接 Mac。");
      if (p.busy) throw Error("上一批还在同步，请稍后再试。");
      const rows = await snapshot(p);
      active(p);
      const next = {
        grant: msg.grant,
        ...(msg.include ? { anchor: "" } : checkpoint(rows, rows.length - 1)),
        since: crypto.randomUUID(),
      };
      await chrome.storage.local.set({ [p.key]: next });
      p.point = msg.include ? null : { since: next.since, node: rows.at(-1).node, hash: next.anchor };
      p.status = msg.include ? "已开启本对话" : "只跟踪之后的发言";
      p.attention = false;
      try {
        active(p);
        if (msg.include) await collect(p, rows);
      } catch (e) {
        const c = await config(p);
        if (matching(c, next) && !c.anchor) await chrome.storage.local.remove(p.key);
        throw e;
      }
    } else if (msg.op !== "status") throw Error("未识别的操作。");
    const cfg = await config(p);
    active(p);
    return {
      enabled: !!cfg,
      ready: v.ready,
      count: v.users.length,
      answers: v.turns.filter((m) => m.role === "assistant").length,
      switching: !!v.p.barriers.size,
      status: p.status,
      attention: p.attention,
      mismatch: !!cfg && !!msg.grant && cfg.grant !== msg.grant,
    };
  }
  chrome.runtime.onMessage.addListener((msg, sender, respond) => {
    if (sender.id !== chrome.runtime.id || sender.tab || sender.url !== chrome.runtime.getURL("popup.html"))
      return;
    handle(msg)
      .then(respond)
      .catch((e) => respond({ error: e.message || "请重试。" }));
    return true;
  });
  // Remember the outgoing message identities before history changes, never
  // their text. Until those nodes have gone, the destination cannot collect.
  window.navigation?.addEventListener("navigate", (e) => {
    const p = route();
    if (!p.id || !e.destination || idFor(e.destination.url) === p.id) return;
    if (!p.barriers.size) p.last = messages().filter((m) => m.role === "user");
  });
  window.navigation?.addEventListener("currententrychange", sample);
  window.addEventListener("popstate", sample);
  window.addEventListener("pageshow", sample);
  if (document.readyState === "loading")
    document.addEventListener("DOMContentLoaded", sample, { once: true });
  sample();
  const timer = setInterval(async () => {
    if (!chrome.runtime?.id) {
      clearInterval(timer);
      return;
    }
    const v = sample(),
      p = v.p;
    if (
      !v.ready ||
      p.busy ||
      document.querySelector('[data-testid="stop-button"],button[aria-label="Stop generating"]')
    )
      return;
    if (v.turns.at(-1)?.role !== "assistant") return;
    try {
      await collect(p);
    } catch (e) {
      if (same(p)) p.status = e.message || "同步中断，请重试。";
    }
  }, 6000);
})();
