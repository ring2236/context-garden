/* Optional UI integration test with temporary vault, no network calls. */
const { chromium } = require("playwright"),
  fs = require("fs"),
  cp = require("child_process"),
  path = require("path"),
  os = require("os"),
  assert = require("node:assert/strict");
const src = path.resolve(__dirname, ".."),
  folder = fs.mkdtempSync(path.join(os.tmpdir(), "garden-check-")),
  root = path.join(folder, "vault");
const driver = [
  "import sys, pathlib,json,os",
  "os.umask(0o077)",
  "sys.path.insert(0,sys.argv[1])",
  "import garden as g",
  "g.LARK=pathlib.Path(sys.executable)",
  "g.HOME=pathlib.Path(sys.argv[2])",
  'g.SUPPORT=g.HOME/"support"',
  'g.SESSIONS=g.HOME/"fake"',
  'db=g.Garden(g.HOME/"vault")',
  "def stub(prompt,schema):",
  ' if schema==g.OBSERVE:return dict(points=[dict(text="可核对的观察。",references=[dict(n=1,excerpt="一条候选笔记")])])',
  ' if schema==g.REFLECT:return dict(summary="完成了测试。",question="下一步呢？")',
  ' return dict(memories=[dict(index=0,explicit=True,quote="云端提炼测试",text="这是一条候选笔记。",kind="项目")])',
  "db.engine.complete=stub",
  "db.engine._secret='test-credential-only'",
  "req=json.load(sys.stdin)",
  'if req["op"]=="seed":',
  ' db.capture([dict(source="Codex",ref="synthetic",at=g.now(),text="云端提炼测试")]);req={"op":"load"}',
  "try:print(g.dumps(db.dispatch(req)))",
  "except g.Error as e:print(g.dumps(dict(error=str(e))))",
].join("\n");
const vault = (req) =>
  JSON.parse(
    cp.execFileSync("/usr/bin/python3", ["-IB", "-c", driver, path.join(src, "Sources"), folder], {
      input: JSON.stringify(req),
    }),
  );
(async () => {
  const browser = await chromium.launch({
    executablePath: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    headless: true,
    args: ["--disable-background-networking", "--disable-component-update", "--no-first-run"],
  });
  try {
    const page = await browser.newPage({ viewport: { width: 915, height: 650 } }),
      errors = [];
    const asks = [];
    let clipboard = "",
      access = "hold",
      releaseCheck,
      loads = 0;
    await page.route(/^https?:/i, (r) => r.abort());
    page.on("pageerror", (e) => errors.push(e.message));
    await page.exposeFunction("callGarden", (payload) => {
      if (payload.op === "folderAccess") {
        if (access === "hold")
          return new Promise((resolve) => {
            releaseCheck = resolve;
          });
        if (access === "denied") return { error: "测试文件夹尚未授权。" };
        return {};
      }
      if (payload.op === "observe") asks.push(payload);
      if (payload.op === "load") loads++;
      if (payload.op === "copy") {
        clipboard = payload.text;
        return { msg: "OK" };
      }
      if (payload.op === "pick") return { cancelled: true };
      const r = vault(payload);
      if (r.data) r.data.name = "Test";
      return r;
    });
    await page.addInitScript(() => {
      window.webkit = {
        messageHandlers: {
          garden: {
            async postMessage({ id, body }) {
              const result = await window.callGarden(body);
              window.gardenReply(id, btoa(unescape(encodeURIComponent(JSON.stringify(result)))));
            },
          },
        },
      };
    });
    vault({ op: "seed" });
    await page.goto("file://" + path.join(src, "Web/index.html"));
    page.setDefaultTimeout(6000);
    const sel = (k) => '[data-a="' + k + '"]',
      click = async (k) => {
        await page.locator(sel(k)).first().click();
        await page.waitForFunction(() => !busy);
      };
    await page.waitForSelector('[data-a="change"]');
    assert.match(await page.innerText("main"), /等待打开本地记忆/);
    assert.equal(loads, 0);
    await click("change");
    assert.match(await page.innerText("main"), /重试上次的位置/);
    releaseCheck({});
    access = "denied";
    await click("retry");
    await page.getByText("测试文件夹尚未授权。").waitFor();
    assert.equal(loads, 0);
    access = "ok";
    await click("retry");
    await page.waitForSelector("#homeQuestion");
    assert.equal(loads, 1);
    assert.equal(await page.locator(".petal").count(), 1);
    assert.equal(await page.locator(".statement .line-text").innerText(), "这是一条候选笔记。");
    assert.ok(fs.readFileSync(path.join(root, "CONTEXT.md"), "utf8").includes("候选笔记"));
    await page.locator(".petal").focus();
    await page.keyboard.press("Enter");
    assert.equal(await page.locator("h1").innerText(), "项目");
    await page.locator(".statement").first().click();
    assert.equal(await page.locator(".trace-source .quote").innerText(), "云端提炼测试");
    await click("close");
    await click("home");
    await page.selectOption("#dayspan", "7");
    await page.fill("#homeQuestion", "我有哪些项目？");
    await page.press("#homeQuestion", "Enter");
    assert.equal(asks.length, 0);
    assert.equal(await page.locator("[data-ref]:checked").count(), 1);
    await page.locator("[data-ref]").uncheck();
    await page.press("#askText", "Enter");
    assert.equal(await page.locator("[data-ref]:checked").count(), 0);
    await page.fill("#askText", "我在做哪些项目？");
    assert.equal(await page.locator("[data-ref]:checked").count(), 0);
    await page.fill("#askText", "我有哪些项目？");
    assert.equal(await page.locator("[data-ref]:checked").count(), 0);
    assert.ok(await page.locator('[data-a="answer"]').isDisabled());
    await page.locator("[data-ref]").check();
    await click("answer");
    assert.equal(asks.length, 1);
    assert.equal(asks[0].selected.length, 1);
    assert.deepEqual(Object.keys(asks[0].selected[0]).sort(), ["at", "id", "kind", "source", "text"]);
    assert.match(await page.innerText("#answer"), /可核对的观察/);
    assert.equal(await page.locator("#answer details").count(), 1);
    await page.locator("#answer summary").click();
    assert.match(await page.innerText("#answer"), /云端提炼测试/);
    assert.equal(vault({ op: "load" }).data.memories.length, 1);
    await page.fill("#askText", "火星旅游计划");
    assert.equal(await page.locator('[data-a="answer"]').isDisabled(), true);
    await click("close");
    await page.fill("#homeQuestion", "");
    await page.evaluate(() => window.navigateNative("new"));
    const input = page.locator("#draft");
    assert.equal(await page.evaluate(() => document.activeElement.id), "draft");
    const note = "<img src=x onerror=alert()> Context & emoji 🌿";
    await input.fill(note);
    await page.selectOption("#draftKind", "经验");
    await input.evaluate((el) => el.setSelectionRange(2, 6));
    const deliver = async (data) =>
      page.evaluate(
        (payload) => window.gardenReply(-1, payload),
        Buffer.from(JSON.stringify({ data })).toString("base64"),
      );
    await deliver({
      ...vault({ op: "load" }).data,
      lastCheck: "2026-12-28T00:00:00+08:00",
      version: "changed",
    });
    assert.equal(await input.inputValue(), note);
    assert.equal(await input.evaluate((el) => el.selectionEnd), 6);
    assert.equal(await page.evaluate(() => document.activeElement.id), "draft");
    await click("close");
    await click("review");
    await click("new");
    assert.equal(await input.inputValue(), note);
    assert.equal(await page.inputValue("#draftKind"), "经验");
    await input.dispatchEvent("compositionstart");
    await input.press("Meta+Enter");
    assert.equal(vault({ op: "load" }).data.memories.length, 1);
    await input.dispatchEvent("compositionend");
    await input.press("Meta+Enter");
    await page.waitForFunction(() => !busy && document.getElementById("overlay").hidden);
    await click("library");
    assert.equal(await page.locator(".mem-content img").count(), 0);
    assert.equal(await page.locator("main .mem").count(), 2);
    assert.equal(vault({ op: "load" }).data.memories.find((m) => m.text === note).kind, "经验");
    await page.selectOption("#kindfilter", "经验");
    assert.equal(await page.locator("main .mem").count(), 1);
    await click("noteMenu");
    await page.locator("#popover [data-a=copyNote]").click();
    await page.waitForFunction(() => !busy);
    assert.equal(clipboard, note);
    await click("timeline");
    await click("day");
    assert.notEqual(await page.inputValue("#datefilter"), "");
    await click("library");
    await page.selectOption("#srcfilter", "Codex");
    assert.equal(await page.locator("main .mem").count(), 1);
    await click("noteMenu");
    await click("evidence");
    assert.equal(await page.locator("#evidence .quote").innerText(), "云端提炼测试");
    await click("close");
    await click("library");
    await click("sort");
    await click("sort");
    await click("find");
    await page.fill("#query", "emoji");
    await page.locator("#hits button").click();
    assert.equal(await page.inputValue("#text"), note);
    await page.fill("#text", "我喜欢绿色。");
    await click("save");
    await click("review");
    await click("reflect");
    assert.match(await page.innerText("main"), /完成了测试/);
    await click("export");
    await page.fill("#task", "一起研究火星旅行");
    assert.equal(await page.locator('[data-a="exportCopy"]').isDisabled(), true);
    await page.fill("#task", "我喜欢绿色");
    assert.equal(await page.locator("[data-export]:checked").count(), 1);
    await click("exportCopy");
    assert.equal(clipboard, await page.textContent(".pack-preview"));
    assert.match(clipboard, /绿色/);
    assert.doesNotMatch(clipboard, /候选笔记|云端提炼测试/);
    await page.locator('[data-a="format"][data-id="json"]').click();
    await click("exportCopy");
    assert.equal(clipboard, await page.textContent(".pack-preview"));
    assert.equal(JSON.parse(clipboard).notes.length, 1);
    assert.equal(JSON.parse(clipboard).task, "我喜欢绿色");
    await page.fill("#task", "");
    await click("mode");
    await click("selectNone");
    await page.locator("[data-export]").first().click();
    await click("exportCopy");
    assert.ok(clipboard.includes("绿色") !== clipboard.includes("候选笔记"));
    await click("authorizeMcp");
    await click("proceed");
    await click("copyMcp");
    const config = JSON.parse(clipboard).mcpServers["context-garden"];
    assert.equal(config.command, "/usr/bin/python3");
    await click("close");
    await click("settings");
    await page.locator("#advanced summary").click();
    await click("revokeMcp");
    await click("proceed");
    assert.equal(vault({ op: "load" }).data.mcp.length, 0);
    await click("library");
    await click("noteMenu");
    await click("archive");
    await click("proceed");
    assert.equal(await page.locator("main .mem").count(), 1);
    await click("history");
    assert.equal(await page.locator("main .mem").count(), 1);
    await click("noteMenu");
    await click("archive");
    await click("library");
    assert.equal(await page.locator("main .mem").count(), 2);
    await click("settings");
    await page.locator('main [data-a="pause"]').click();
    await page.waitForFunction(() => !busy);
    assert.equal(vault({ op: "load" }).data.paused, true);
    await click("sources");
    await page.waitForFunction(() => Boolean(document.querySelector('[data-a="autoNew"]')));
    const trackingSwitch = page.getByRole("switch", { name: "自动跟踪 Codex 新对话" });
    assert.equal(await trackingSwitch.getAttribute("aria-checked"), "true");
    await click("autoNew");
    assert.equal(vault({ op: "load" }).data.autoNew, false);
    await click("autoNew");
    await click("pause");
    const sid = "00000000-aaaa-bbbb-cccc-1234567890ab";
    const created = new Date(),
      stamp = created.toISOString(),
      local = new Date(+created - created.getTimezoneOffset() * 60000).toISOString();
    const folderDay = path.join(folder, "fake", ...local.slice(0, 10).split("-"));
    fs.mkdirSync(folderDay, { recursive: true });
    const name = "rollout-" + local.slice(0, 19).replaceAll(":", "-") + "-" + sid + ".jsonl";
    const rows = [
      {
        type: "session_meta",
        payload: { id: sid, timestamp: stamp, source: "vscode", thread_source: "user" },
      },
      {
        type: "response_item",
        payload: {
          type: "message",
          role: "user",
          content: [{ type: "input_text", text: "等待整理的模拟对话 <img src=x onerror=alert()>" }],
        },
      },
      { type: "event_msg", payload: { type: "task_complete" } },
    ];
    fs.writeFileSync(
      path.join(folderDay, name),
      rows.map((r) => JSON.stringify({ ...r, timestamp: stamp }) + "\n").join(""),
    );
    await click("sync");
    await page.waitForSelector("main .tracked");
    assert.match(await page.innerText("main .tracked"), /模拟对话.*<img/);
    assert.equal(await page.locator("main .tracked img").count(), 0);
    assert.match(await page.innerText("main .tracked"), /后整理/);
    await click("previewSession");
    assert.equal(await page.locator("#overlay [data-a=import]").count(), 0);
    await click("close");
    await click("untrack");
    assert.equal(vault({ op: "load" }).data.excluded.length, 1);
    assert.equal(vault({ op: "load" }).data.watch.length, 0);
    assert.doesNotMatch(await page.innerText("main"), /等待整理的模拟对话/);
    await page.locator("#excluded summary").click();
    await click("restore");
    assert.match(await page.innerText("main .tracked"), /仅跟踪后续/);
    const background = vault({ op: "tick" });
    await page.evaluate(
      (payload) => window.gardenReply(-1, payload),
      Buffer.from(JSON.stringify(background)).toString("base64"),
    );
    assert.match(await page.innerText("main"), /上次检查/);
    await click("lark");
    await click("close");
    await click("extension");
    await click("close");
    fs.mkdirSync(path.join(folder, ".codex"), { recursive: true });
    fs.writeFileSync(
      path.join(folder, ".codex/session_index.jsonl"),
      JSON.stringify({ id: sid, thread_name: "访谈材料 · <img src=x> 校对", updated_at: stamp }) + "\n",
    );
    await click("sessions");
    await page.fill("#sessionQuery", "不存在的词");
    assert.equal(await page.locator("#sessionList button").count(), 0);
    await page.fill("#sessionQuery", "访谈 校对");
    assert.equal(await page.locator("#sessionList button").count(), 1);
    assert.match(await page.innerText("#sessionList b"), /访谈材料/);
    assert.equal(await page.locator("#sessionList img").count(), 0);
    assert.doesNotMatch(await page.innerText("#sessionList"), /00000000/);
    await page.fill("#sessionQuery", sid);
    await page.locator("#sessionList button").click();
    await page.getByText("访谈材料 · <img src=x> 校对", { exact: true }).last().waitFor();
    assert.match(await page.innerText("#dtitle"), /访谈材料/);
    await click("close");
    await click("library");
    await page.locator("main .mem-content").first().click();
    await click("edit");
    await click("delete");
    await click("proceed");
    assert.equal(vault({ op: "load" }).data.memories.length, 1);
    const data = vault({ op: "load" }).data;
    const current = data.memories[0];
    const notes = ["项目", "目标", "偏好", "决定", "经验", "随记"].flatMap((kind, i) =>
      [0, 1, 2, 3].map((j) => ({
        ...current,
        id: (10000 + i * 4 + j).toString(16).padStart(20, "0"),
        kind,
        text:
          (i === 3 ? "访谈" : "老街") +
          "，这是一条长短不一的个人记录，用于验证视图能否容纳不同的中文文本。" +
          i +
          " " +
          j,
      })),
    );
    await click("home");
    await deliver({ ...data, memories: notes });
    assert.equal(await page.locator(".petal").count(), 6);
    await page.locator(".petal .leader text").first().click();
    assert.equal(await page.locator(".statement").count(), 3);
    await page.locator('[data-a=facetPage][data-id="1"]').click();
    assert.equal(await page.locator(".statement").count(), 1);
    await click("home");
    assert.match(await page.innerText(".then-now h2"), /放在一起看/);
    await click("topicDetail");
    assert.ok((await page.locator(".topic-notes button").count()) >= 2);
    await click("close");
    await click("askTopic");
    assert.ok((await page.locator("[data-ref]:checked").count()) <= 8);
    await click("close");
    const topic = await page.locator(".topic.on .term").innerText();
    await click("takeTopic");
    assert.match(await page.innerText("#choices"), /来自/);
    assert.ok((await page.textContent(".pack-preview")).includes(topic));
    await click("home");
    await deliver({
      ...data,
      memories: [
        { ...current, text: "个人目标", kind: "目标" },
        { ...notes[0], text: "开始一段访谈。", kind: "项目" },
      ],
    });
    await page.locator('.petal[data-id="项目"] .leader text').click();
    assert.equal(await page.innerText(".little-note"), "开始一段访谈。");
    await click("home");
    await deliver({ ...data, memories: notes });
    for (const [w, h] of [
      [900, 635],
      [958, 720],
      [1024, 768],
      [1060, 715],
      [1080, 740],
      [1200, 810],
      [1480, 910],
    ]) {
      await page.setViewportSize({ width: w, height: h });
      for (const dest of ["home", "library", "timeline", "review", "export", "sources", "settings"]) {
        await click(dest);
        await page.waitForFunction(() => !busy);
        const bad = await page.evaluate(() =>
          [
            ...document.querySelectorAll(
              "main,#side,.bar,.pagehead,.portrait,.observations,.panel,.connections,.pack-footer,.library-tools,.brand,.pack,.topic,.modes,#packPreview,.answer-text",
            ),
          ]
            .filter((el) => el.scrollWidth > el.clientWidth + 2)
            .map((el) => [el.className || el.id, el.scrollWidth - el.clientWidth]),
        );
        assert.deepEqual(bad, [], w + " " + dest + " overflow " + bad);
      }
    }
    await click("library");
    await deliver({ ...data, memories: [{ ...current, text: "长记忆".repeat(140) }] });
    assert.ok((await page.locator(".mem-content").innerText()).length < 300);
    await click("expandNote");
    assert.equal(await page.locator(".mem-content").innerText(), "长记忆".repeat(140));
    await click("expandNote");
    await click("home");
    await deliver({ ...data, memories: [] });
    assert.equal(await page.locator(".statement").count(), 0);
    assert.equal(await page.locator(".onboard").count(), 1);
    assert.equal(await page.locator(".petal").count(), 0);
    await deliver(data);
    await click("new");
    await input.fill("我希望每周六走访一条老街。");
    await click("sendNote");
    assert.equal(vault({ op: "load" }).data.memories.find((m) => m.text.includes("走访")).kind, "目标");
    await click("new");
    await input.fill("password: synthetic123");
    await click("sendNote");
    assert.equal(await input.inputValue(), "password: synthetic123");
    assert.equal(await page.locator("#toast.bad").count(), 1);
    assert.equal(vault({ op: "load" }).data.memories.length, 2);
    assert.equal(asks.length, 1);
    assert.deepEqual(errors, []);
    console.log(
      "PASS · portrait, petal navigation, topics, private ask and grounded reply, preview fidelity, archive and restore, launch recovery, note creation, IME and draft, day and category, long records, filters, evidence, search, edit, review, JSON and Markdown, MCP, safe display, automatic tracking and exclusion, 49 window layouts.",
    );
  } finally {
    await browser.close();
    fs.rmSync(folder, { recursive: true, force: true });
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
