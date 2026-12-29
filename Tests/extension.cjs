// Real extension files and isolated fake tabs. No access to a browser profile or network.
const vm = require("node:vm"),
  fs = require("node:fs"),
  path = require("node:path"),
  assert = require("node:assert/strict");
const { webcrypto } = require("node:crypto");
const src = (n) => fs.readFileSync(path.join(__dirname, "..", "Extension", n), "utf8");
const id = "inldjbhnodfdamekiohofomglanfjgdn",
  grant = "fixture-only",
  url = (x) => "https://chatgpt.com/c/" + x;
const first = "thread-001",
  second = "thread-002",
  third = "thread-003";
let active = url(first),
  tabUrl,
  pending,
  stored = {},
  sent = [],
  ticks = [],
  content,
  worker,
  turns = [],
  streaming = false,
  reads = 0;
let now = 10000,
  handlers = {},
  navigation = { addEventListener: (k, f) => (handlers[k] = f) };
class Clock extends Date {
  static now() {
    return now;
  }
}
const chrome = {
  storage: {
    local: {
      get: async (k) => ({ [k]: structuredClone(stored[k]) }),
      set: async (o) => Object.assign(stored, structuredClone(o)),
      remove: async (k) => delete stored[k],
    },
  },
  tabs: { get: async () => ({ url: tabUrl || active, pendingUrl: pending }) },
  runtime: {
    id,
    getURL: (file) => "chrome-extension://" + id + "/" + file,
    onMessage: { addListener: (f) => (worker ? (content = f) : (worker = f)) },
    sendNativeMessage: async (h, m) => {
      assert.equal(h, "com.contextgarden.capture");
      sent.push(structuredClone(m));
      return m.type === "test" ? { ok: true, ticket: "fixture-ticket" } : { ok: true };
    },
    sendMessage: (msg) =>
      new Promise((resolve) =>
        worker(
          msg,
          { id, url: url(first), tab: { url: active, id: 51 }, origin: "https://chatgpt.com", frameId: 0 },
          resolve,
        ),
      ),
  },
};
function node(role, txt, mid, alt = false) {
  return {
    dataset: alt ? { turn: role } : { messageAuthorRole: role, messageId: mid },
    get innerText() {
      reads++;
      return txt;
    },
    closest: (q) => (q.includes("turn-id") && alt ? { dataset: { turnId: mid } } : null),
    matches: (q) => q.includes("article"),
    querySelector(q) {
      return alt && q.includes("pre-wrap") ? this : null;
    },
  };
}
function pair(txt, mid, alt = false) {
  return [node("user", txt, mid, alt), node("assistant", "不采集的回答", "a" + mid, alt)];
}
function load() {
  const env = {
    chrome,
    location: {
      get href() {
        return active;
      },
    },
    window: { navigation, addEventListener: (k, f) => (handlers[k] = f) },
    URL,
    Date: Clock,
    TextEncoder,
    crypto: webcrypto,
    setInterval: (f) => ticks.push(f),
    clearInterval: () => {},
    document: { readyState: "complete", querySelectorAll: () => turns, querySelector: () => streaming },
  };
  vm.createContext(env);
  for (let i = 0; i < 2; i++) {
    vm.runInContext(src("common.js"), env);
    vm.runInContext(src("capture.js"), env);
  }
}
const query = (op, extra = {}) =>
  new Promise((res) =>
    content(
      { op, id: new URL(active).pathname.split("/").at(-1), grant, ...extra },
      { id, url: chrome.runtime.getURL("popup.html") },
      res,
    ),
  );
function navigate(to) {
  handlers.navigate({ destination: { url: to } });
  active = to;
  handlers.currententrychange();
}
async function settle() {
  await query("status");
  now += 800;
  return query("status");
}
async function tick() {
  now += 6500;
  await ticks[0]();
}
(async () => {
  const ctx = { chrome, URL, importScripts: (n) => vm.runInContext(src(n), ctx) };
  vm.createContext(ctx);
  vm.runInContext(src("worker.js"), ctx);
  turns = pair("未选中的历史", "u1");
  load();
  assert.equal(ticks.length, 1);
  assert.ok((await settle()).ready);
  await tick();
  assert.equal(reads, 0);
  assert.equal(sent.length, 0);
  assert.ok((await query("test")).ok);
  assert.deepEqual(sent.pop(), { type: "test", grant });
  assert.equal(reads, 0);
  await query("start", { include: false });
  await tick();
  assert.equal(sent.length, 0);
  turns.push(node("user", "第一条新增消息", "u2"));
  await tick();
  await tick();
  assert.equal(sent.length, 0);
  turns.push(node("assistant", "回答", "a2"));
  streaming = true;
  await tick();
  assert.equal(sent.length, 0);
  streaming = false;
  await tick();
  await tick();
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0].items, ["第一条新增消息"]);
  // URL changes first, old transcript stays on screen during an animation.
  navigate("https://chatgpt.com/g/g-p-project/c/" + second);
  assert.equal((await settle()).ready, false);
  assert.ok((await query("start", { include: true })).error);
  turns.push(...pair("混合渲染期不可发送", "u3", true));
  await tick();
  assert.equal(sent.length, 1);
  turns = pair("只允许第二段", "u3", true);
  assert.ok((await settle()).ready);
  const before = reads;
  await tick();
  assert.equal(reads, before);
  assert.equal(sent.length, 1);
  assert.equal((await query("start", { include: true })).enabled, true);
  assert.deepEqual(sent.at(-1).items, ["只允许第二段"]);
  assert.equal(sent.at(-1).id, second);
  await tick();
  assert.equal(sent.length, 2);
  // A virtualized timeline without its old anchor cannot silently send history.
  const older = turns;
  turns = pair("滚动后更早的发言", "u0");
  await tick();
  await tick();
  assert.equal(sent.length, 2);
  assert.ok((await query("status")).attention);
  turns = [...older, ...pair("继续同步", "u4")];
  await tick();
  tabUrl = url(third);
  await tick();
  assert.equal(sent.length, 2);
  tabUrl = undefined;
  pending = url(first);
  await tick();
  assert.equal(sent.length, 2);
  pending = undefined;
  await tick();
  assert.deepEqual(sent.at(-1).items, ["继续同步"]);
  await query("stop");
  turns.push(...pair("停止后", "u5"));
  await tick();
  await tick();
  assert.equal(sent.length, 3);
  navigate("https://chatgpt.com/");
  turns = [];
  handlers.pageshow();
  turns = pair("刚创建的会话", "u6");
  navigate(url(third));
  assert.ok((await settle()).ready);
  assert.equal((await query("status")).enabled, false);
  const count = sent.length;
  turns = Array.from({ length: 144 }, (_, i) => pair("第" + i + "条", "u-" + i)).flat();
  turns.push(...pair("长".repeat(24001), "big"), ...pair("末尾", "last"));
  await settle();
  await query("start", { include: true });
  assert.deepEqual(
    sent.slice(count).map((b) => b.items.length),
    [140, 5],
  );
  assert.equal(sent.at(-1).items.at(-1), "末尾");
  assert.ok(sent.slice(count).every((b) => b.items.every((t) => !t.includes("不采集的回答"))));
  assert.match((await query("status")).status, /跳过/);
  await tick();
  assert.equal(sent.length, count + 2);
  const item = {
    type: "capture",
    items: ["越权内容"],
    id: third,
    since: stored["track:" + third].since,
    grant,
  };
  for (const who of [
    { id: "other" },
    { frameId: 5 },
    { url: "https://example.org/" },
    { origin: "https://example.org" },
  ]) {
    assert.ok(
      (
        await new Promise((done) =>
          worker(item, { id, frameId: 0, url: active, tab: { id: 51, url: active }, ...who }, done),
        )
      ).error,
    );
  }
  for (const invalid of [{ grant: "invalid" }, { id: second }, { since: "expired" }]) {
    assert.ok((await chrome.runtime.sendMessage({ ...item, ...invalid })).error);
  }
  assert.equal(sent.length, count + 2);
  await query("stop");
  // Current ChatGPT markup can have no message IDs at all. A repeated
  // short reply must never re-queue earlier content after a future-only opt-in.
  turns = [...pair("继续", ""), ...pair("未选择的旧内容", ""), ...pair("继续", "")];
  await settle();
  await query("start", { include: false });
  await tick();
  assert.equal(sent.length, count + 2, "repeated prompts moved the checkpoint into history");
  turns.push(...pair("这才是新增的内容", ""), ...pair("继续", ""));
  await tick();
  await tick();
  assert.deepEqual(sent.at(-1).items, ["这才是新增的内容", "继续"]);
  await tick();
  assert.equal(sent.length, count + 3);
  console.log(
    "PASS · no message reads before opt-in, fresh turns, generation, history, same-tab transitions, project URLs, stale tabs, repeated prompts, anchors, chunking, deduplication, stop, worker authorization and text-free diagnostics.",
  );
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
