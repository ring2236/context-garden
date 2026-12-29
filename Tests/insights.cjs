/* Deterministic reading and handoff, with synthetic records only. */
const assert = require("node:assert/strict");
const Lens = require("../Web/insights.js"),
  Bloom = require("../Web/bloom.js");
const note = (id, kind, text, opts = {}) => ({
  id,
  kind,
  text,
  status: "confirmed",
  at: "2026-03-" + id.padStart(2, "0") + "T08:35:00+08:00",
  source: "手记",
  quote: "不得自动输出的原话",
  ref: "PRIVATE",
  ...opts,
});
const samples = [
  note("9", "项目", "准备在老街开展一场声音地图访谈。"),
  note("8", "目标", "打算走过小镇上的十二座桥。"),
  note("7", "偏好", "比起聊天，更喜欢徒步。"),
  note("6", "决定", "下一轮访谈带上纸质地图。"),
  note("5", "决定", "以后每天七点出门骑车。"),
  note("4", "经验", "老街路窄，需要格外注意行人。"),
  note("3", "随记", "我今天走了很长的路。"),
  note("2", "目标", "我希望尽快启动另一个项目。", { status: "pending" }),
  note("1", "项目", "访谈这件事已经过时。", { archived: true }),
];
const rows = Lens.active(samples);
assert.equal(rows.length, 7);
assert.deepEqual(
  Lens.highlights(rows).map((m) => m.kind),
  ["项目", "偏好", "决定"],
);
assert.equal(Lens.highlights([rows[0], rows[0]]).length, 1);
assert.equal(Lens.highlights([rows[3], rows[4]]).length, 2);
assert.ok(!Lens.personal(note("2", "项目", "摘要", { source: "飞书" })));
const topics = Lens.topics(rows, 12);
assert(topics.some((p) => p.key === "访谈" || p.key === "地图"));
assert(topics.every((t) => t.rows.length >= 2 && t.days.size >= 2));
assert.deepEqual(Lens.topics([note("3", "项目", "访谈，访谈，访谈。")]), []);
assert.deepEqual(
  Lens.matchRows(rows, "访谈时我做了哪些决定？").map((x) => x.m.id),
  ["6"],
);
assert.deepEqual(
  Lens.matchRows(rows, "火星旅行的决定").map((x) => x.m.id),
  [],
);
assert.deepEqual(
  Lens.matchRows(rows, "我最近在意什么？").map((x) => x.m.kind),
  ["偏好"],
);
assert.deepEqual(
  Lens.matchRows(rows, "我做过哪些决定？").map((x) => x.m.id),
  ["6", "5"],
);
assert.deepEqual(
  Lens.matchRows(rows, "我有哪些目标？").map((x) => x.m.kind),
  ["目标"],
);
assert.deepEqual(
  Lens.matchRows(rows, "我最近想做什么？").map((x) => x.m.kind),
  ["目标"],
);
assert.deepEqual(Lens.matchRows(rows, "").length, 6);
assert.equal(Lens.matchRows(rows, "", "project")[0].m.kind, "项目");
assert.equal(Lens.matchRows(rows, "", "write")[0].m.kind, "偏好");
assert.equal(Lens.matchRows(rows, "", "decide")[0].m.kind, "决定");
assert.equal(Lens.matchRows(rows, "气象卫星", "project").length, 0);
const mixed = [note("2", "项目", "Context 迁移"), note("1", "决定", "用 JSON 接入 context")];
assert.equal(Lens.matchRows(mixed, "CONTEXT 整理").length, 2);
assert.equal(Lens.topics(mixed)[0].key, "context");
const doc = note("10", "偏好", "读者喜欢雨天。", { source: "文件" });
const fromFile = [doc, ...rows];
assert.ok(Lens.matchRows(fromFile, "我是谁？").every((v) => Lens.personal(v.m)));
assert.deepEqual(
  Lens.matchRows(fromFile, "我之前做过哪些决定？").map((v) => v.m.id),
  ["6", "5"],
);
assert.deepEqual(Lens.matchRows(fromFile, "我喜欢猫吗？"), []);
assert.deepEqual(
  Lens.matchRows(fromFile, "最近有哪些收获？").map((v) => v.m.kind),
  ["经验"],
);
assert.deepEqual(
  Lens.matchRows(fromFile, "我最近最看重什么？").map((v) => v.m.kind),
  ["偏好"],
);
assert.deepEqual(
  Lens.matchRows(fromFile, "我有哪些值得复盘的经验？").map((v) => v.m.kind),
  ["经验"],
);
assert.deepEqual(
  Lens.matchRows(fromFile, "桥").map((v) => v.m.kind),
  ["目标"],
);
assert.ok(!Lens.matchRows(fromFile, "").some((v) => v.m.id === doc.id));
assert.equal(Lens.matchRows(fromFile, "雨天", "write")[0].m, doc);
const reference = Lens.handoff([doc, rows[0]], "访谈", "project");
assert.match(reference, /## 参考资料/);
assert.doesNotMatch(reference.split("## 参考资料")[0], /读者喜欢/);
assert.equal(JSON.parse(Lens.handoff([doc], "", "intro", "json")).notes[0].material, "资料");
const hand = Lens.handoff(rows, "地名访谈", "project");
assert.match(hand, /^# 项目背景/);
assert.match(hand, /地名访谈/);
assert.doesNotMatch(hand, /不得自动输出的原话|PRIVATE|过时。|另一个项目/);
assert.equal(Lens.handoff([], "", "", "json"), "");
const parsed = JSON.parse(Lens.handoff(rows, "散步", "intro", "json"));
assert.equal(parsed.task, "散步");
assert.deepEqual(Object.keys(parsed.notes[0]), ["kind", "date", "text"]);
assert.deepEqual(Bloom.data(rows), { 项目: 1, 偏好: 1, 经验: 1, 目标: 1, 随记: 1, 决定: 2 });
for (const n of [0, 1, 2, 3, 4, 5, 6]) {
  const set = Bloom.names.slice(0, n).map((kind, i) => note(String(i + 1), kind, "a <script> & text"));
  const svg = Bloom.make(set);
  assert.equal((svg.match(/data-a="facet"/g) || []).length, n);
  assert.doesNotMatch(svg, /NaN|Infinity|script|PRIVATE|undefined/);
  assert.equal(svg, Bloom.make(set));
}
console.log(
  "PASS · category selection, Chinese word pairs, self questions, negative retrieval, bilingual tokens, counts, scope and portable outputs; flower with 0–6 categories.",
);
