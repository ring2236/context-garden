// Standalone integration fixture. Only a local HTML file in an isolated
// browser profile, a fake tab URL and a temporary rules-only Mac vault.
// The production content, worker, popup, native host and Python sync run.
const { chromium } = require("playwright");
const fs = require("node:fs"),
  path = require("node:path"),
  os = require("node:os"),
  cp = require("node:child_process"),
  assert = require("node:assert/strict"),
  vm = require("node:vm");
const root = fs.mkdtempSync(path.join(os.tmpdir(), "garden-extension-")),
  src = path.resolve(__dirname, ".."),
  bundle = path.join(root, "Sources");
fs.cpSync(path.join(src, "Sources"), bundle, { recursive: true });
fs.cpSync(path.join(src, "Extension"), path.join(bundle, "Extension"), { recursive: true });
const driver = String.raw`
import os,json,sys,pathlib
os.umask(0o077)
p=pathlib.Path(sys.argv[1]).resolve()
sys.path.insert(0,str(p/'Sources'))
import garden as g
g.HOME=p
g.SUPPORT=p/'support'
g.SESSIONS=p/'synthetic'
g.write(g.SUPPORT/'config.ini','[organize]\nmode = rules\n')
db=g.Garden(p/'vault')
db.s.update(git=False,autoNew=False)
assert not db.engine.enabled and db.engine.rules_only
db.dispatch(json.load(sys.stdin))
print(g.dumps(dict(queue=len(db.batches()),notes=[dict(source=n["source"],body=n["text"]) for n in db.confirmed.values()],pending=len(db.s["inbox"]),receipt=bool(db.receipt()))))
`;
const run = (req) =>
  JSON.parse(
    cp.execFileSync("/usr/bin/python3", ["-IB", "-c", driver, root], { input: JSON.stringify(req) }),
  );
const ext = path.join(root, "support", "Chrome", "Extension"),
  script = (f) => fs.readFileSync(path.join(ext, f), "utf8");
const id = fs.readFileSync(path.join(bundle, "extension-id.txt"), "utf8").trim(),
  origin = "chrome-extension://" + id + "/";
const chat = "https://chatgpt.com/c/fixture-one";
const posted = [];
function sendNativeMessage(name, msg) {
  assert.equal(name, "com.contextgarden.capture");
  const payload = Buffer.from(JSON.stringify(msg)),
    header = Buffer.alloc(4);
  header.writeUInt32LE(payload.length);
  const frame = cp.execFileSync(path.join(root, "support/Chrome/host.py"), [origin], {
    input: Buffer.concat([header, payload]),
  });
  assert.equal(frame.readUInt32LE(0), frame.length - 4);
  if (msg.type === "capture") posted.push([...msg.items]);
  if (msg.type === "test") assert.deepEqual(Object.keys(msg).sort(), ["grant", "type"]);
  return JSON.parse(frame.subarray(4));
}
let listener;
const store = {},
  storage = {
    local: {
      get: async (k) => ({ [k]: structuredClone(store[k]) }),
      set: async (pair) => Object.assign(store, structuredClone(pair)),
      remove: async (k) => delete store[k],
    },
  };
const worker = {
  URL,
  chrome: {
    runtime: { id, sendNativeMessage, onMessage: { addListener: (f) => (listener = f) } },
    storage,
    tabs: { get: async () => ({ url: chat }) },
  },
  importScripts: (f) => vm.runInContext(script(f), worker),
};

const user = (text, cn = false) =>
  `<section><h4 class="sr-only"></h4><div><div class="whitespace-pre-wrap">${text}</div></div><div><button aria-label="${cn ? "复制消息" : "Copy message"}"></button></div></section>`;
const answer = `<section><h4 class="sr-only">ChatGPT said:</h4><div class="markdown"><h4>You said:</h4><div class="whitespace-pre-wrap">我喜欢这条来自回答的句子。</div><button aria-label="Copy message"></button></div><button aria-label="Read aloud"></button></section>`;
const fakeOne = "我喜欢访谈时先听对方把话说完。",
  fakeTwo = "我计划在秋天记录老城的声音。",
  fakeThree = "我决定把第一版提纲印成卡片。";
const mock = `<!doctype html><html><head><meta charset="utf-8"></head><body>
<nav>${user("我喜欢侧栏上的文字。")}</nav><main>
<section hidden>${user("我喜欢在隐藏的旧对话里写字。")}</section>
<h4 class="sr-only">ChatGPT is thinking</h4>
<h4 class="sr-only">ChatGPT said:</h4>
<h4 class="sr-only">ChatGPT tools</h4>
<section><h4 class="sr-only"></h4><pre class="whitespace-pre-wrap">我喜欢这段示例程序。</pre><button aria-label="Copy message"></button></section>
<section><h4 class="sr-only"></h4><div class="whitespace-pre-wrap">我希望跳过不明确的来源。</div><button aria-label="Copy"></button></section>
<section><h4 class="sr-only">ChatGPT said:</h4><div class="whitespace-pre-wrap">我喜欢这段与用户共用按钮的回答。</div><button aria-label="Copy message"></button></section>
${user(fakeOne)}${answer}${user(fakeTwo, true)}${answer}
</main><form><div class="whitespace-pre-wrap" contenteditable="true">我想把草稿留在这里。</div></form></body></html>`;
(async () => {
  let browser;
  try {
    const setup = run({ op: "web", value: true });
    assert.equal(setup.queue, 0);
    assert.equal(setup.notes.length, 0);
    vm.createContext(worker);
    vm.runInContext(script("worker.js"), worker);
    const testfile = path.join(root, "fixture.html");
    fs.writeFileSync(testfile, mock);
    browser = await chromium.launch({
      executablePath: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
      headless: true,
      args: ["--disable-background-networking", "--disable-component-update", "--no-first-run"],
    });
    const ctx = await browser.newContext({ offline: true });
    await ctx.route(/^https?:/i, (r) => r.abort());
    const tab = await ctx.newPage(),
      popup = await ctx.newPage(),
      errors = [];
    for (const page of [tab, popup]) {
      page.setDefaultTimeout(6000);
      page.on("pageerror", (e) => errors.push(e.message));
      for (const key of Object.keys(storage.local))
        await page.exposeFunction("store_" + key, storage.local[key]);
      await page.addInitScript(
        ({ id, origin }) => {
          const local = {
            get: (k) => window.store_get(k),
            remove: (k) => window.store_remove(k),
            set: (o) => window.store_set(o),
          };
          Object.assign(window.chrome, {
            storage: { local },
            runtime: {
              id,
              getURL: (k) => origin + k,
              onMessage: { addListener: (f) => (window.receive = f) },
            },
          });
        },
        { id, origin },
      );
    }
    await tab.exposeFunction(
      "forward",
      (msg) =>
        new Promise((resolve) =>
          listener(
            msg,
            { id, url: chat, frameId: 0, tab: { id: 4 }, origin: "https://chatgpt.com" },
            resolve,
          ),
        ),
    );
    await tab.goto(require("node:url").pathToFileURL(testfile).href);
    await tab.evaluate(
      ({ common, capture, chat }) => {
        window.virtualTab = { href: chat };
        let wall = 5000;
        const clock = class extends Date {
          static now() {
            return wall;
          }
        };
        chrome.runtime.sendMessage = (msg) => window.forward(msg);
        window.turnReads = 0;
        const d = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "innerText");
        Object.defineProperty(HTMLElement.prototype, "innerText", {
          ...d,
          get() {
            window.turnReads++;
            return d.get.call(this);
          },
        });
        new Function("location", "Date", "setInterval", common + "\n" + capture)(
          window.virtualTab,
          clock,
          (f) => {
            window.check = f;
            return 1;
          },
        );
        window.advance = async () => {
          wall += 6500;
          await window.check();
        };
      },
      { common: script("common.js"), capture: script("capture.js"), chat },
    );
    const tick = () => tab.evaluate(() => window.advance());
    const append = (html) =>
      tab.evaluate((html) => document.querySelector("main").insertAdjacentHTML("beforeend", html), html);
    await tick();
    assert.equal(await tab.evaluate(() => window.turnReads), 0);
    assert.equal(posted.length, 0);
    await popup.exposeFunction("sendToTab", (msg) =>
      tab.evaluate(
        (msg) =>
          new Promise((resolve) =>
            window.receive(msg, { id: chrome.runtime.id, url: chrome.runtime.getURL("popup.html") }, resolve),
          ),
        msg,
      ),
    );
    await popup.exposeFunction("sendNative", sendNativeMessage);
    await popup.addInitScript((chat) => {
      chrome.tabs = {
        get: async () => ({ url: chat }),
        query: async () => [{ id: 4, url: chat }],
        sendMessage: async (i, m) => window.sendToTab(m),
      };
      chrome.runtime.sendNativeMessage = (name, msg) => window.sendNative(name, msg);
    }, chat);
    await popup.goto(require("node:url").pathToFileURL(path.join(ext, "popup.html")).href);
    const waitAction = (txt) =>
      popup.waitForFunction((t) => {
        const b = document.querySelector("#action");
        return b && !b.disabled && !b.hidden && b.textContent === t;
      }, txt);
    const start = "开始跟踪此对话",
      stop = "停止跟踪此对话";
    await waitAction(start);
    assert.match(await popup.innerText("#state"), /已识别 2 条本人发言.*已排除 3 条回复/);
    await popup.click("#test");
    await popup.getByText(/等待花园确认/).waitFor();
    const check = run({ op: "tick" });
    assert.ok(check.receipt);
    assert.deepEqual(check.notes, []);
    assert.equal(check.queue, 0);
    await popup.getByText(/已收到测试标记/).waitFor();
    assert.equal(await tab.evaluate(() => window.turnReads), 0);
    // Opt in to future turns only, then test the background check.
    await popup.uncheck("#include");
    await popup.click("#action");
    await waitAction(stop);
    await tick();
    assert.deepEqual(posted, []);
    await append(user(fakeThree));
    await tick();
    await tick();
    assert.deepEqual(posted, []);
    await append(answer);
    await tick();
    await tick();
    assert.deepEqual(posted, [[fakeThree]]);
    assert.equal(run({ op: "load" }).queue, 1);
    const archived = run({ op: "tick" });
    assert.equal(archived.queue, 0);
    assert.equal(archived.pending, 0);
    assert.deepEqual(archived.notes, [{ body: fakeThree, source: "ChatGPT" }]);
    await popup.click("#action");
    await waitAction(start);
    await append(user("我希望停止后不再传输这段话。") + answer);
    await tick();
    await tick();
    assert.deepEqual(posted, [[fakeThree]]);
    // Explicit history selection, including a duplicate of a received turn.
    await popup.check("#include");
    await popup.click("#action");
    await waitAction(stop);
    assert.deepEqual(posted.at(-1), [fakeOne, fakeTwo, fakeThree, "我希望停止后不再传输这段话。"]);
    const confirmed = run({ op: "sync" });
    assert.equal(confirmed.queue, 0);
    assert.equal(confirmed.notes.length, 4);
    assert.equal(fs.readdirSync(path.join(root, "vault", "记忆")).filter((n) => n.endsWith(".md")).length, 4);
    await tick();
    await tick();
    assert.equal(posted.length, 2);
    assert.deepEqual(errors, []);
    console.log(
      "PASS · offline Chrome fixture → actual popup, parser and worker → native host → temporary Markdown. Receipt, opt-in, assistant exclusion, new turns, stop, history and deduplication verified.",
    );
  } finally {
    if (browser) await browser.close();
    fs.rmSync(root, { force: true, recursive: true });
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
