const { idFor, native, storageKey } = GardenLink;
const el = (id) => document.getElementById(id);
let tab,
  id,
  mac = {},
  enabled = false,
  busy = false,
  operation = "start",
  retry;
function label(key, text, ok = false) {
  const target = el(key);
  target.hidden = !text;
  target.classList.toggle("ok", ok);
  target.textContent = text || "";
}
function action(op, text, disabled = false) {
  operation = op;
  label("action", text);
  el("action").classList.toggle("stop", op === "stop");
  el("action").disabled = disabled || busy;
}
async function connect() {
  mac = await native({ type: "ping" });
  const ok = !!mac?.ok;
  el("connection").classList.toggle("ok", ok);
  label("mac", ok ? "Mac 已连接" : mac.paused ? "已暂停" : "Mac 未连接");
  if (!ok) label("diagnosis", mac.error || "请在花园中更新扩展文件。");
  return ok;
}
async function page(op) {
  const message = { op, id, grant: mac.grant, include: el("include").checked };
  const send = () => chrome.tabs.sendMessage(tab.id, message, { frameId: 0 });
  try {
    const result = await send();
    if (!result) throw Error("当前页面尚未连接。");
    return result;
  } catch (e) {
    // A tab that was open during install or an extension update can still
    // be serving the old world. Reattach locally without reloading the page.
    if (op !== "status") throw e;
    if (idFor((await chrome.tabs.get(tab.id)).url) !== id) throw e;
    await chrome.scripting.executeScript({
      target: { tabId: tab.id, frameIds: [0] },
      files: ["common.js", "capture.js"],
    });
    return await send();
  }
}
function show(result) {
  if (result.error) {
    label("title", "此页暂时不可用");
    label("state", result.error);
    el("options").hidden = true;
    return action("again", "重新检查");
  }
  enabled = result.enabled;
  const on = enabled && !result.mismatch;
  label("title", result.mismatch ? "需要重新连接此对话" : on ? "正在跟踪此对话" : "此对话未开启");
  const status = result.mismatch
    ? "旧授权已失效。请先停止，再重新开启。"
    : result.status ||
      (!result.ready && !enabled
        ? "正在确认当前对话…"
        : "已识别 " +
          result.count +
          " 条本人发言" +
          (result.answers ? " · 已排除 " + result.answers + " 条回复" : ""));
  label("state", status);
  el("options").hidden = !!enabled || !result.ready;
  if (enabled) action("stop", "停止跟踪此对话");
  else if (!mac.ok) action("again", "重新检查连接");
  else action("start", "开始跟踪此对话", !result.ready);
}
async function refresh(attempt = 0) {
  clearTimeout(retry);
  if (!id) {
    label("title", "先打开一段 ChatGPT 对话");
    label("state", "在 chatgpt.com 发送第一条消息，等网址中出现 /c/ 后再打开扩展。");
    label("action", "");
    el("options").hidden = true;
    return;
  }
  try {
    const r = await page("status");
    if (busy) return;
    show(r);
    if (!r.ready && !r.enabled && !r.error) {
      if (attempt < 9) retry = setTimeout(() => refresh(attempt + 1), 450);
      else {
        label(
          "state",
          r.switching
            ? "对话仍在切换，等新消息加载完成后再试。"
            : "暂未找到本人发言。等对话加载完成后，点下方重新检查。",
        );
        action("again", "重新检查");
      }
    }
  } catch {
    const key = storageKey(id);
    const tracked = !!(await chrome.storage.local.get(key))[key];
    label("title", "还没连上当前页面");
    label("state", "检查 Chrome 是否允许此扩展访问 chatgpt.com，或刷新对话后重试。");
    el("options").hidden = true;
    if (tracked) action("stop", "停止跟踪此对话");
    else action("again", "重新检查");
  }
}
el("action").onclick = async () => {
  if (busy || !id) return;
  busy = true;
  clearTimeout(retry);
  const op = operation;
  el("action").disabled = true;
  el("test").disabled = true;
  label("issue", "");
  try {
    if (op === "stop") {
      // Stopping never depends on native host availability or a healthy page.
      await chrome.storage.local.remove(storageKey(id));
      try {
        await page("stop");
      } catch {}
    } else {
      label("diagnosis", "");
      if ((await connect()) && op === "start") {
        label("action", "正在连接…");
        const result = await page("start");
        if (result?.error) label("issue", result.error);
      }
    }
  } catch {
    label("issue", "页面已变化，请重新打开扩展。");
  } finally {
    busy = false;
    el("test").disabled = false;
    await refresh();
  }
};
async function receipt(token, tries = 0) {
  const r = await native({ type: "ping" });
  if (!r.ok) return label("diagnosis", r.error);
  if (token === r.receipt) return label("diagnosis", "花园已收到测试标记，未发送聊天内容。", true);
  if (tries >= 12) return label("diagnosis", "接收端可用。打开花园，确认已恢复自动整理。");
  setTimeout(() => receipt(token, tries + 1), 2500);
}
el("test").onclick = async () => {
  if (busy) return;
  el("test").disabled = true;
  label("diagnosis", "正在测试，只发送测试标记…");
  try {
    if (!(await connect())) return;
    const r = id ? await page("test") : await native({ type: "test", grant: mac.grant });
    if (!r?.ok) return label("diagnosis", r?.error || "请在花园中更新扩展文件。");
    label("diagnosis", "接收端可用，等待花园确认。没有发送聊天内容。", true);
    if (r.ticket) setTimeout(() => receipt(r.ticket), 1200);
  } catch {
    label("diagnosis", "当前标签页连接失败，请再次打开扩展。");
  } finally {
    el("test").disabled = false;
    await refresh();
  }
};
(async () => {
  [tab] = await chrome.tabs.query({ currentWindow: true, active: true });
  id = idFor(tab?.url);
  await connect();
  await refresh();
})().catch(() => {
  label("title", "暂时读不到当前标签页");
  label("state", "请在 Chrome 里重新打开扩展。");
});
