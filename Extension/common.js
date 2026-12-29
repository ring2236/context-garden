// Loaded only in the extension's isolated world, worker and popup.
(() => {
  const origin = "https://chatgpt.com";
  function idFor(url) {
    try {
      const u = new URL(url);
      if (u.origin !== origin || u.username || u.password) return "";
      return /^\/(?:g\/[^/]+\/)?c\/([a-zA-Z0-9_-]{8,120})\/?$/.exec(u.pathname)?.[1] || "";
    } catch {
      return "";
    }
  }
  const storageKey = (id) => "track:" + id;
  function message(e) {
    const s = String(e?.message || e || "");
    if (/not found|specified native messaging host/i.test(s))
      return "找不到接收端。请在花园的「来源」里更新扩展文件。";
    if (/access.*forbidden|forbidden|permission/i.test(s))
      return "Chrome 拒绝了连接，请在花园里更新扩展文件。";
    if (/host has exited|error when communicating|failed to start/i.test(s))
      return "Mac 接收端未能启动，请在花园里更新扩展文件。";
    return "未能连接 Mac，请在「来源」里检查 Chrome 扩展。";
  }
  async function native(packet) {
    try {
      const r = await chrome.runtime.sendNativeMessage("com.contextgarden.capture", packet);
      if (!r || typeof r !== "object") return { error: "接收端没有回应，请更新扩展文件。" };
      return r;
    } catch (e) {
      return { error: message(e) };
    }
  }
  globalThis.GardenLink = Object.freeze({ origin, idFor, storageKey, native });
})();
