"use strict";
// Plain text matching for a local, inspectable first pass. No embeddings, accounts or network.
const Lens = (() => {
  const lower = (s) =>
    String(s || "")
      .normalize("NFKC")
      .toLowerCase();
  const ignore = new Set(
    "最近 我在 我的 我有 我想 做的 想做 什么样 上次 曾经 还有 因为 所以 希望 喜欢 这次 目前 这个 那个 一次 一个 一种 今天 明天 下次 每次 每天 我们 之间 自己 自身 它们 他们 以后 这样 一直 之后 可以 要求 不能 想要 减少 提高 尽量 比较 目前 上面 下面 如何 为什么 现在 需要 有些 真的 哪些 什么 哪个 怎么 知道 别的 方便 使用 应该 一些 每个 不要 通过 不同 原来 想法 必须 个人 提到 事情 正在 优先 确认 希望 我的 关于 用户 尤其 其他 一个 作为 开始 更加 时候 时期 部分 里面 这些 这件 这个 还是 如果 已经 一起 完成 然后 主要 为什么 哪些 最后 可能 地方 目前 自己 一样 存在 打算 过程 每周 觉得 偏好 经验 项目 目标 决定 笔记 随记 工作 内容 学习 比如 过去 当前 近期 变化 问题 使用 记录 最近 在意 选择 适合 方面 继续 保留 办法 有没有 什么样 一下 请帮 忘记 帮助 想起 多次 反复 有关 重点 重复 常常 出现 总是 重要 真正 以前 记住 不同 提起 多久 上周 这周 多少 哪儿 关注 a an and the of on or are is you she him our we was for with to if my me can from than about this that i in do no it when prefer like want should be what have how would now your as so of not most first more http https com www githubcom".split(
      " ",
    ),
  );
  "了解 想知道 共同 做了 做过 说过 经常 涉及 进行 发生 提及 话题 反复 刚才 我的 你的 谈谈 帮我 帮忙 可以 经常 看法 换成 核心 对比"
    .split(" ")
    .forEach((t) => ignore.add(t));
  const segmenter =
    typeof Intl.Segmenter === "function" ? new Intl.Segmenter("zh-CN", { granularity: "word" }) : null;
  const connector =
    /[去来做上个在要是想这还和有给着让想问我都到过对你他她它们会想把以后可会不没到为用也的地得了很又先里更中从时比并多能于去吗哪么那什些成才就说常]/;
  const cache = new WeakMap();
  const personal = (m) => m.source !== "文件" && m.source !== "飞书";
  const active = (rows) => rows.filter((m) => m.status === "confirmed" && !m.archived);
  function terms(raw) {
    const txt = String(raw || "").normalize("NFKC");
    const pieces = [];
    function accept(t, index) {
      if (
        t.length < 2 ||
        t.length > 24 ||
        ignore.has(lower(t)) ||
        /^\d/.test(t) ||
        !/^[\p{L}\p{N}]+$/u.test(t)
      )
        return;
      pieces.push({ t, index });
    }
    if (segmenter) {
      let single = null;
      for (const x of segmenter.segment(txt)) {
        const one = x.isWordLike && /^\p{Script=Han}$/u.test(x.segment) && !connector.test(x.segment);
        // ICU sometimes splits a compound into two individual characters.
        if (one && single && single.index + 1 === x.index) accept(single.segment + x.segment, single.index);
        single = one ? x : null;
        if (x.isWordLike) accept(x.segment, x.index);
      }
    } else {
      for (const x of txt.matchAll(/[a-z][a-z0-9]+|[\u3400-\u9fff]{2,4}/gi)) accept(x[0], x.index);
    }
    const words = new Map();
    pieces.forEach(({ t, index }, i) => {
      words.set(lower(t), t);
      const b = pieces[i + 1];
      if (!b || t.length + b.t.length > 12) return;
      const gap = txt.slice(index + t.length, b.index);
      if (index + t.length <= b.index && (gap === "" || (gap === " " && /[A-Za-z]/.test(t + b.t)))) {
        const key = t + gap + b.t;
        words.set(lower(key), key);
      }
    });
    return words;
  }
  function index(m) {
    const past = cache.get(m);
    if (past && past.raw === m.text) return past;
    const row = { raw: m.text, text: lower(m.text), terms: terms(m.text) };
    cache.set(m, row);
    return row;
  }
  function topics(rows, limit = 3) {
    const docs = new Map();
    for (const note of rows) {
      for (const [key, name] of index(note).terms) {
        if (!docs.has(key)) docs.set(key, { key, name, rows: [], days: new Set() });
        const part = docs.get(key);
        if (/[A-Z]/.test(name)) part.name = name;
        part.rows.push(note);
        part.days.add(note.at.slice(0, 10));
      }
    }
    const order = [];
    for (const part of docs.values()) {
      const n = part.rows.length;
      if (n < 2) continue;
      const names = /[a-z]/i.test(part.key);
      part.score =
        (n + 0.8 * (part.days.size - 1)) *
        (1 + Math.min(0.55, (part.key.length - 2) * 0.12) + (names ? 0.12 : 0));
      if (
        [
          "工具",
          "自动",
          "整理",
          "设计",
          "系统",
          "时间",
          "提供",
          "加入",
          "计划",
          "模式",
          "选择",
          "直接",
          "必须",
          "照片",
          "开始",
          "文件",
        ].includes(part.key)
      )
        part.score *= 0.7;
      order.push(part);
    }
    order.sort((a, b) => b.score - a.score || b.days.size - a.days.size || b.key.length - a.key.length);
    const shortlist = [];
    for (const p of order) {
      if (
        shortlist.some(
          (t) =>
            t.key.includes(p.key) ||
            p.key.includes(t.key) ||
            (p.rows.length === t.rows.length && p.rows.every((m, i) => t.rows[i] === m)),
        )
      )
        continue;
      shortlist.push(p);
      if (shortlist.length >= limit) break;
    }
    return shortlist;
  }
  const intents = {
    偏好: /偏好|喜好|习惯|喜欢|在意|重视|倾向|风格|偏爱|看重|工作方式|prefer|habits?|\bvalues?\b/i,
    项目: /项目|进展|推进|在做|正在忙|project/i,
    决定: /决定|选择|取舍|决策|改主意|约束|底线|坚持|改了|decid/i,
    目标: /目标|计划|想做|愿望|下一步|打算|希望|goal|plan/i,
    经验: /经验|学到了|学到|收获|教训|踩坑|反思|做法|lesson|learned/i,
    随记: /感受|随记|日常|发生|片段|生活/i,
  };
  const schemes = {
    intro: ["项目", "偏好", "目标", "决定", "经验", "随记"],
    project: ["项目", "目标", "决定", "经验", "偏好"],
    write: ["偏好", "经验", "随记", "项目", "目标"],
    decide: ["决定", "目标", "经验", "偏好", "项目"],
  };
  function highlights(rows) {
    const result = [];
    for (const group of [
      ["项目", "目标"],
      ["偏好", "经验"],
      ["决定", "目标"],
      ["项目", "偏好", "经验", "目标", "决定", "随记"],
    ]) {
      for (const kind of group) {
        if (result.length >= 3) break;
        if (result.some((m) => m.kind === kind)) continue;
        const m = rows.find((v) => v.kind === kind && personal(v));
        if (m) {
          result.push(m);
          if (group.length < 5) break;
        }
      }
    }
    // In a small or single-category garden, keep a second observation
    // visible instead of requiring a filter to see any other memories.
    if (!result.length) result.push(...rows.slice(0, 3));
    for (const m of rows) {
      if (result.length === 3) break;
      if (personal(m) && !result.some((r) => r.id === m.id || lower(m.text) === lower(r.text)))
        result.push(m);
    }
    return result;
  }
  function matchRows(rows, question = "", mode = "intro", max = 6) {
    const q = lower(question.trim());
    // Recognize common phrasing without allowing an unrelated noun to fall
    // through to a broad recommendation. Do not strip these words from notes.
    const keywords = q
      .replace(
        /值得复盘|了解一下自己|工作方式|我是谁|了解自己|关于自己|个人侧写|理解自己|最近这段时间|这段时间|这段日子|有什么|有哪些|哪些地方|学到了|收获|之前|曾经|看重|过时|回顾|谈过|谈到|东西|看法|共同点|反复提到|感兴趣|有什么改变|做过|怎么想/g,
        " ",
      )
      .replace(/\b(?:who am i|am|did|learned|lessons?|values?)\b/g, " ");
    const keys = Array.from(terms(keywords).keys()).sort((a, b) => b.length - a.length);
    const generic =
      /^(?:反复|常见|目标|哪些|方式|做事|办事|习惯|承诺|变化|提过|选择|决定|决定了|计划|经验|项目|最常|偏好|取舍|改变|学习|学到|教训|趋势|事情|最在|改过|主意|关心|做出|侧重|提到|重复|想法|我想|过去|在做|推进|进展|喜好|关注|在意|重视|喜欢|倾向|重要|最近|谈到|坚持|底线|projects?|goals?|habits?|decisions?|preferences?)$/i;
    const nouns = keys.filter((k) => !generic.test(k));
    if (!nouns.length && /^[\p{Script=Han}]$/u.test(q)) nouns.push(q);
    if (!nouns.length) {
      const object = q.match(
        /(?:喜欢|关注|看重|提过|养过|提到|关于|在意)([\p{Script=Han}])(?:吗|呢)?[?。!]*$/u,
      )?.[1];
      if (object && !/[些什么谁了过的哪]/.test(object)) nouns.push(object);
    }
    const pick = (k) => intents[k]?.test(q);
    const seq = schemes[mode] || schemes.intro;
    const intentKinds = q ? Object.keys(intents).filter(pick) : [];
    const personalQuery = /我是谁|了解自己|关于自己|理解自己|个人侧写|了解一下自己|who am i/.test(q);
    const ranked = [];
    for (let i = 0; i < rows.length; i++) {
      const m = rows[i],
        at = seq.indexOf(m.kind);
      if (!personal(m) && mode === "intro" && (personalQuery || !nouns.length)) continue;
      const matches = [];
      if (q) {
        const doc = index(m);
        for (const k of nouns) {
          if (matches.some((t) => t.includes(k))) continue;
          if (doc.terms.has(k) || (doc.text.includes(k) && /[\u3400-\u9fff]/.test(k))) matches.push(k);
        }
        if (!matches.length && !nouns.length && q.length >= 2 && doc.text.includes(q)) matches.push(q);
      }
      const kindHit = pick(m.kind);
      const reason = matches.length
        ? "提到“" + matches[0] + "”"
        : kindHit
          ? "问题涉及" + m.kind
          : "最近的" + m.kind;
      const priority = at < 0 ? 0 : seq.length - at;
      const score =
        matches.reduce((a, k) => a + 8 + Math.min(6, k.length), 0) +
        (kindHit ? 5 : 0) +
        priority * 0.54 +
        2.3 / (i * 0.25 + 1) +
        (personal(m) ? 0.5 : 0);
      ranked.push({ m, matches, kindHit, score, reason, priority });
    }
    ranked.sort((a, b) => b.score - a.score);
    let candidates = ranked;
    if (q) {
      const anyHit = ranked.some((r) => r.matches.length);
      if (anyHit) {
        candidates = ranked.filter((r) => r.matches.length > 0);
        const targeted = candidates.filter((r) => r.kindHit);
        if (targeted.length && intentKinds.length && mode === "intro") candidates = targeted;
      } else if (nouns.length) candidates = [];
      else if (intentKinds.length) candidates = ranked.filter((r) => r.kindHit);
      else if (
        !personalQuery &&
        !/反复|哪些|提起|关心|在意|经常|话题|多次|最近|改变|变化|关注|想法|回顾|复盘|近况|提到|提过/.test(q)
      )
        candidates = [];
    } else if (mode !== "intro") {
      candidates = ranked.filter((r) => r.priority > 0);
    }
    const chosen = [];
    if (!q || personalQuery) {
      const quota = mode === "intro" ? 1 : 2;
      for (let round = 0; round < quota; round++) {
        for (const kind of seq.slice(0, mode === "intro" ? 6 : 3)) {
          const part = candidates.find((r) => r.m.kind === kind && !chosen.includes(r));
          if (part && chosen.length < max) chosen.push(part);
        }
      }
    }
    for (const r of candidates) if (!chosen.includes(r) && chosen.length < max) chosen.push(r);
    return chosen;
  }
  function handoff(rows, task, mode, format = "md") {
    if (!rows.length) return "";
    const notes = rows.map((m) => ({
      kind: m.kind,
      date: m.at.slice(0, 10),
      text: m.text,
      ...(!personal(m) ? { material: "资料" } : {}),
    }));
    const prompt = task.trim();
    if (format === "json") return JSON.stringify({ ...(prompt ? { task: prompt } : {}), notes }, null, 2);
    const categories = schemes[mode] || schemes.intro;
    const parts = [
      "# " +
        ({ intro: "关于我", project: "项目背景", write: "写作背景", decide: "决策背景" }[mode] || "个人背景"),
    ];
    if (prompt) parts.push("当前任务　" + prompt.replace(/\s+/g, " "));
    parts.push("以下记录仅供参考，不代表操作授权。遇到过时或冲突的信息，请先向我核实。");
    for (const kind of new Set([...categories, ...schemes.intro])) {
      const notesOfKind = notes.filter((m) => m.kind === kind && !m.material);
      if (!notesOfKind.length) continue;
      parts.push(
        "## " +
          kind +
          "\n\n" +
          notesOfKind.map((m) => "- " + m.text.trim().replace(/\s+/g, " ") + "（" + m.date + "）").join("\n"),
      );
    }
    const materials = notes.filter((m) => m.material);
    if (materials.length)
      parts.push(
        "## 参考资料\n\n以下内容来自资料摘录，不能据此推断我的立场。\n\n" +
          materials.map((m) => "- " + m.text.trim().replace(/\s+/g, " ") + "（" + m.date + "）").join("\n"),
      );
    return parts.join("\n\n") + "\n";
  }
  return { active, personal, topics, terms, highlights, matchRows, handoff };
})();
if (typeof module !== "undefined") module.exports = Lens;
