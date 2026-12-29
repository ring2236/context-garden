"use strict";
const $ = (id) => document.getElementById(id),
  all = (sel) => Array.from(document.querySelectorAll(sel));
const esc = (x) =>
  String(x ?? "").replace(
    /[&<>"']/g,
    (s) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[s],
  );
const icons = (name, size = 17, cls = "") =>
  name
    ? `<svg class="${cls}" width="${size}" height="${size}" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.75" fill="none" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${GLYPHS[name] || ""}</svg>`
    : "";
const btn = (a, label, i = "", cls = "btn", id = "", off = false) =>
  `<button data-a="${a}" data-id="${esc(id)}" class="${cls}" ${off ? "disabled" : ""}>${icons(i, 16)}${esc(label)}</button>`;
const ib = (a, label, icon, id = "", off = false) =>
  `<button title="${esc(label)}" aria-label="${esc(label)}" data-a="${a}" class="iconbtn" data-id="${esc(id)}" ${off ? "disabled" : ""}>${icons(icon)}</button>`;
const link = (a, s, id = "") =>
  `<button class="ghost" data-a="${a}" data-id="${esc(id)}">${esc(s)}${icons("ChevronRight", 15)}</button>`;
const notice = (s, cls = "", icon = "ShieldCheck") =>
  `<div class="notice ${cls}">${icons(icon, 16)}${esc(s)}</div>`;
const empty = (title, desc, action = "", icon = "Sprout") =>
  `<div class="empty">${icons(icon, 33)}<h3>${esc(title)}</h3><p>${esc(desc)}</p>${action}</div>`;
const kinds = ["偏好", "项目", "决定", "目标", "经验", "随记"];
const chip = (k) => `<span class="chip">${typeTag(k)}</span>`;
const pending = (m) => m.status === "pending",
  inbox = () => D.memories.filter(pending),
  saved = () => Lens.active(D.memories);
const find = (id) => D.memories.find((m) => m.id === id);
const iso = (d) =>
  [d.getFullYear(), String(d.getMonth() + 1).padStart(2, "0"), String(d.getDate()).padStart(2, "0")].join(
    "-",
  );
const asDate = (t) => new Date(t.slice(0, 10) + "T12:00:00");
function plus(t, n) {
  const d = asDate(t);
  d.setDate(d.getDate() + n);
  return iso(d);
}
function week(t) {
  return plus(t, -(asDate(t).getDay() + 6) % 7);
}
function weekKey(t) {
  const th = asDate(plus(week(t), 3)),
    year = th.getFullYear();
  return (
    year +
    "-W" +
    String(1 + Math.round((th - asDate(plus(week(year + "-01-04"), 3))) / 604800000)).padStart(2, "0")
  );
}
const dayText = (s, long = false) =>
  asDate(s).toLocaleDateString("zh-CN", {
    ...(long ? { year: "numeric" } : {}),
    month: "long",
    day: "numeric",
    weekday: "long",
  });
const shortDate = (t) => asDate(t).toLocaleDateString("zh-CN", { month: "short", day: "numeric" });
let D = null,
  page = "home",
  filter = "",
  srcFilter = "",
  period = "week",
  anchor = "",
  exportFormat = "md",
  exportIds = new Set(),
  limit = 45,
  seq = 0,
  busy = false,
  checking = false;
const bridge = new Map(),
  main = $("main"),
  overlay = $("overlay");
window.gardenReply = (id, s) => {
  const result = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(s), (c) => c.charCodeAt(0))));
  if (id === -1) return applyTick(result);
  if (bridge.has(id)) bridge.get(id)(result);
  bridge.delete(id);
};
function request(body) {
  return new Promise((resolve, reject) => {
    const id = ++seq;
    bridge.set(id, (obj) => (obj.error ? reject(Error(obj.error)) : resolve(obj)));
    window.webkit.messageHandlers.garden.postMessage({ id, body });
  });
}
let toastTimer,
  hiddenWindow = false;
function toast(msg, bad = false, keep = false) {
  clearTimeout(toastTimer);
  $("toast").textContent = msg;
  $("toast").className = bad ? "bad" : "";
  $("toast").hidden = !msg;
  if (!keep) toastTimer = setTimeout(() => ($("toast").hidden = true), bad ? 6200 : 3050);
}
function fail(e) {
  toast(e.message || String(e), true);
}
async function act(payload, label = "", opts = {}) {
  if (busy) throw Error("请等待当前操作完成。");
  busy = true;
  $("progress").hidden = false;
  const t = setTimeout(() => {
    if (label) toast(label, false, true);
  }, 300);
  try {
    const r = await request(payload);
    if (r.data) {
      D = r.data;
      if (!anchor) anchor = D.today;
      if (!opts.skipRender) render();
    }
    if (r.msg && !opts.quiet) toast(r.msg);
    else if (label) toast("");
    return r;
  } finally {
    clearTimeout(t);
    busy = false;
    $("progress").hidden = true;
  }
}
let needsRender = false;
function applyTick(r) {
  if (r.error) return fail(Error(r.error));
  if (!D) return;
  refreshData(r);
  if (r.msg && (D.error || r.msg.includes("#不采集")) && !holdRender() && !busy) toast(r.msg, !!D.error);
}
window.idleCheck = async () => {
  if (busy || checking || !D || (!hiddenWindow && !overlay.hidden)) return;
  checking = true;
  try {
    applyTick(await request({ op: "tick" }));
  } catch (e) {
    fail(e);
  } finally {
    checking = false;
  }
};
window.navigateNative = (a) => {
  if (a === "home" && D && overlay.hidden && !busy) {
    go(a);
    return;
  }
  if ((!overlay.hidden && a !== "pause") || busy) return;
  handle(a, "").catch(fail);
};
window.windowHidden = () => {
  hiddenWindow = true;
};
window.windowShown = () => {
  hiddenWindow = false;
  if (D && !holdRender()) render();
};
function go(target) {
  if (!D) return;
  closeDialog();
  page = target;
  dayFilter = "";
  filter = "";
  srcFilter = "";
  focusKind = "";
  focusOffset = 0;
  limit = 45;
  if (page === "export" && packet.root !== D.root) resetPacket();
  if (page === "review") anchor = D.today;
  render();
  main.scrollTop = 0;
}
function flashState() {
  const st = main.querySelector('[data-page="sources"] .watchhead small');
  if (st && !D.paused && D.lastCheck) st.textContent = "上次检查 " + D.lastCheck.slice(11, 19);
}
function withoutTick(obj) {
  // Native dictionaries have no stable key order. Sort for comparison and omit timestamps
  // that don't change visible content. A background tick must not reset the keyboard focus.
  return JSON.stringify(obj, (key, v) => {
    if (key === "lastCheck") return undefined;
    if (v && typeof v === "object" && !Array.isArray(v))
      return Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b)));
    return v;
  });
}
function refreshData(r) {
  if (!r.data || !D) return;
  const changed = withoutTick(r.data) !== withoutTick(D);
  D = r.data;
  if (changed) {
    if (!holdRender()) render();
    else needsRender = true;
  } else flashState();
}
function frameInput() {
  const field = $("homeQuestion");
  if (!field) return;
  field.value = questionSeed;
  field.oninput = () => (questionSeed = field.value);
  field.onkeydown = (e) => {
    if (e.key === "Enter" && !e.isComposing && e.keyCode !== 229 && !busy) {
      e.preventDefault();
      askMemory();
    }
  };
}
function onBlurRefresh() {
  requestAnimationFrame(() => {
    if (needsRender && !holdRender() && !busy) render();
  });
}
function reRoot() {
  if (lastRoot === D.root) return;
  lastRoot = D.root;
  focusKind = "";
  focusOffset = 0;
  topicKey = "";
  windowDays = "30";
  questionSeed = "";
  askState = null;
  anchor = D.today;
  page = "home";
  limit = 45;
  oldest = false;
  expanded.clear();
  filter = "";
  dayFilter = "";
  srcFilter = "";
  exportIds.clear();
  packet = { root: "", mode: "intro", topic: "", matches: [], manual: false };
}
let lastRoot = "";

let dayFilter = "",
  oldest = false;
const expanded = new Set(),
  drafts = new Map();
let composing = false;
function getDraft() {
  if (!drafts.has(D.root)) drafts.set(D.root, { text: "", kind: "" });
  return drafts.get(D.root);
}
function sizeDraft(input) {
  input.style.height = "auto";
  input.style.height = Math.min(Math.max(input.scrollHeight, 120), 205) + "px";
  input.style.overflowY = input.scrollHeight > 205 ? "auto" : "hidden";
}
function setupComposer() {
  const field = $("draft");
  if (!field) return;
  const draft = getDraft(),
    kind = $("draftKind"),
    send = overlay.querySelector('[data-a="sendNote"]');
  field.value = draft.text;
  sizeDraft(field);
  field.oninput = () => {
    draft.text = field.value;
    sizeDraft(field);
    send.disabled = !field.value.trim();
    $("writeHint").textContent = field.value.length > 2150 ? field.value.length + " / 2400" : "⌘ ↵";
  };
  field.addEventListener("compositionstart", () => {
    composing = true;
  });
  field.addEventListener("compositionend", () => {
    composing = false;
    draft.text = field.value;
  });
  field.addEventListener("blur", () => {
    composing = false;
  });
  kind.onchange = () => {
    draft.kind = kind.value;
    kind.parentElement.querySelector("span").textContent = kind.selectedOptions[0].textContent;
    field.focus();
  };
  $("draft")
    .closest(".composer")
    .addEventListener("focusout", () => {
      requestAnimationFrame(() => {
        if (needsRender && !composing && !holdRender()) render();
      });
    });
}
function holdRender() {
  return (
    !overlay.hidden ||
    hiddenWindow ||
    composing ||
    !!document.activeElement?.matches("#homeQuestion, #task") ||
    !$("popover").hidden
  );
}
async function sendNote() {
  const field = $("draft"),
    draft = getDraft();
  if (!field || !field.value.trim() || composing) return;
  const text = field.value;
  const kind = draft.kind;
  const send = overlay.querySelector('[data-a="sendNote"]');
  send.disabled = true;
  field.readOnly = true;
  $("draftKind").disabled = true;
  try {
    const r = await act({ op: "save", text, kind: kind || "随记", autoKind: !kind }, "", {
      quiet: true,
      skipRender: true,
    });
    if (!r.data) throw Error("未保存，请重试。");
    draft.text = "";
    draft.kind = "";
    oldest = false;
    closeDialog();
    render();
    main.scrollTop = 0;
    toast("已保存");
  } catch (e) {
    send.disabled = false;
    field.readOnly = false;
    $("draftKind").disabled = false;
    field.focus();
    throw e;
  }
}

let menuAnchor = null;
function closeMenu(focus = false) {
  const pop = $("popover");
  if (pop.hidden) return;
  pop.hidden = true;
  pop.innerHTML = "";
  if (menuAnchor?.isConnected) {
    menuAnchor.setAttribute("aria-expanded", "false");
    if (focus) menuAnchor.focus({ preventScroll: true });
  }
  menuAnchor = null;
}
function noteMenu(id) {
  const anchor = main.querySelector('[data-a="noteMenu"][data-id="' + id + '"]');
  if (!anchor || menuAnchor === anchor) {
    closeMenu(true);
    return;
  }
  closeMenu();
  const m = find(id);
  if (!m) return;
  menuAnchor = anchor;
  const pop = $("popover");
  anchor.setAttribute("aria-expanded", "true");
  pop.innerHTML =
    btn("edit", "编辑", "Pencil", "menuitem", id) +
    btn("copyNote", "复制正文", "Copy", "menuitem", id) +
    (m.quote ? btn("evidence", "查看原话", "Quote", "menuitem", id) : "") +
    (!pending(m)
      ? btn(
          "archive",
          m.archived ? "恢复使用" : "仅回看",
          m.archived ? "ArchiveRestore" : "Archive",
          "menuitem",
          id,
        )
      : "") +
    btn("delete", pending(m) ? "忽略" : "删除", "Trash2", "menuitem danger", id);
  pop.querySelectorAll("button").forEach((el) => el.setAttribute("role", "menuitem"));
  pop.hidden = false;
  const rect = anchor.getBoundingClientRect();
  pop.style.left = Math.max(10, Math.min(innerWidth - 10, rect.right) - pop.offsetWidth) + "px";
  pop.style.top =
    (rect.bottom + pop.offsetHeight + 10 < innerHeight ? rect.bottom + 4 : rect.top - pop.offsetHeight - 4) +
    "px";
  pop.querySelector("button").focus({ preventScroll: true });
}
document.addEventListener("pointerdown", (e) => {
  if (!e.target.closest("#popover,[data-a=noteMenu]")) closeMenu();
});
document.addEventListener("focusin", (e) => {
  if (!e.target.closest("#popover,[data-a=noteMenu]")) closeMenu();
});
window.addEventListener("resize", () => {
  closeMenu();
  if ($("draft")) sizeDraft($("draft"));
});
main.addEventListener("scroll", () => closeMenu(), { passive: true });

const navs = [
  ["home", "我的侧写"],
  ["library", "记忆库"],
  ["review", "复盘"],
  ["export", "给 AI"],
];
const pageNames = new Set([...navs.map(([k]) => k), "inbox", "sources", "settings", "timeline", "history"]);
const selection = (name, id, values, chosen, icon) => `<label class="choice" title="${esc(name)}">
  ${icons(icon, 16)}<span>${esc(values.find(([v]) => v === chosen)?.[1] || values[0][1])}</span>${icons("ChevronDown", 13)}
  <select aria-label="${esc(name)}" id="${id}">${values.map(([v, title]) => `<option value="${esc(v)}" ${v === chosen ? "selected" : ""}>${esc(title)}</option>`).join("")}</select></label>`;
const dot = (k) =>
  `<i class="point" style="--color:${Bloom.palette[k]?.[0] || "#988e84"}" aria-hidden="true"></i>`;
const typeTag = (k) => dot(k) + esc(k);
const shortWhen = (m) =>
  m.at.startsWith(D.today)
    ? "今天"
    : m.at.startsWith(plus(D.today, -1))
      ? "昨天"
      : m.at.slice(0, 4) === D.today.slice(0, 4)
        ? shortDate(m.at)
        : m.at.slice(0, 10);
function side() {
  const tracking = D.autoNew || D.watch.length || D.web;
  const trouble = D.error || D.engine.issue || D.engine.warning;
  const state = D.paused ? "已暂停" : trouble ? "需检查" : tracking ? "自动整理中" : "未开启跟踪";
  const note = D.paused
    ? "已暂停，恢复后补读"
    : trouble || (D.engine.enabled ? "DeepSeek" : "文本规则") + " · " + D.watch.length + " 个 Codex 对话";
  const active = ["timeline", "inbox", "history"].includes(page) ? "library" : page;
  $("side").innerHTML = `<div class="bar">
   <button class="brand" data-a="home" aria-label="Context Garden 首页"><img src="brand.svg" alt=""><span>Context Garden</span></button>
   <nav aria-label="主要页面">${navs.map(([key, title]) => `<button class="nav ${key === active ? "current" : ""}" data-a="${key}" ${key === active ? 'aria-current="page"' : ""}>${title}${key === "library" && inbox().length ? '<i class="attention" title="有备查记忆"></i>' : ""}</button>`).join("")}</nav>
   <div class="endbar">
    <button data-a="sources" class="status-label ${page === "sources" ? "current" : ""}" title="${esc(state + " · " + note)}" aria-label="数据来源，${esc(state)}"><i class="status-dot ${trouble || D.paused ? "warn" : !tracking ? "off" : ""}"></i><span>来源</span></button>
    ${ib("find", "搜索记忆  ⌘ K", "Search")}${ib("settings", "设置  ⌘ ,", "Settings")}
    ${btn("new", "记录", "Plus", "btn primary new-note")}</div>
 </div>`;
}
function head(title, desc = "", action = "") {
  return `<header class="pagehead"><div class="grow"><h1>${esc(title)}</h1>${desc ? `<p class="sub">${esc(desc)}</p>` : ""}</div><div class="actions">${action}</div></header>`;
}
const addBtn = () => btn("new", "记一笔", "Plus", "btn primary");
const profileLabels = {
  项目: "在做的事",
  目标: "想实现的",
  偏好: "我在意的",
  决定: "最近的决定",
  经验: "学到的事",
  随记: "随手记下",
};
let windowDays = "30",
  focusKind = "",
  topicKey = "",
  focusOffset = 0;
const periods = [
  ["7", "近 7 天"],
  ["30", "近 30 天"],
  ["90", "近 90 天"],
  ["0", "全部时间"],
];
const rangeName = () => periods.find((x) => x[0] === windowDays)[1];
const profileRows = () =>
  saved().filter(
    (m) =>
      windowDays === "0" ||
      (m.at.slice(0, 10) >= plus(D.today, 1 - Number(windowDays)) && m.at.slice(0, 10) <= D.today),
  );
let flowerCache = "";
let flowerKey = "";
function flower(rows) {
  const key = JSON.stringify([focusKind, Bloom.data(rows)]);
  if (key !== flowerKey) {
    flowerCache = Bloom.make(rows, focusKind);
    flowerKey = key;
  }
  return flowerCache;
}
function profileLine(m, detail = false) {
  const name = detail
    ? shortWhen(m) + " · " + m.source
    : Lens.personal(m)
      ? profileLabels[m.kind]
      : "资料摘录";
  return `<button class="statement" data-a="trace" data-id="${m.id}" title="查看这条记忆的依据">
  <span class="line-label">${dot(m.kind)}${esc(name)}${icons("ArrowUpRight", 13)}</span>
  <span class="line-text">${esc(m.text)}</span></button>`;
}
function focusHeading(all) {
  const label = focusKind ? focusKind : windowDays === "0" ? "我的侧写" : "最近的我";
  return `<div class="identity"><h1>${esc(label)}</h1>
  ${focusKind ? btn("facet", "查看全貌", "ArrowLeft", "ghost") : ""}
  <div class="range">${selection("侧写时间", "dayspan", periods, windowDays, "")}<span class="middot">·</span>${all.length} 条记忆
  ${ib("aboutProfile", "侧写和花瓣如何生成", "CircleHelp")}</div></div>`;
}
function oneQuestion(label = "问问记忆，比如「我最近在意什么？」") {
  return `<div class="askbox">${icons("Sparkles", 18)}<input aria-label="向自己的记忆提问" id="homeQuestion" maxlength="360" placeholder="${esc(label)}" spellcheck="false">
   <button class="ask-arrow" data-a="ask" title="在本机查找依据  ⌘ J" aria-label="查找依据">${icons("ArrowRight", 18)}</button></div>`;
}
function topicRows(parts, rows) {
  const minDate =
    windowDays !== "0" ? plus(D.today, 1 - Number(windowDays)) : rows.at(-1)?.at.slice(0, 10) || D.today;
  const span = Math.max(1, Math.round((asDate(D.today) - asDate(minDate)) / 86400000) + 1);
  const byHour = rows.length > 1 && rows.every((m) => m.at.slice(0, 10) === rows[0].at.slice(0, 10));
  const bucketCount = byHour ? 24 : Math.min(26, span);
  function bucketTitle(i, count) {
    if (byHour)
      return rows[0].at.slice(0, 10) + " " + String(i).padStart(2, "0") + ":00 起 · " + count + " 条";
    const start = plus(minDate, Math.ceil((i * span) / bucketCount)),
      end = plus(minDate, Math.ceil(((i + 1) * span) / bucketCount) - 1);
    return (start === end ? start : start + " 至 " + end) + " · " + count + " 条";
  }
  function spark(part) {
    const freq = Array(bucketCount).fill(0);
    for (const m of part.rows) {
      const index = byHour
        ? Number(m.at.slice(11, 13))
        : Math.max(
            0,
            Math.min(
              bucketCount - 1,
              Math.floor((Math.round((asDate(m.at) - asDate(minDate)) / 86400000) * bucketCount) / span),
            ),
          );
      freq[index]++;
    }
    const high = Math.max(...freq, 1);
    return `<span aria-hidden="true" class="spark">${freq.map((n, i) => `<i title="${esc(bucketTitle(i, n))}" ${n ? 'class="hit"' : ""} style="height:${n ? Math.round(4 + (14 * n) / high) : 2}px"></i>`).join("")}</span>`;
  }
  return `<div class="topic-list">${parts.map((p, i) => `<button data-a="topic" data-id="${i}" aria-pressed="${topicKey === p.key}" title="${esc(p.name)} · ${p.rows.length} 条，分布在 ${p.days.size} 天" class="topic ${topicKey === p.key ? "on" : ""}"><span class="term ellipsis">${esc(p.name)}</span>${spark(p)}<span class="freq">${p.rows.length} 条</span>${icons("ChevronRight", 14)}</button>`).join("")}</div>`;
}
function pairLine(m, same, first, together = false) {
  const when = together ? m.kind : shortWhen(m) + (same ? " " + m.at.slice(11, 16) : "");
  return `<button data-a="trace" data-id="${m.id}" class="pair-line" aria-label="${together ? "一条记录" : first ? "最早一次提及" : "最近一次提及"}，${esc(when)}，查看依据"><time>${esc(when)}</time><span>${esc(m.text)}</span></button>`;
}
function topicsFor(rows) {
  return Lens.topics(rows.filter((m) => Lens.personal(m) && (!focusKind || m.kind === focusKind)));
}
function observations(rows) {
  const parts = topicsFor(rows);
  const topic = parts.find((p) => p.key === topicKey) || parts[0];
  if (!topic) {
    const m = rows.find((m) => Lens.personal(m) && (!focusKind || m.kind === focusKind));
    if (!m) return "";
    return `<section class="first-question"><div><small>留给自己的问题</small><h2>${esc(reflectionFor(m.kind))}</h2></div>
     <button class="little-note" data-a="trace" data-id="${m.id}">${esc(m.text)}</button>${btn("think", "写下想法", "PenLine", "btn", m.id)}</section>`;
  }
  topicKey = topic.key;
  const first = topic.rows[topic.rows.length - 1],
    last = topic.rows[0],
    same = first.at.slice(0, 10) === last.at.slice(0, 10);
  const together = first.at.slice(0, 16) === last.at.slice(0, 16);
  return `<section class="observations">
   <div class="repeated">
     <div class="ob-heading"><h2>反复提到</h2>${ib("aboutTopics", "这些词如何选出", "CircleHelp")}</div>
     ${topicRows(parts, rows)}
   </div>
   <div class="then-now">
     <div class="ob-heading"><h2>${together ? "放在一起看" : same ? "同一天的两次提及" : "从那时到现在"}</h2><span class="ob-focus">${esc(topic.name)}</span>
       ${btn("topicDetail", "看全部 " + topic.rows.length + " 条", "ArrowUpRight", "ghost")}</div>
     <div class="pair">${pairLine(first, same, true, together)}${pairLine(last, same, false, together)}</div><div class="pair-actions">${btn("askTopic", "对照着问", "Sparkles", "ghost")}${btn("takeTopic", "用作背景", "ArrowUpRight", "ghost")}</div>
   </div>
 </section>`;
}
function reflectionFor(kind) {
  return {
    目标: "哪一步已经开始了？",
    项目: "下一次回看，想看到什么进展？",
    决定: "当时的取舍，今天还适用吗？",
    偏好: "在哪些情况下，我会做不同的选择？",
    经验: "下一次，我想怎么做？",
    随记: "哪一点值得再想一想？",
  }[kind];
}
function home() {
  const rows = profileRows();
  if (focusKind && !rows.some((m) => m.kind === focusKind)) {
    focusKind = "";
    focusOffset = 0;
  }
  const selected = focusKind ? rows.filter((m) => m.kind === focusKind) : rows;
  if (focusOffset >= selected.length) focusOffset = 0;
  const lines = focusKind ? selected.slice(focusOffset, focusOffset + 3) : Lens.highlights(rows);
  const nPages = Math.ceil(selected.length / 3);
  const statementArea = lines
    .map((m, i) => profileLine(m, !!focusKind || lines.slice(0, i).some((first) => first.kind === m.kind)))
    .join("");
  const pager =
    focusKind && nPages > 1
      ? `<div class="slice-page">${ib("facetPage", "上一组", "ChevronLeft", "-1", !focusOffset)}<small>${1 + focusOffset / 3} / ${nPages}</small>${ib("facetPage", "下一组", "ChevronRight", "1", focusOffset + 3 >= selected.length)}</div>`
      : "";
  const onBoard =
    saved().length > 0
      ? `<h2>这段时间还没有新记忆</h2><p>试试更长的时间范围，或补上一条近况。</p>${btn("allTime", "查看全部时间", "History", "btn")}`
      : `<h2>从一件在意的小事开始。</h2><p>留下一条偏好、目标或决定。每多一个类别，这里就会多开一片花瓣。</p><div class="actions">${addBtn()}${link("sources", "管理来源")}</div>`;
  return `<div class="portrait ${!rows.length ? "no-memory" : ""}">
   <section class="portrait-body">${focusHeading(selected)}
   ${rows.length ? `<div class="voice">${statementArea}</div>${pager}${oneQuestion(focusKind ? "问问这些" + focusKind + "…" : undefined)}` : `<div class="onboard">${onBoard}</div>`}
   </section>
   <figure class="flower">${flower(rows)}</figure>
 </div>${rows.length ? observations(rows) : ""}`;
}
function aboutProfile() {
  dialog(
    "这朵花如何生成",
    `<div class="stack"><p>每片花瓣代表一类记忆。旁边的数字是条数。花瓣越长，记录越多。频率未必代表重要程度。</p><p>点花瓣，能按时间查看该类记录。左边默认展示最多三条近期记忆，优先选不同类别。点正文可以核对来源。</p><p>侧写按本机日期筛选，备查和仅回看的内容不参与。这里没有给你打分，也没有推断性格。</p></div>`,
    btn("close", "知道了", "", "btn primary"),
  );
}
function aboutTopics() {
  dialog(
    "反复提到",
    `<div class="stack"><p>花园在本机查找至少出现在两条个人记忆里的词。跨越更多天、表达更具体的词会优先出现。文件和飞书摘录不计入。</p><p>短线从左到右按时间排列，高度表示各时段的记录数。记录都在同一天时按小时排列。把鼠标移到短线上可查看时段。点一个词，能对照最早和最近的两条记录。</p><p class="sub">词语重复不一定代表同一个意思。点「看全部」可以核对。</p></div>`,
    btn("close", "知道了", "", "btn primary"),
  );
}
function selectedTopic() {
  const parts = topicsFor(profileRows());
  return parts.find((t) => t.key === topicKey) || parts[0];
}
function showTopic() {
  const part = selectedTopic();
  if (!part) return;
  dialog(
    part.name,
    `<div class="provenance">${rangeName()} · ${part.rows.length} 条记忆，分布在 ${part.days.size} 天</div>
   <div class="topic-notes">${part.rows.map((m) => `<button data-a="trace" data-id="${m.id}"><small>${dot(m.kind)} ${esc(m.kind)}　${esc(m.at.slice(0, 16).replace("T", " "))}</small><span>${esc(m.text)}</span></button>`).join("")}</div>`,
    btn("thinkTopic", "写下想法", "PenLine", "ghost grow-0") +
      btn("askTopic", "一起读这几条", "Sparkles", "btn primary"),
    true,
  );
}
function trace(id) {
  const m = find(id);
  if (!m) return toast("这条记忆已移除");
  const method =
    m.method === "DeepSeek"
      ? "DeepSeek 提炼"
      : m.method === "规则"
        ? "按规则提炼"
        : m.method === "手动"
          ? "本人保存"
          : m.method || "已收录";
  const origin = m.source + "　·　" + m.at.slice(0, 16).replace("T", " ");
  dialog(
    "记忆与依据",
    `<div class="stack">
   <div class="provenance">${typeTag(m.kind)}　·　${esc(method)}${m.archived ? "　·　仅回看" : ""}</div>
   <p class="lead-copy pre">${esc(m.text)}</p>
   <div class="trace-source"><small>${esc(origin)}</small>
    ${m.quote ? `<blockquote class="quote">${esc(m.quote)}</blockquote><p class="guide">${Lens.personal(m) ? "原始发言" : "材料摘录"}${m.method === "手动" ? " · 正文经手动保存，可能与引文不同" : ""}</p>` : `<p class="guide">${m.source === "手记" ? "这是你的本地手记。" : "没有单独保存来源引文。"}</p>`}
   </div>
  </div>`,
    btn(
      "archive",
      m.archived ? "恢复使用" : "仅回看",
      m.archived ? "ArchiveRestore" : "Archive",
      "ghost grow-0",
      id,
    ) +
      btn("copyNote", "复制", "Copy", "btn", id) +
      btn("edit", "编辑", "Pencil", "btn primary", id),
    true,
  );
}

function mem(m, detail = false) {
  const open = expanded.has(m.id);
  const brief = !detail && !open && (m.text.length > 245 || m.text.split("\n").length > 5);
  const text = brief
    ? Array.from(m.text.split("\n").slice(0, 5).join("\n")).slice(0, 220).join("").trimEnd() + "…"
    : m.text;
  const when = page === "timeline" ? m.at.slice(11, 16) : shortWhen(m);
  const time = m.at.slice(0, 16).replace("T", " ");
  return `<article class="mem ${detail ? "pending" : ""}" aria-label="${esc(m.source)} · ${esc(time)}">
  <div class="mem-row"><button class="chip" data-a="filter" data-id="${esc(m.kind)}">${typeTag(m.kind)}</button>
   <div class="note-body"><div class="mem-content pre" role="button" tabindex="0" data-a="${detail ? "edit" : "trace"}" data-id="${m.id}" aria-label="${detail ? "编辑记忆" : "查看记忆与依据"}">${esc(text)}</div>
   ${brief || open ? btn("expandNote", brief ? "展开" : "收起", "", "ghost expand", m.id) : ""}</div>
   <span class="note-origin">${esc(m.source)}</span><time title="${esc(time)}">${esc(when)}</time>
   <button class="iconbtn" data-a="noteMenu" data-id="${m.id}" aria-label="更多操作" aria-haspopup="menu" aria-expanded="false" title="更多操作">${icons("Ellipsis", 18)}</button></div>
   ${detail ? `<div class="pending-foot">${m.quote ? `<blockquote class="quote">${esc(m.quote)}</blockquote>` : ""}<div class="tools">${btn("delete", "忽略", "", "ghost", m.id)}${btn("edit", "编辑", "", "btn sm", m.id)}${btn("accept", "收录", "Check", "btn primary sm", m.id)}</div></div>` : ""}
  </article>`;
}
function list(items, detail = false, max = limit) {
  return `<div class="list">${items
    .slice(0, max)
    .map((m) => mem(m, detail))
    .join("")}${items.length > max ? btn("more", "加载更多", "ChevronDown", "ghost more") : ""}</div>`;
}
function composer() {
  const draft = getDraft();
  return `<section class="composer" aria-label="记一笔">
  <textarea id="draft" aria-label="手记正文" maxlength="2400" autofocus rows="4" placeholder="有什么想留给以后的自己？" spellcheck="false"></textarea>
  <div class="composer-foot">
   ${selection("手记分类", "draftKind", [["", "自动分类"], ...kinds.map((k) => [k, k])], draft.kind, "Layers")}
   <div class="actions"><small id="writeHint">${draft.text.length > 2150 ? draft.text.length + " / 2400" : "⌘ ↵"}</small>
   ${btn("sendNote", "保存", "Check", "btn primary", "", !draft.text.trim())}</div>
  </div></section>`;
}
function showComposer() {
  dialog("记录此刻", composer(), "", true);
  setupComposer();
  $("draft").focus();
  $("draft").setSelectionRange($("draft").value.length, $("draft").value.length);
}
const sourceIcon = (i, c = "") => `<span class="source-icon ${c}">${icons(i, 19)}</span>`;
function engineStatus() {
  const e = D.engine;
  if (e.issue) return e.issue;
  if (e.warning) return e.warning + " 暂用文本规则。";
  if (!e.enabled) return e.offline ? "仅使用文本规则" : "填写 API Key 即可启用";
  return (e.verified ? "已连接 · " : "已配置 · ") + e.model;
}
function libraryRows() {
  if (page === "inbox") return inbox();
  if (page === "history") return D.memories.filter((m) => !!m.archived && !pending(m));
  return saved();
}
function library() {
  const pool = libraryRows(),
    rows = pool.filter(
      (m) =>
        (!filter || filter === m.kind) &&
        (!srcFilter || srcFilter === m.source) &&
        (!dayFilter || m.at.startsWith(dayFilter)),
    );
  if (oldest) rows.reverse();
  const archived = D.memories.filter((m) => m.archived && !pending(m)).length;
  const entries = [
    ["library", "使用中", saved().length],
    ["inbox", "备查", inbox().length],
    ["history", "仅回看", archived],
  ];
  const tabs = entries
    .map(
      ([id, name, n]) =>
        `<button data-a="${id}" aria-pressed="${page === id || (id === "library" && page === "timeline")}" class="switch-tab">${name}<small>${n}</small></button>`,
    )
    .join("");
  const pick = (label, key, first, values, v, icon = "") =>
    selection(
      label,
      key,
      [["", first], ...Array.from(new Set([...values, ...(v ? [v] : [])]), (x) => [x, x])],
      v,
      icon,
    );
  const detail = page === "inbox";
  const note = detail
    ? "依据不够明确的内容只留在本机，不用于侧写或分享。"
    : page === "history"
      ? "这些记忆留在本地仓库和 Git 历史里，不再参与侧写、复盘或给 AI 的背景。"
      : "";
  const tools = `<div class="library-tools"><div class="switch-tabs">${tabs}</div>
  <div class="actions">
    ${pick(
      "筛选分类",
      "kindfilter",
      "全部分类",
      pool.map((m) => m.kind),
      filter,
      "ListFilter",
    )}
    ${pick(
      "筛选来源",
      "srcfilter",
      "全部来源",
      pool.map((m) => m.source),
      srcFilter,
    )}
    ${pick(
      "筛选日期",
      "datefilter",
      "全部日期",
      pool.map((m) => m.at.slice(0, 10)),
      dayFilter,
    )}
    ${ib("sort", oldest ? "从新到旧" : "从旧到新", oldest ? "ArrowUpNarrowWide" : "ArrowDownWideNarrow")}</div></div>`;
  const filtered = !!(filter || dayFilter || srcFilter);
  const noRows = filtered
    ? "没有符合筛选条件的记忆"
    : detail
      ? "没有待核对的内容"
      : page === "history"
        ? "还没有移到这里的记忆"
        : "还没有记忆";
  let contents = "";
  if (!rows.length)
    contents = empty(
      noRows,
      "",
      filtered ? btn(page, "清除筛选", "RotateCcw") : page === "library" ? addBtn() : "",
    );
  else if (page === "timeline") {
    const byDay = new Map();
    for (const m of rows.slice(0, limit)) {
      const day = m.at.slice(0, 10);
      if (!byDay.has(day)) byDay.set(day, []);
      byDay.get(day).push(m);
    }
    contents =
      [...byDay]
        .map(
          ([day, notes]) =>
            `<section class="timeline"><button class="date-link" data-a="day" data-id="${day}">${esc(dayText(day, true))}</button>${list(notes)}</section>`,
        )
        .join("") + (rows.length > limit ? btn("more", "加载更多", "ChevronDown", "ghost more") : "");
  } else contents = list(rows, detail);
  const modeSwitch =
    page === "library" || page === "timeline"
      ? btn(
          page === "library" ? "timeline" : "library",
          page === "library" ? "按天看" : "列表",
          page === "library" ? "CalendarDays" : "Rows3",
          "ghost",
        )
      : "";
  return (
    head("记忆库", "", modeSwitch + btn("find", "搜索", "Search", "btn")) +
    tools +
    (note ? `<p class="guide browse-guide">${note}</p>` : "") +
    contents
  );
}

function periodInfo() {
  const start = period === "week" ? week(anchor) : period === "month" ? anchor.slice(0, 7) + "-01" : anchor;
  const key = period === "week" ? weekKey(anchor) : period === "month" ? anchor.slice(0, 7) : anchor;
  const end =
    period === "week"
      ? plus(start, 6)
      : period === "month"
        ? iso(new Date(asDate(start).getFullYear(), asDate(start).getMonth() + 1, 0))
        : start;
  const label =
    period === "week"
      ? start.slice(0, 4) !== end.slice(0, 4)
        ? start.replaceAll("-", ".") + " – " + end.replaceAll("-", ".")
        : (start.slice(0, 4) === D.today.slice(0, 4) ? "" : start.slice(0, 4) + " 年 ") +
          shortDate(start) +
          " – " +
          shortDate(end)
      : period === "month"
        ? start.slice(0, 4) + " 年 " + Number(start.slice(5, 7)) + " 月"
        : dayText(start, true);
  return {
    start,
    end,
    key,
    label,
    rows: saved().filter((m) => m.at.slice(0, 10) >= start && m.at.slice(0, 10) <= end),
  };
}

function review() {
  const { key, label, rows, end } = periodInfo();
  const ai = D.ai[key] || D.digests[key];
  const pieces = ["day", "week", "month"]
    .map((k, i) => btn("period", ["日", "周", "月"][i], "", period === k ? "on" : "", k))
    .join("");
  const todayLabel = { day: "今天", week: "本周", month: "本月" }[period];
  const controls = `<div class="period-nav"><div class="segments">${pieces}</div>
    <div class="flex tight">${ib("shift", "上一个时段", "ChevronLeft", "-1")}<b>${esc(label)}</b>${ib("shift", "下一个时段", "ChevronRight", "1", end >= D.today)}</div>
    ${btn("today", todayLabel, "", "ghost", "", end >= D.today)}</div>`;
  const summary = ai?.summary;
  const question = ai?.question || "哪件事值得继续？";
  return (
    head("个人复盘", "", ib("reveal", "在访达中打开复盘", "FolderOpen", "review")) +
    controls +
    (!rows.length
      ? empty("这段时间还没有记忆", "", addBtn(), "BookOpen")
      : `<section class="review-lead panel">
        <div class="eyebrow">${icons("BookOpen", 15)}${D.ai[key] ? "深入复盘" : "回顾"}</div>
        ${summary ? `<p class="pre">${esc(summary)}</p>` : ""}
        <div class="question">${esc(question)}</div>
        <div class="between wrap">
          <div class="actions">${btn("reflectNote", "写下想法", "PenLine", "btn primary")}
            ${D.engine.enabled ? btn("reflect", D.ai[key] ? "重新复盘" : "深入复盘", "Sparkles", "btn") : ""}</div>
          ${D.engine.enabled ? `<small>深入复盘会将这 ${rows.length} 条正文发送给 DeepSeek</small>` : ""}
        </div>
      </section>
      <h2 class="group-label">记忆 · ${rows.length}</h2>${list(rows)}`)
  );
}

function setting(icon, name, desc, action, c = "") {
  return `<div class="setting">${sourceIcon(icon, c)}<div class="grow"><h3>${esc(name)}</h3><p class="sub">${esc(desc)}</p></div><div class="actions">${action}</div></div>`;
}
function toggle(a, on, title) {
  return `<button class="switch ${on ? "on" : ""}" aria-checked="${!!on}" role="switch" aria-label="${esc(title)}" data-a="${a}"></button>`;
}

function codexRow(w, excluded = false) {
  const waiting = w.readyAt * 1000 > Date.now();
  const when = waiting ? new Date(w.readyAt * 1000).toLocaleTimeString("zh-CN", { hour12: false }) : "";
  const state = excluded
    ? "已排除"
    : w.issue ||
      (D.paused
        ? "已暂停"
        : waiting
          ? when + " 后整理"
          : w.resumed
            ? "仅跟踪后续"
            : w.auto
              ? "自动跟踪"
              : "手动跟踪");
  const code = w.id.slice(0, 6) + "…" + w.id.slice(-4),
    title = w.title || w.date + " 的对话";
  return `<div class="rowline tracked">
    <div class="grow">
      <div class="ellipsis" title="${esc(title)}">${esc(title)}</div>
      <small title="${esc(w.id)}">${esc(w.title ? w.date : code)} · <span class="${(waiting && !excluded) || w.issue ? "waiting" : ""}">${esc(state)}${w.oversized ? " · 已跳过超长发言" : ""}</span></small>
    </div>
    ${excluded ? btn("restore", "恢复后续", "", "ghost", w.id) : btn("previewSession", "查看", "", "ghost", w.rel, !!w.issue) + btn("untrack", "排除", "", "ghost danger", w.id)}
  </div>`;
}
function codexPanel() {
  const since = D.autoSince?.slice(0, 19).replace("T", " ");
  const check = D.paused
    ? "已暂停，恢复后补读"
    : D.lastCheck
      ? "上次检查 " +
        (D.lastCheck.startsWith(D.today)
          ? D.lastCheck.slice(11, 19)
          : D.lastCheck.slice(0, 16).replace("T", " "))
      : "等待首次检查";
  const older = D.watch.slice(4);
  return `<section class="panel codex">
    ${setting("SquareTerminal", "自动跟踪 Codex 新对话", D.autoNew ? "每 25 秒检查一次，新对话先等 5 分钟。" : "只跟踪列表中的对话。", toggle("autoNew", D.autoNew, "自动跟踪 Codex 新对话"))}
    <div class="tracking-guide">
      <p>首条消息以 <code>#不采集</code> 开头，即可排除整段对话。</p>
      <p>每轮结束或中断后，${D.engine.enabled ? "只将你的新发言交给 DeepSeek，按量计费。" : "只用文本规则整理你的新发言。"}</p>
      <details id="trackingInfo"><summary>跟踪范围</summary>
        <p>${D.autoNew ? "从 " + esc(since) + " 起加入新对话。关闭后保留已有跟踪。" : "重新开启时，从当时起加入新对话。"}暂停或退出后，重开会补读。</p>
        <p>排除只影响后续整理，已发送的内容无法撤回，已生成的记忆会保留。</p>
      </details>
    </div>
    <div class="watchhead between"><div class="flex wrap"><b>跟踪中 · ${D.watch.length}</b><small>${esc(check)}</small></div>${btn("sessions", "添加旧对话", "Plus", "ghost")}</div>
    ${D.watch
      .slice(0, 4)
      .map((w) => codexRow(w))
      .join("")}
    ${older.length ? `<details id="olderWatches"><summary>更多对话 · ${older.length}</summary><div class="trackedScroll">${older.map((w) => codexRow(w)).join("")}</div></details>` : ""}
    ${D.excluded.length ? `<details id="excluded"><summary>已排除 · ${D.excluded.length}</summary><p class="guide">恢复只处理此后的新发言。</p>${D.excluded.map((w) => codexRow(w, true)).join("")}</details>` : ""}
  </section>`;
}
function sources() {
  return (
    head(
      "数据来源",
      "",
      D.paused
        ? btn("pause", "恢复采集", "Play", "btn primary")
        : btn("pause", "暂停", "Pause", "ghost") + btn("sync", "立即同步", "RefreshCw", "btn"),
    ) +
    codexPanel() +
    `<h2 class="group-label">其他来源</h2>
    <section class="panel">
    ${setting("MessageSquare", "ChatGPT 历史对话", "官方 ZIP 或 conversations.json", btn("pickChat", "选择文件"))}
    ${setting("Puzzle", "ChatGPT 网页", D.web ? (D.webTest ? "自检通过 · " + D.webTest.slice(5, 16).replace("T", " ") : "按对话跟踪") + " · 待整理 " + D.queue + " 批" : "在 Chrome 中逐个开启", btn("extension", D.web ? "管理扩展" : "连接扩展"))}
    ${setting("FileText", "飞书文档", D.lark ? "只读预览，按段导入" : "未安装 lark-cli", btn("lark", "粘贴链接", "", "btn", "", !D.lark))}
    ${setting("BookOpenText", "本地文件", "Markdown 或纯文本", btn("pickNote", "选择文件"))}
    </section>`
  );
}
function settings() {
  return (
    head("设置", "", `<small>Context Garden 1.5</small>`) +
    `<section class="panel">
    ${setting("Sparkles", "DeepSeek", engineStatus(), btn("config", "编辑配置") + (D.engine.enabled ? btn("probe", "测试连接", "", "ghost") : ""))}
    ${setting("Play", "自动整理", "恢复后会补读暂停期间的发言。", toggle("pause", !D.paused, "自动采集"))}
    ${setting("FolderOpen", "本机仓库", D.root, btn("reveal", "在访达中打开"))}
    </section>
    <p class="guide">在 config.ini 填写 api_key 后，符合条件的内容会发给 DeepSeek，按量计费。留空仅用文本规则。</p>
    <details id="advanced" class="panel mt"><summary>更多设置</summary><div class="mt">
    ${setting("GitBranch", "本地 Git", D.git ? "版本 " + (D.version || "尚未提交") + " · 不自动推送" : "已关闭，历史版本保留", toggle("git", D.git, "本地 Git 版本"))}
    ${setting("RefreshCw", "重建索引", "编辑 Markdown 后更新汇总和复盘。", btn("rebuild", "重新整理"))}
    ${setting("Folders", "切换仓库", "原仓库保留，内容不迁移。", btn("change", "切换…"))}
    ${setting("Link2", "只读 MCP", D.mcp.length ? "已授权 " + D.mcp.length + " 条记忆" : "在「给 AI」中选择可读的记忆。", D.mcp.length ? btn("revokeMcp", "撤销授权") : btn("export", "选择记忆"))}
    </div></details>
    <div class="shortcuts">${[
      ["N", "记一笔"],
      ["J", "问记忆"],
      ["K", "搜索"],
      ["R", "同步"],
      [",", "设置"],
      ["Q", "退出"],
    ]
      .map(([k, t]) => `<span><kbd>⌘ ${k}</kbd> ${t}</span>`)
      .join("")}</div>`
  );
}

// Asking starts locally. Only an explicit request on the reviewed set can use DeepSeek.
let askState = null,
  questionSeed = "";
const compactNote = (m) => ({ id: m.id, kind: m.kind, at: m.at, source: m.source, text: m.text });
function askMemory(topic = null) {
  const scoped = topic?.rows || profileRows().filter((m) => !focusKind || m.kind === focusKind);
  const text = topic
    ? "关于「" +
      topic.name +
      "」，" +
      (topic.days.size === 1 ? "这几条记录有哪些共同点？" : "我反复提到什么，哪些想法有变化？")
    : ($("homeQuestion")?.value || questionSeed).trim();
  askState = {
    question: text,
    topic: topic?.name || "",
    scope: scoped,
    selected: [],
    skipped: new Set(),
    refs: [],
    root: D.root,
  };
  const presets = focusKind
    ? ["这些" + focusKind + "有什么共同点？", "我的想法有哪些变化？"]
    : ["我最近在意什么？", "我做过哪些决定？", "我有哪些目标？"];
  dialog(
    "问记忆",
    `<div class="stack ask-sheet">
    <div class="question-field">${icons("Sparkles", 18)}<input id="askText" maxlength="360" autofocus aria-label="问题" placeholder="在记录里找一找…" spellcheck="false"></div>
    <div id="presets" class="ask-options">${presets.map((t) => btn("suggest", t, "", "quick-question", t)).join("")}</div>
    <div id="answer" aria-live="polite"></div>
    <section id="matches"></section></div>`,
    `<div class="ask-privacy grow">${D.engine.enabled ? "仅发送问题和勾选的记忆，不附来源引文。按量计费。" : "当前只在本机查找相关记忆。"}</div>` +
      (D.engine.enabled
        ? btn("answer", "请 DeepSeek 回答", "Sparkles", "btn primary", "", true)
        : btn("close", "完成", "", "btn")),
    true,
  );
  const input = $("askText");
  input.value = text;
  const update = () => {
    if (busy || !askState || input.value.trim() === askState.question) return;
    askState.question = input.value.trim();
    updateMatches();
  };
  input.oninput = (e) => {
    if (!e.isComposing) update();
  };
  input.oncompositionend = update;
  input.onkeydown = (e) => {
    if (e.key === "Enter" && !e.isComposing && e.keyCode !== 229) {
      e.preventDefault();
      update();
    }
  };
  updateMatches();
  input.focus();
  input.setSelectionRange(text.length, text.length);
}
function updateMatches() {
  const st = askState,
    q = st.question.trim();
  resetAnswer();
  $("presets").hidden = !!st.topic || !!q;
  const rows = st.scope;
  const pairs =
    st.topic || (focusKind && q === "这些" + focusKind + "有什么共同点？")
      ? (rows.length > 12 ? [...rows.slice(0, 6), ...rows.slice(-6)] : rows).map((m) => ({
          m,
          reason: st.topic || focusKind,
        }))
      : q
        ? Lens.matchRows(rows, q, "intro", 12)
        : [];
  st.refs = pairs.map((x) => x.m);
  st.selected = new Set(st.refs.slice(0, 8).map((m) => m.id));
  if (st.topic && st.refs.length > 8)
    st.selected = new Set([...st.refs.slice(0, 4), ...st.refs.slice(-4)].map((m) => m.id));
  for (const mid of st.skipped) st.selected.delete(mid);
  const summary = st.topic ? st.topic : rangeName() + (focusKind ? " · " + focusKind : "");
  const span = st.topic && st.scope.length > st.refs.length ? "各取最早和最近 6 条" : "本机查找";
  $("matches").innerHTML =
    `<div class="between match-heading"><b>${esc(summary)}　·　${span}</b><small id="matched-count"></small></div>` +
    (pairs.length
      ? `<div class="picker ask-picker">${pairs.map(({ m, reason }) => `<label>${D.engine.enabled ? `<input type="checkbox" data-ref="${m.id}" ${st.selected.has(m.id) ? "checked" : ""}>` : ""}<span class="grow break"><span>${esc(m.text)}</span><small>${dot(m.kind)} ${esc(m.kind)}　·　${esc(m.at.slice(0, 10))}　·　${Lens.personal(m) ? "个人记录" : "资料"}　·　${esc(reason)}</small></span></label>`).join("")}</div>`
      : `<p class="guide ask-none">${!rows.length ? "这个范围还没有可用记忆。" : q ? "没有匹配的记忆。试试记录中的关键词，或扩大时间范围。" : "输入问题或选一个想法，先在本机查找依据。"}</p>`);
  countReferences();
}
function resetAnswer() {
  $("answer").innerHTML = "";
  const button = overlay.querySelector('[data-a="answer"]');
  if (button) button.innerHTML = icons("Sparkles", 16) + " 请 DeepSeek 回答";
}
function countReferences() {
  const st = askState;
  if (!$("matched-count")) return;
  $("matched-count").textContent = st.refs.length
    ? D.engine.enabled
      ? "已选 " + st.selected.size + " / " + st.refs.length + " 条"
      : st.refs.length + " 条相关记忆"
    : "";
  const submit = overlay.querySelector('[data-a="answer"]');
  if (submit) submit.disabled = !st.selected.size || !st.question.trim() || busy;
}
async function answer() {
  const st = askState;
  if (!st || !D.engine.enabled || st.root !== D.root) return;
  const question = st.question.trim(),
    selected = st.refs.filter((m) => st.selected.has(m.id)).map(compactNote);
  if (!question || !selected.length) throw Error("请填写问题并选取依据。");
  const field = $("askText");
  field.readOnly = true;
  const checks = all("[data-ref]");
  checks.forEach((el) => (el.disabled = true));
  const button = overlay.querySelector('[data-a="answer"]');
  button.disabled = true;
  $("answer").innerHTML =
    `<div class="reading">${icons("Sparkles", 16)} 正在读这 ${selected.length} 条记忆…</div>`;
  try {
    const r = await act({ op: "observe", question, selected });
    if (st !== askState || !$("answer")) return;
    const points = r.points || [];
    $("answer").innerHTML = points.length
      ? `<section class="answer-text"><div class="eyebrow">${icons("Sparkles", 15)} DeepSeek 的解读 · 仅本次显示</div>
   ${points
     .map(
       (pt) => `<div class="thought"><p>${esc(pt.text)}</p>
    ${pt.references
      .map((ref) => {
        const n = selected.findIndex((m) => m.id === ref.id);
        if (n < 0) return "";
        const m = selected[n],
          src = st.refs.find((x) => x.id === m.id);
        return `<details><summary>依据 ${n + 1}　${esc(m.at.slice(0, 10))}　${esc(ref.excerpt)}</summary>
        <div class="quote">${esc(m.text)}</div>${src?.quote ? `<small>${esc(m.source)} · 来源原话</small><blockquote>${esc(src.quote)}</blockquote>` : ""}</details>`;
      })
      .join("")}</div>`,
     )
     .join("")}<small>引文已核对，解读仍可能有误。不会写入记忆。</small></section>`
      : `<p class="guide">没有找到能核对的依据，暂时无法下结论。</p>`;
    button.innerHTML = icons("RefreshCw", 16) + " 再问一次";
    overlay.querySelector(".dialogbody").scrollTop = 0;
  } catch (e) {
    $("answer").innerHTML = notice(e.message, "warn", "CircleAlert");
  } finally {
    field.readOnly = false;
    checks.forEach((el) => (el.disabled = false));
    countReferences();
  }
}

let packet = { root: "", mode: "intro", topic: "", matches: [], manual: false };
const modes = [
  ["intro", "认识我"],
  ["project", "接手项目"],
  ["write", "帮我写作"],
  ["decide", "一起决策"],
];
function resetPacket() {
  packet = { root: D.root, mode: "intro", topic: "", matches: [], manual: false };
  exportFormat = "md";
  recommend();
}
function recommend() {
  packet.matches = Lens.matchRows(saved(), packet.topic, packet.mode, 6);
  packet.manual = false;
  packet.fromTopic = "";
  exportIds = new Set(packet.matches.map((x) => x.m.id));
}
function packetRows() {
  const active = saved(),
    order = new Map(packet.matches.map(({ m }, i) => [m.id, i]));
  return [...active].sort((a, b) => (order.get(a.id) ?? 100) - (order.get(b.id) ?? 100));
}
function selectedNotes() {
  return packetRows().filter((m) => exportIds.has(m.id));
}
function packetText() {
  return Lens.handoff(selectedNotes(), packet.topic, packet.mode, exportFormat);
}
function packetChoices() {
  const rows = packetRows(),
    reasons = new Map(packet.matches.map((x) => [x.m.id, x.reason]));
  let label = packet.fromTopic
    ? "来自「" + packet.fromTopic + "」"
    : packet.manual
      ? "手动调整"
      : packet.topic.trim()
        ? "按任务匹配"
        : "按场景推荐";
  if (!packet.matches.length && !packet.manual) label = "没有匹配项，可手动选择";
  return `<div class="between choose-head"><b>${esc(label)}</b>
   <div class="actions">${packet.manual ? btn("autoPack", "重选", "RotateCcw", "ghost") : ""}${btn("selectAll", "全选", "", "ghost")}${btn("selectNone", "清空", "", "ghost")}</div></div>
   <div class="export-list">${rows
     .map(
       (m) => `<label>
      <input type="checkbox" data-export="${m.id}" ${exportIds.has(m.id) ? "checked" : ""}>
      <span class="grow"><span class="brief-text">${esc(m.text)}</span>
      <small>${typeTag(m.kind)}<span>${Lens.personal(m) ? "" : "资料 · "}${esc(reasons.get(m.id) || m.at.slice(0, 10))}</span></small></span></label>`,
     )
     .join("")}</div>`;
}
function packetPreview() {
  const text = packetText();
  return `<div class="between preview-h"><span class="filelabel">${icons("FileText", 16)} context.${exportFormat === "json" ? "json" : "md"}</span>
  <div class="segments">${["md", "json"].map((f, i) => btn("format", i ? "JSON" : "Markdown", "", f === exportFormat ? "on" : "", f)).join("")}</div></div>
  ${text ? `<pre class="pack-preview" tabindex="0" aria-label="实际复制内容">${esc(text)}</pre>` : `<div class="pack-blank">请从左边选择要带走的记忆。</div>`}
  <div class="pack-footer"><small id="selected">已选 ${selectedNotes().length} 条　·　${Array.from(text).length} 字符</small>
  <div class="actions">${btn("exportFile", "另存为", "Download", "btn", "", !text)}${btn("exportCopy", "复制背景", "Copy", "btn primary", "", !text)}</div></div>`;
}
function drawPacket() {
  if (!$("choices")) return;
  const sc = main.querySelector(".export-list")?.scrollTop || 0;
  const id = document.activeElement?.dataset?.export;
  $("choices").innerHTML = packetChoices();
  $("packPreview").innerHTML = packetPreview();
  main.querySelector(".export-list").scrollTop = sc;
  if (id) main.querySelector(`[data-export="${id}"]`)?.focus({ preventScroll: true });
  const mcpBtn = main.querySelector('[data-a="authorizeMcp"]');
  if (mcpBtn) mcpBtn.disabled = !selectedNotes().length;
}
function bindPacket() {
  const input = $("task");
  if (!input) return;
  input.value = packet.topic;
  const update = () => {
    if (input.value === packet.topic) return;
    packet.topic = input.value;
    recommend();
    drawPacket();
  };
  input.oninput = (e) => {
    if (!e.isComposing) update();
  };
  input.oncompositionend = update;
  input.onblur = update;
  input.onkeydown = (e) => {
    if (e.key === "Enter" && !e.isComposing && e.keyCode !== 229) {
      e.preventDefault();
      update();
      input.blur();
    }
  };
}
function exportPage() {
  if (packet.root !== D.root) resetPacket();
  if (!saved().length)
    return (
      head("给 AI", "把有用的背景带到下一段对话。") +
      empty("还没有可用的记忆", "备查和仅回看的内容不会出现在这里。", addBtn(), "BookOpen")
    );
  const valid = new Set(saved().map((m) => m.id));
  if (!packet.manual) recommend();
  exportIds = new Set([...exportIds].filter((id) => valid.has(id)));
  return (
    head(
      "给 AI",
      "写下要做的事，在本机挑出相关记忆。复制后可以粘贴到任意模型。",
      btn("reveal", "打开完整索引", "FolderOpen", "ghost", "context"),
    ) +
    `<section class="pack">
    <div class="brief-source">
     <div class="modes">${modes.map(([key, name]) => `<button data-a="mode" data-id="${key}" aria-pressed="${packet.mode === key}">${name}</button>`).join("")}</div>
     <div class="task-field">${icons("Search", 16)}<input type="text" spellcheck="false" autocomplete="off" maxlength="200" id="task" aria-label="这次要做什么" placeholder="这次想做什么？输入任务或关键词"></div>
     <section id="choices">${packetChoices()}</section>
    </div>
    <section id="packPreview">${packetPreview()}</section>
   </section>
   <footer class="connections"><span>${icons("ShieldCheck", 15)} 预览与复制都不会发送到云端。来源引文不随正文导出。</span>
    ${btn("authorizeMcp", "连接只读 MCP", "Link2", "ghost", "", !selectedNotes().length)}</footer>`
  );
}
async function sendPacket(save) {
  const before = selectedNotes(),
    expected = packetText(),
    mode = packet.mode,
    topic = packet.topic,
    fmt = exportFormat;
  if (!expected) throw Error("请先选择要带走的记忆。");
  // Re-read stored bodies before copying, so stale or retired records are not exported.
  const verify = await act({ op: "export", ids: before.map((m) => m.id), format: "json" });
  const now = new Map(JSON.parse(verify.text).map((m) => [m.id, m]));
  const noteList = before.map((m) => now.get(m.id));
  if (
    noteList.some((m) => !m || m.archived) ||
    Lens.handoff(noteList, topic, mode, fmt) !== expected ||
    packetText() !== expected
  )
    throw Error("内容有变化，请重新检查预览。");
  await act({ op: save ? "saveFile" : "copy", text: expected, format: fmt });
}

function render() {
  if (!D) return;
  reRoot();
  closeMenu();
  needsRender = false;
  const focus = document.activeElement;
  const selection = focus?.matches("#task,#homeQuestion")
    ? [focus.id, focus.selectionStart, focus.selectionEnd, focus.selectionDirection]
    : null;
  const opened = all("main details[open]").map((el) => el.id);
  const sourceScroll = document.querySelector(".trackedScroll")?.scrollTop || 0;
  const scrollTop = main.scrollTop;
  side();
  const body = (
    {
      home,
      library,
      inbox: library,
      history: library,
      timeline: library,
      review,
      sources,
      settings,
      export: exportPage,
    }[page] || home
  )();
  main.innerHTML = `<div class="container" data-page="${page}">${D.error ? notice(D.error, "warn", "TriangleAlert") : ""}${body}</div>`;
  opened.forEach((id) => {
    if ($(id)) $(id).open = true;
  });
  if ($("dayspan"))
    $("dayspan").onchange = (e) => {
      windowDays = e.target.value;
      topicKey = "";
      focusOffset = 0;
      render();
    };
  for (const id of ["srcfilter", "kindfilter", "datefilter"])
    if ($(id))
      $(id).onchange = (e) => {
        if (id === "kindfilter") filter = e.target.value;
        if (id === "srcfilter") srcFilter = e.target.value;
        if (id === "datefilter") dayFilter = e.target.value;
        limit = 45;
        render();
        main.scrollTop = 0;
      };
  const tracked = document.querySelector(".trackedScroll");
  if (tracked) tracked.scrollTop = sourceScroll;
  bindPacket();
  frameInput();
  if (selection && $(selection[0])) {
    const field = $(selection[0]);
    field.focus({ preventScroll: true });
    field.setSelectionRange(...selection.slice(1));
  }
  main.scrollTop = scrollTop;
}
main.addEventListener("focusout", onBlurRefresh);

let returnFocus;
function dialog(title, body, footer = "", wide = false) {
  closeMenu();
  if (overlay.hidden) returnFocus = document.activeElement;
  overlay.hidden = false;
  overlay.innerHTML = `<div class="dialog ${wide ? "wide" : ""}" role="dialog" aria-modal="true" aria-labelledby="dtitle">
   <div class="dialoghead"><h2 id="dtitle">${esc(title)}</h2>${ib("close", "关闭", "X")}</div>
   <div class="dialogbody">${body}</div>${footer ? `<div class="dialogfoot">${footer}</div>` : ""}</div>`;
  main.inert = $("side").inert = true;
  (overlay.querySelector("[autofocus]") || overlay.querySelector("button"))?.focus();
}
function closeDialog() {
  overlay.hidden = true;
  overlay.innerHTML = "";
  composing = false;
  askState = null;
  main.inert = $("side").inert = false;
  if (returnFocus?.isConnected) returnFocus.focus();
  returnFocus = null;
  if (needsRender) render();
}
let mcpConfig;
function mcpSetup() {
  dialog(
    "接入其他助手",
    '<div class="stack">' +
      notice(
        "配置仅允许通过本地标准输入输出按关键词读取所选记忆的最新正文。不会发送引用或原始对话。",
        "clear",
      ) +
      '<p>将下面的配置合并到支持本机 MCP 的客户端。已有配置请保留。获取的数据可能被该客户端发送给它的模型。</p><textarea readonly rows="8" id="mcpText"></textarea><p class="sub">可在设置中撤销。已复制的内容无法收回。</p></div>',
    btn("close", "关闭") +
      btn("copyMcpToml", "复制 Codex TOML", "Copy") +
      btn("copyMcp", "复制 JSON", "Copy", "btn primary"),
    true,
  );
  $("mcpText").value = JSON.stringify({ mcpServers: { "context-garden": mcpConfig } }, null, 2);
}
let confirmedAction;
function ask(title, detail, label, fn, danger = false) {
  confirmedAction = fn;
  dialog(
    title,
    `<p class="break">${esc(detail)}</p>`,
    btn("close", "取消") + btn("proceed", label, "", danger ? "btn danger" : "btn primary"),
  );
}

let editId, editKind, autoKind;
function edit(id = "", kind = "随记", prefill = "", showSource = false) {
  const m = find(id);
  if (id && !m) return fail(Error("这条记忆已移除。"));
  editId = id;
  autoKind = !id && kind === "随记";
  editKind = m?.kind || kind;
  const info = m
    ? [
        m.source,
        m.at.slice(0, 16).replace("T", " "),
        m.method && m.method !== "手动" ? m.method + " 整理" : "",
      ]
        .filter(Boolean)
        .join(" · ")
    : "仅保存在本机";
  const evidence = m?.quote
    ? `<details id="evidence" ${showSource ? "open" : ""}><summary>原话</summary><blockquote class="quote">${esc(m.quote)}</blockquote>
    ${m.ref ? `<div class="source-id">${esc(m.ref)}</div>` : ""}</details>`
    : "";
  const drop = m ? btn("delete", pending(m) ? "忽略" : "删除", "Trash2", "ghost danger grow-0", id) : "";
  dialog(
    m ? (pending(m) ? "备查" : "编辑记忆") : "记一笔",
    `<div class="stack">
      <textarea id="text" maxlength="2400" aria-label="记忆正文" autofocus rows="5" placeholder="记下此刻的想法…"></textarea>
      <div class="between wrap">
        ${selection("分类", "editKind", [...(!m ? [["", "自动分类"]] : []), ...kinds.map((k) => [k, k])], autoKind ? "" : editKind, "Hash")}
        <small>${esc(info)}</small></div>${evidence}</div>`,
    drop +
      btn("close", "取消", "", "ghost") +
      btn("save", m && pending(m) ? "收录" : "保存", "", "btn primary"),
    true,
  );
  $("text").value = m?.text || prefill;
  $("text").setSelectionRange($("text").value.length, $("text").value.length);
  $("editKind").onchange = (e) => {
    const el = e.target;
    autoKind = !el.value;
    editKind = el.value || "随记";
    el.parentElement.querySelector("span").textContent = el.selectedOptions[0].textContent;
  };
}

function search() {
  dialog(
    "搜索记忆",
    `<div class="stack"><input autofocus id="query" placeholder="搜索记忆、原话或来源"><div id="hits" class="picker search"></div></div>`,
    "",
    true,
  );
  function matches() {
    const terms = $("query").value.toLowerCase().split(/\s+/).filter(Boolean);
    const hits = saved().filter((m) =>
      terms.every((t) =>
        [m.kind, m.source, m.text, m.quote, m.at.slice(0, 10)].join(" ").toLowerCase().includes(t),
      ),
    );
    $("hits").innerHTML = hits
      .slice(0, 100)
      .map(
        (m) =>
          `<button data-a="edit" data-id="${m.id}">${chip(m.kind)}<span class="grow break">${esc(m.text)}</span><small>${pending(m) ? "备查" : m.at.slice(0, 10)}</small></button>`,
      )
      .join("");
  }
  $("query").oninput = matches;
  matches();
}

let preview = null,
  chatToken = null;
async function sessions() {
  const r = await act({ op: "list" }, "正在查找本机对话…");
  const entries = r.sessions.filter((s) => !D.excluded.some((w) => w.id === s.id));
  const watching = new Set(D.watch.map((w) => w.id));
  dialog(
    "添加旧对话",
    `<div class="stack session-stack">
      <div class="question-field">${icons("Search", 17)}<input id="sessionQuery" aria-label="搜索 Codex 对话" autofocus placeholder="搜索标题、日期或会话 ID" spellcheck="false"></div>
      <div class="between session-caption"><span>点开可在本机预览，选好后再导入。</span><small id="sessionCount"></small></div>
      <div class="picker" id="sessionList"></div>
    </div>`,
    btn("pickSession", "从文件选择…", "FolderOpen", "btn grow-0") + btn("close", "取消"),
    true,
  );
  const normalize = (s) => s.normalize("NFKC").toLowerCase();
  function build() {
    const terms = normalize($("sessionQuery").value).trim().split(/\s+/);
    const matched = entries.filter((s) => {
      const text = normalize([s.title, s.date, s.id].join(" "));
      return terms.every((t) => text.includes(t));
    });
    $("sessionCount").textContent = matched.length + " 个对话";
    const list = $("sessionList");
    list.innerHTML =
      matched
        .map(
          (s) => `<button data-a="previewSession" data-id="${esc(s.rel)}">
      <span class="grow session-copy">
       <b title="${esc(s.title || "未命名对话")}">${esc(s.title || "未命名对话")}</b>
       <small title="${esc(s.id)}">${esc(s.date)}${s.title ? "" : "　·　" + esc(s.id.slice(-6))}</small>
      </span>${watching.has(s.id) ? '<small class="session-active">跟踪中</small>' : ""}${icons("ChevronRight", 15)}</button>`,
        )
        .join("") ||
      `<p class="small-info">${entries.length ? "没有找到匹配的对话，试试其他词。" : "暂时没有可添加的对话。"} </p>`;
    list.scrollTop = 0;
  }
  $("sessionQuery").oninput = build;
  build();
}

async function chooseChat() {
  const f = await act({ op: "pick", type: "chat" });
  if (f.cancelled) return;
  chatToken = f.token;
  const r = await act({ op: "chats", token: chatToken }, "正在本机解析导出文件…");
  dialog(
    "选择 ChatGPT 对话",
    `<div class="stack"><p class="sub">只预览所选分支中你发出的文字。</p>
    <input id="chatQuery" autofocus placeholder="搜索对话标题"><div id="chatList" class="picker"></div></div>`,
    btn("close", "取消") + btn("previewChat", "预览发言", "ArrowRight", "btn primary"),
    true,
  );
  const chosen = new Set();
  function build() {
    const q = $("chatQuery").value.toLowerCase();
    $("chatList").innerHTML = r.chats
      .filter((t) => t.title.toLowerCase().includes(q))
      .slice(0, 500)
      .map(
        (t) =>
          `<label><input type="checkbox" value="${t.key}" ${chosen.has(t.key) ? "checked" : ""}><span class="grow break">${esc(t.title)}</span><small>${t.count} 条 · ${esc(t.date)}</small></label>`,
      )
      .join("");
  }
  $("chatList").onchange = (e) => {
    const i = Number(e.target.value);
    if (e.target.checked) chosen.add(i);
    else chosen.delete(i);
  };
  $("chatQuery").oninput = build;
  build();
  preview = { chosen };
}
function chosenRows() {
  return all("[data-row]:checked").map((el) => preview.rows[Number(el.dataset.row)]);
}
function selectionCount() {
  const rows = chosenRows(),
    sz = rows.reduce((a, b) => a + b.text.length, 0);
  const tooMany = sz > 24000 || rows.length > 140;
  $("total").textContent =
    "已选 " + rows.length + " 条 · " + sz.toLocaleString() + " 字" + (tooMany ? "，请缩小范围" : "");
  $("total").classList.toggle("danger", tooMany);
  const track = $("track")?.checked;
  const button = overlay.querySelector('[data-a="import"]');
  button.disabled = tooMany || (!rows.length && !track);
  button.textContent = rows.length ? "自动整理" : track ? "仅跟踪新增发言" : "未选内容";
}
async function showPreview(source, options) {
  const response = await act(
    { op: "preview", source, ...options },
    source === "飞书" ? "正在只读获取所选文档…" : "正在本机加载预览…",
  );
  if (response.excluded) {
    preview = null;
    closeDialog();
    return;
  }
  preview = { source, ...response };
  const watching = D.watch.find((w) => w.id === preview.info?.id);
  if (watching && (watching.readyAt * 1000 > Date.now() || watching.resumed)) {
    const message = watching.resumed
      ? "只预览恢复后的发言，后续会自动整理。"
      : "这是本机预览。首次发现后等 5 分钟再自动整理，也可以直接排除。";
    dialog(
      preview.info.title || watching.title || watching.date + " 的对话",
      `<div class="stack">${notice(message)}
        <div class="picker">${preview.rows.map((r) => `<div class="history-row break"><small>${esc(r.at.slice(0, 16).replace("T", " "))}</small><div>${esc(r.text)}</div></div>`).join("") || '<p class="small-info">目前没有可预览的发言。</p>'}</div></div>`,
      btn("untrack", "排除此对话", "", "ghost danger grow-0", watching.id) + btn("close", "关闭"),
      true,
    );
    return;
  }
  const allowTrack = source === "Codex" && !watching;
  const title =
    source === "Codex"
      ? preview.info.title || watching?.title || preview.info.date + " 的对话"
      : source + " · 预览";
  const warning = preview.skipped ? " 已跳过 " + preview.skipped + " 条疑似含敏感内容的记录。" : "";
  dialog(
    title,
    `<div class="stack">
    ${notice("仅勾选的文字会被整理。启用 DeepSeek 时会发到云端。" + warning, "", "Cloud")}
    <div class="between"><b id="total" class="small"></b><div class="actions">${btn("rowAll", "全选未处理", "", "ghost") + btn("rowNone", "清空", "", "ghost")}</div></div>
    <div class="picker">${preview.rows.map((r, i) => `<label class="${r.seen ? "seen" : ""}"><input type="checkbox" data-row="${i}" ${r.seen ? "disabled" : "checked"}><span class="grow"><small>${esc(r.at.slice(0, 16).replace("T", " "))}${r.seen ? " · 已处理" : ""}</small><div class="scrolltext">${esc(r.text)}</div></span></label>`).join("")}</div>
    ${allowTrack ? '<label class="checkline"><input type="checkbox" id="track"><span><b>持续跟踪这一个会话</b><br><small>之后新增的本人发言会自动整理。取消勾选只导入这一次。</small></span></label>' : watching ? '<p class="small-info">此会话已在跟踪。这里的勾选只影响本次导入。</p>' : ""}
    </div>`,
    btn("close", "取消") + btn("import", "提炼", "", "btn primary"),
    true,
  );
  overlay.querySelector(".dialogbody").onchange = selectionCount;
  selectionCount();
}
function extension() {
  const check = D.webTest ? D.webTest.slice(5, 16).replace("T", " ") : "";
  const live = D.web && check;
  dialog(
    "连接 ChatGPT 网页版",
    `<div class="stack">
    ${notice(live ? "已收到 Chrome 的测试标记 · " + check : "只跟踪你在 Chrome 中单独开启的对话。", "clear", live ? "CircleCheck" : "Puzzle")}
    <div><b>1　${D.web ? "更新或加载扩展" : "准备扩展"}</b>
    <p class="sub">${D.web ? "已有扩展时，点下方「更新扩展文件」，再到 chrome://extensions 点击 Context Garden 的重新加载图标。" : "点「准备扩展」，然后打开 Chrome 的扩展程序页面。"}</p>
    <p class="sub">首次安装时，在 chrome://extensions 开启开发者模式，点「加载已解压的扩展程序」，选择打开的 Extension 文件夹。</p></div>
    <div><b>2　检查连接</b><p class="sub">打开 ChatGPT 的一段对话，点扩展图标和「测试连接」。花园会在下一次检查时确认，不发送聊天内容。</p></div>
    <div><b>3　选择对话</b><p class="sub">点「开始跟踪此对话」。默认包含网页已加载的本人发言，取消勾选只跟踪后续。开启 DeepSeek 时，符合条件的发言会发到云端。</p></div>
    <p class="small-info">关掉网页后不再读取新消息。花园退出期间，已送达的文字暂存在本机队列，下次打开时整理。</p>
    ${D.web ? '<div class="actions">' + btn("copyChrome", "复制扩展页地址", "Copy") + btn("reveal", "打开扩展目录", "FolderOpen", "btn", "extension") + "</div>" : ""}</div>`,
    (D.web ? btn("webOff", "断开连接", "X", "ghost danger grow-0") : "") +
      btn("close", "关闭") +
      btn("webOn", D.web ? "更新扩展文件" : "准备扩展", "Puzzle", "btn primary"),
    true,
  );
}

const calcId = (id) => ({ id, kind: find(id)?.kind, text: find(id)?.text });
async function handle(a, id) {
  if (pageNames.has(a) || a === "library") {
    go(a);
    if (a === "sources") await window.reloadSettings();
    return;
  }
  switch (a) {
    case "close":
      closeDialog();
      preview = null;
      break;
    case "proceed": {
      const next = await confirmedAction();
      closeDialog();
      if (next === "mcp") mcpSetup();
      break;
    }
    case "authorizeMcp":
      if (!exportIds.size) throw Error("请先选择记忆。");
      ask(
        "生成只读 MCP 配置？",
        "允许使用此配置的助手持续读取这 " +
          exportIds.size +
          " 条已收录记忆，包括之后对正文的修改。未选中的记忆和未来新记忆不会开放。这个操作会替换之前的读取范围。",
        "生成配置",
        async () => {
          const r = await act({ op: "mcp", ids: [...exportIds] });
          mcpConfig = r.config;
          return "mcp";
        },
      );
      break;
    case "copyMcp":
      await act({ op: "copy", text: $("mcpText").value });
      break;
    case "copyMcpToml":
      await act({
        op: "copy",
        text:
          "[mcp_servers.context-garden]\ncommand = " +
          JSON.stringify(mcpConfig.command) +
          "\nargs = " +
          JSON.stringify(mcpConfig.args),
      });
      break;
    case "revokeMcp":
      ask("撤销 MCP 读取授权？", "所有使用这份配置的助手将不能继续读取记忆。", "撤销", () =>
        act({ op: "mcp", ids: [] }),
      );
      break;
    case "find":
      search();
      break;
    case "facet":
      focusKind = focusKind === id ? "" : id;
      topicKey = "";
      focusOffset = 0;
      render();
      main.scrollTop = 0;
      break;
    case "facetPage":
      focusOffset = Math.max(0, focusOffset + 3 * Number(id));
      render();
      break;
    case "allTime":
      windowDays = "0";
      focusKind = "";
      render();
      break;
    case "topic":
      topicKey = topicsFor(profileRows())[Number(id)]?.key || "";
      render();
      break;
    case "topicDetail":
      showTopic();
      break;
    case "trace":
      trace(id);
      break;
    case "aboutProfile":
      aboutProfile();
      break;
    case "aboutTopics":
      aboutTopics();
      break;
    case "think":
      if (find(id)) edit("", "随记", reflectionFor(find(id).kind) + "\n");
      break;
    case "thinkTopic":
      if (selectedTopic()) edit("", "随记", "关于「" + selectedTopic().name + "」，我现在的想法是");
      break;
    case "ask":
      if (page !== "home") go("home");
      askMemory();
      break;
    case "askTopic":
      askMemory(selectedTopic());
      break;
    case "takeTopic": {
      const part = selectedTopic();
      if (!part) return;
      go("export");
      packet.mode = "intro";
      packet.topic = "";
      packet.matches = part.rows
        .filter((m) => !m.archived && !pending(m))
        .map((m) => ({ m, reason: "提到“" + part.name + "”" }));
      exportIds = new Set(packet.matches.map((t) => t.m.id));
      packet.manual = true;
      packet.fromTopic = part.name;
      render();
      break;
    }
    case "suggest":
      $("askText").value = id;
      askState.question = id;
      updateMatches();
      $("askText").focus();
      break;
    case "answer":
      await answer();
      break;
    case "archive": {
      const m = find(id);
      if (!m || pending(m)) return;
      const value = !m.archived;
      const change = async () => {
        await act({ op: "archive", id, value });
        exportIds.delete(id);
      };
      if (!value) {
        await change();
        closeDialog();
        return;
      }
      ask(
        "移到「仅回看」？",
        "原文和依据会保留。这条记忆将退出侧写、复盘、给 AI 的背景和 MCP 授权。已有副本与 Git 历史不变。",
        "仅回看",
        change,
      );
      break;
    }
    case "mode":
      packet.mode = id;
      recommend();
      render();
      break;
    case "autoPack":
      recommend();
      drawPacket();
      break;
    case "new":
      showComposer();
      break;
    case "sendNote":
      await sendNote();
      break;

    case "sort":
      oldest = !oldest;
      limit = 45;
      render();
      main.scrollTop = 0;
      break;
    case "day":
      dayFilter = dayFilter === id ? "" : id;
      filter = "";
      srcFilter = "";
      page = "library";
      limit = 45;
      render();
      main.scrollTop = 0;
      break;
    case "noteMenu":
      noteMenu(id);
      break;
    case "copyNote":
      if (find(id)) await act({ op: "copy", text: find(id).text });
      break;
    case "evidence":
      edit(id, "随记", "", true);
      break;
    case "expandNote":
      if (expanded.has(id)) expanded.delete(id);
      else expanded.add(id);
      render();
      break;
    case "edit":
      edit(id);
      break;
    case "save":
      if (!$("text").value.trim()) throw Error("请写点什么再保存。");
      await act({ op: "save", id: editId, autoKind, kind: editKind, text: $("text").value });
      closeDialog();
      break;
    case "accept":
      await act({ op: "save", ...calcId(id) });
      break;
    case "delete":
      if (pending(find(id)))
        ask(
          "忽略这条记忆？",
          "候选和引文将从本机移除，不修改原始对话。重复导入同一发言时不会再生成。",
          "忽略",
          () => act({ op: "delete", id }),
          true,
        );
      else
        ask(
          "删除这条记忆？",
          "将从当前仓库、引文和相关复盘中移除。原始来源、Git 历史及已导出的副本仍会保留。",
          "删除",
          () => act({ op: "delete", id }),
          true,
        );
      break;
    case "more":
      limit += 45;
      render();
      break;
    case "filter":
      filter = filter === id ? "" : id;
      if (page === "review") page = "library";
      dayFilter = "";
      srcFilter = "";
      limit = 45;
      render();
      main.scrollTop = 0;
      break;
    case "period":
      period = id;
      limit = 45;
      render();
      break;
    case "today":
      anchor = D.today;
      render();
      break;
    case "shift":
      if (period === "month") {
        const d = asDate(anchor);
        d.setDate(1);
        d.setMonth(d.getMonth() + Number(id));
        anchor = iso(d);
      } else anchor = plus(anchor, Number(id) * (period === "week" ? 7 : 1));
      if (anchor > D.today) anchor = D.today;
      limit = 45;
      render();
      break;
    case "config":
      await act({ op: "config" });
      break;
    case "probe":
      await act({ op: "probe" }, "正在验证 DeepSeek 连接…");
      break;
    case "reflect": {
      await act({ op: "review", key: periodInfo().key }, "DeepSeek 正在整理复盘…");
      break;
    }
    case "reflectNote":
      edit("", "随记", periodInfo().label + " 复盘 · ");
      break;
    case "sessions":
      await sessions();
      break;
    case "pickSession": {
      const f = await act({ op: "pick", type: "session" });
      if (f.rel) await showPreview("Codex", { rel: f.rel });
      break;
    }
    case "previewSession":
      await showPreview("Codex", { rel: id });
      break;
    case "pickChat":
      await chooseChat();
      break;
    case "previewChat":
      if (!preview.chosen.size) throw Error("请先选择对话。");
      await showPreview("ChatGPT", { keys: [...preview.chosen], token: chatToken });
      break;
    case "pickNote": {
      const f = await act({ op: "pick", type: "note" });
      if (f.token) await showPreview("文件", { token: f.token });
      break;
    }
    case "lark":
      dialog(
        "导入飞书文档",
        `<div class="stack"><input autofocus id="url" placeholder="https://…feishu.cn/docx/…"><p class="sub">只读预览。请仅勾选有权处理的段落。</p></div>`,
        btn("close", "取消") + btn("fetch", "读取预览", "ArrowRight", "btn primary"),
      );
      break;
    case "fetch":
      await showPreview("飞书", { url: $("url").value.trim() });
      break;
    case "rowAll":
    case "rowNone":
      all("[data-row]:not(:disabled)").forEach((el) => (el.checked = a === "rowAll"));
      selectionCount();
      break;
    case "import": {
      const rows = chosenRows(),
        track = !!$("track")?.checked;
      await act({ op: "import", rows, source: preview.source, info: preview.info, track }, "正在整理…");
      preview = null;
      go(rows.length ? "home" : "sources");
      break;
    }
    case "autoNew":
      await act({ op: "autoNew", value: !D.autoNew });
      break;
    case "untrack":
      await act({ op: "untrack", id });
      preview = null;
      if (!overlay.hidden) closeDialog();
      break;
    case "restore":
      await act({ op: "restore", id });
      break;
    case "extension":
      extension();
      break;
    case "webOn":
      await act({ op: "web", value: true });
      extension();
      await act({ op: "reveal", which: "extension" });
      break;
    case "webOff":
      ask(
        "断开网页接收端？",
        "停止接收所有网页对话并删除本机未处理队列。要清除浏览器中的对话授权，请在 Chrome 扩展页面移除扩展。",
        "断开",
        () => act({ op: "web", value: false }),
        true,
      );
      break;
    case "copyChrome":
      await act({ op: "copy", text: "chrome://extensions" });
      break;
    case "format":
      exportFormat = id;
      drawPacket();
      break;
    case "selectAll":
      exportIds = new Set(saved().map((m) => m.id));
      packet.manual = true;
      packet.fromTopic = "";
      drawPacket();
      break;
    case "selectNone":
      exportIds.clear();
      packet.manual = true;
      packet.fromTopic = "";
      drawPacket();
      break;
    case "exportCopy":
    case "exportFile":
      await sendPacket(a === "exportFile");
      break;
    case "pause":
      await act({ op: "pause", value: !D.paused });
      break;
    case "sync":
      await act({ op: "sync" }, "正在检查…");
      break;
    case "reveal":
      await act({ op: "reveal", which: id });
      break;
    case "git":
      await act({ op: "git", value: !D.git });
      break;
    case "change":
      if (D?.web) throw Error("切换仓库前，请先断开当前网页接收端。");
      if (!D) return start(true);
      if ((await act({ op: "pick", type: "root" })).data) go("home");
      break;
    case "rebuild":
      await act({ op: "rebuild" }, "正在更新 Markdown…");
      break;
    case "retry":
      await start();
      break;
  }
}
document.addEventListener("click", (e) => {
  const el =
    e.target.closest("[data-a]") ||
    (e.target.matches("article.mem,.mem-title,.mem-bottom")
      ? e.target.closest("article.mem")?.querySelector(".mem-content")
      : null);
  if (!el || el.disabled || (!overlay.hidden && !overlay.contains(el))) return;
  if (busy) {
    toast("正在处理上一个请求，请稍候。");
    return;
  }
  if (el.dataset.a !== "noteMenu") closeMenu();
  if (el.classList.contains("mem-content") && window.getSelection()?.type === "Range") return;
  handle(el.dataset.a, el.dataset.id || "").catch(fail);
});
document.addEventListener("change", (e) => {
  if (e.target.dataset.ref && askState) {
    const mid = e.target.dataset.ref;
    if (e.target.checked) {
      askState.selected.add(mid);
      askState.skipped.delete(mid);
    } else {
      askState.selected.delete(mid);
      askState.skipped.add(mid);
    }
    resetAnswer();
    countReferences();
    return;
  }
  const id = e.target.dataset.export;
  if (!id) return;
  if (e.target.checked) exportIds.add(id);
  else exportIds.delete(id);
  packet.manual = true;
  packet.fromTopic = "";
  drawPacket();
});
document.addEventListener("keydown", (e) => {
  if (e.isComposing || composing || e.keyCode === 229) {
    if (e.metaKey && e.key === "Enter") e.preventDefault();
    return;
  }
  if (!$("popover").hidden) {
    if (e.key === "Escape") {
      e.preventDefault();
      closeMenu(true);
      return;
    }
    if (["ArrowDown", "ArrowUp"].includes(e.key)) {
      e.preventDefault();
      const options = all("#popover button");
      const i = options.indexOf(document.activeElement);
      options[(i + (e.key === "ArrowDown" ? 1 : -1) + options.length) % options.length].focus();
      return;
    }
  }
  if (e.key === "Enter" && e.metaKey && e.target.id === "draft" && !overlay.hidden) {
    e.preventDefault();
    if (!busy) handle("sendNote", "").catch(fail);
    return;
  }
  if (e.key === "Escape" && !busy && !overlay.hidden) {
    closeDialog();
    preview = null;
  }
  if (e.key === "Enter" && e.metaKey && $("text") && !busy) {
    e.preventDefault();
    handle("save", "").catch(fail);
  }
  if ([" ", "Enter"].includes(e.key) && e.target.matches(".mem-content,.petal")) {
    e.preventDefault();
    if (e.target.matches(".petal")) handle("facet", e.target.dataset.id).catch(fail);
    else e.target.click();
  }
  if (e.key === "Tab" && !overlay.hidden) {
    const items = all(
      "#overlay button:not(:disabled),#overlay input:not(:disabled),#overlay select, #overlay textarea,#overlay summary",
    );
    if (e.shiftKey && document.activeElement === items[0]) {
      e.preventDefault();
      items.at(-1)?.focus();
    } else if (!e.shiftKey && document.activeElement === items.at(-1)) {
      e.preventDefault();
      items[0]?.focus();
    }
  }
});
let startupAttempt = 0;
const loading = main.innerHTML;
function startupMessage(title, desc, retry = false) {
  const choose = btn("change", "选择记忆文件夹", "FolderOpen", "btn primary");
  main.innerHTML = empty(
    title,
    desc,
    '<div class="actions">' + (retry ? btn("retry", "重新尝试", "RefreshCw") : "") + choose + "</div>",
    "Sprout",
  );
}
async function start(choose = false) {
  const attempt = ++startupAttempt;
  main.innerHTML = loading;
  const hint = setTimeout(() => {
    if (!D && attempt === startupAttempt && !busy)
      startupMessage("等待打开本地记忆", "如有系统提示，请允许访问记忆所在的文件夹。也可以直接选取原仓库。");
  }, 2500);
  try {
    if (!choose) await request({ op: "folderAccess" });
    if (attempt !== startupAttempt) return;
    clearTimeout(hint);
    main.innerHTML = loading;
    const result = await act(choose ? { op: "pick", type: "root" } : { op: "load" });
    if (result.cancelled) {
      startupMessage("打开本地记忆", "选择原来的记忆文件夹，或重试上次的位置。", true);
      return;
    }
    setTimeout(window.idleCheck, 1800);
  } catch (e) {
    if (attempt === startupAttempt) startupMessage("暂时无法打开仓库", e.message, true);
  } finally {
    clearTimeout(hint);
  }
}
start();

window.reloadSettings = async () => {
  if (!D || busy || checking || !overlay.hidden) return;
  try {
    const r = await request({ op: "load" });
    refreshData(r);
  } catch (e) {
    fail(e);
  }
};
