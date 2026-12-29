importScripts("common.js");
const { idFor, origin, storageKey, native } = GardenLink;
const switched = { error: "对话刚刚切换，请等当前对话加载完成。" };
async function route(message, sender) {
  if (
    !message?.id ||
    sender.id !== chrome.runtime.id ||
    sender.frameId !== 0 ||
    !Number.isInteger(sender.tab?.id) ||
    !sender.url ||
    new URL(sender.url).origin !== origin ||
    (sender.origin && sender.origin !== origin)
  )
    return switched;
  const { id, type, grant } = message;
  if (!grant || typeof grant !== "string") return { error: "请从扩展重新连接。" };
  if (type === "capture") {
    const key = storageKey(id);
    const cfg = (await chrome.storage.local.get(key))[key];
    if (!cfg || cfg.grant !== grant || cfg.since !== message.since) return { error: "跟踪已停止，未发送。" };
    if (!Array.isArray(message.items) || !message.items.length) return { error: "没有可整理的发言。" };
  } else if (type !== "test") return { error: "不支持这个操作。" };
  // The sender's document can predate a same-document history change. Check
  // the current live tab and its pending destination just before dispatch.
  const tab = await chrome.tabs.get(sender.tab.id);
  if (idFor(tab.url) !== id || (tab.pendingUrl && idFor(tab.pendingUrl) !== id)) return switched;
  if (type === "test") return native({ type, grant });
  return native({ type, id, items: message.items, grant });
}
chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  route(msg, sender)
    .then(reply)
    .catch(() => reply(switched));
  return true;
});
