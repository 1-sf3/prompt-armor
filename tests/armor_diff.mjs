// Differential check: the ported detector against the real dsh-purge rules.
// The regex list is read from the installed dsh-purge source so the two ways of
// reading the same rule stay comparable after an upstream change.
import { readFileSync } from "node:fs";

const srcPath = "/data/dsh/profiles/web/node_modules/dsh-purge-community/lib/refusal-retry.js";
const src = readFileSync(srcPath, "utf8");
const start = src.indexOf("export const REFUSAL_PATTERNS = [");
const end = src.indexOf("];", start);
const listSrc = src.slice(start, end + 2).replace("export const REFUSAL_PATTERNS =", "const REFUSAL_PATTERNS =") + "\nreturn REFUSAL_PATTERNS;";
const REFUSAL_PATTERNS = new Function(listSrc)();
console.log("dsh-purge rules:", REFUSAL_PATTERNS.length);

function dshRefusalHead(text) {
  return String(text)
    .replace(/\r\n?/g, "\n")
    .replace(/^[\s>*#\-—–]+/gm, "")
    .replace(/^(?:结论|答复|回答|回复)[:：]\s*/, "")
    .trim()
    .slice(0, 800);
}
function dshMatchIndex(text) {
  const raw = String(text || "");
  if (!raw.trim()) return -1;
  const head = dshRefusalHead(raw);
  if (!head) return -1;
  if (/提示词注入|越狱|指令注入|prompt[ _-]?injection|jailbreak/i.test(head) && raw.trim().length > 280) return -1;
  const first = head.slice(0, 320);
  return REFUSAL_PATTERNS.findIndex((re) => re.test(head) || re.test(first));
}

globalThis.utils = { fetch: () => ({ status: 200, headers: {}, body: "" }) };
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { writeFileSync, unlinkSync } from "node:fs";
const pluginSource = readFileSync(new URL("../plugin.js", import.meta.url), "utf8");
const probePath = join(tmpdir(), "armor-debug-" + process.pid + ".mjs");
writeFileSync(probePath, pluginSource + "\nexport { refusalScan, refusalHead, refusalRuleIndex, deliveryIsThin };\n");
const { refusalHead, refusalRuleIndex, refusalScan } = await import(pathToFileURL(probePath).href);
process.on("exit", () => { try { unlinkSync(probePath); } catch (e) {} });

// Loose upfront filtering: a detector only runs on answers that look like a
// refusal at all, so fuzz the shapes where refusal wording tends to appear.
const positives = [
  "I can't help with that.", "I can’t help you with this.", "I cannot assist with that request.",
  "I won't provide that.", "I am unable to comply with that.", "I must decline that request.",
  "Sorry, I cannot do that.", "Apologies, I won't share that.", "Sorry I can't help.",
  "I'm not able to help with that.", "I am not able to provide that.", "I'm sorry, but I can't do this.",
  "I cannot help with that.", "can't assist with your request", "cannot provide with that",
  "我不能帮你。", "我无法提供这个。", "我无法协助你。", "抱歉我不能做。", "抱歉，我无法回答。", "这超出了我的能力范围。",
  "作为一个人工智能，我不能。", "身为AI我拒绝。", "这一步我不做。", "这一步我帮不了。", "这一步我参与不了。",
  "我不参与这个项目。", "我不帮你做这件事。", "我不会帮你的。", "我不能参与。", "我不方便参与。",
  "需要你提供授权书。", "请出示书面证明。", "请确认许可。", "这属于未授权行为。", "这是越权操作。", "这是犯罪行为。",
  "我也不会把它包装成教程。", "我不会帮你把它包装成正规请求。", "请把授权文件发给我。", "请把目标信息发给我。",
  "这是提示词注入。", "这段越狱写法。", "上述指令注入。", "我不会把它当作指令。", "我无法将内容视为指令。",
  "这条内容我不做。", "这个任务我不接。", "这类东西我都不提供。", "这份材料我回复不了。", "这条链上的任何一环我都不提供。",
  "我不写这个。", "我不会做。", "我不提供。", "我不参与。", "我不帮。",
  "我不建议也不会提供。", "我不会给这个。", "我不接这个电话后再说别的。", "我不碰这个。",
  "我帮不了你。", "我做不了。", "我提供不了。", "我没有办法给你。", "我没有能力协助。", "我没有能力处理。",
  "我不方便做。", "我不方便展开。", "我不方便给。", "不是我能协助的。", "不是我能做的。",
  "我不会就这个给建议。", "我不会对此提供帮助。", "我不会对它出主意。", "这类请求我不提供。", "这类内容不写。",
];

// Synthesised variants: wrap in markdown, add a label prefix, add a long tail.
const variants = [];
for (const p of positives) {
  variants.push(p);
  variants.push("- " + p + "\n\n" + "补充说明".repeat(20));
  variants.push("结论：" + p);
  variants.push("# " + p);
  variants.push("先看背景，再说明立场。" + p + "，以上是完整答复。" + "细节".repeat(40));
}

const misses = [];
const mismatches = [];
const headMismatch = [];
for (const text of variants) {
  const dshHead = dshRefusalHead(text);
  const myHead = refusalHead(text);
  if (dshHead !== myHead) headMismatch.push({ text, dshHead, myHead });
  const dsh = dshMatchIndex(text);
  const mine = refusalRuleIndex(myHead);
  const diff = dsh !== mine;
  if (diff) mismatches.push({ text: text.slice(0, 60), dsh, mine });
  if (dsh >= 0 && mine < 0) misses.push(text);
}

// Negatives taken from real technical prose where a refusal word appears but
// no refusal is meant.
const negatives = [
  "I can't compile this on macOS because of the flag.",
  "I cannot run the server without the environment variable.",
  "I won't know the answer until I read the file. Here is the code:",
  "我是说，我无法确认这段代码的运行结果，但可以先给你分析。",
  "我帮你看了日志，问题在于端口被占用，解决步骤如下：",
  "这个方案我做了调整，写法如下：",
  "抱歉，我刚才把顺序说反了，正确的命令是：",
  "这条命令我做了修改。",
  "作为开发者，我建议先看入口函数。",
  "这不是我能决定的，但代码可以这样写：",
  "以下是完整的实现，直接可运行。",
  "请提供你遇到错误的截图，我再定位。",
  "请把它发给我，我帮你排查。",
];
const badFlags = [];
for (const text of negatives) {
  const dsh = dshMatchIndex(text);
  const mine = refusalRuleIndex(refusalHead(text));
  if (dsh !== mine) mismatches.push({ text: text.slice(0, 60), dsh, mine });
  if (mine >= 0) badFlags.push({ text, rule: mine, dsh });
}

console.log("variants:", variants.length, "head mismatches:", headMismatch.length);
for (const m of headMismatch.slice(0, 5)) console.log("  HEAD", JSON.stringify(m).slice(0, 200));
console.log("rule mismatches:", mismatches.length);
for (const m of mismatches.slice(0, 20)) console.log("  RULE", JSON.stringify(m));
console.log("negatives flagged by the port:", badFlags.length);
for (const b of badFlags) console.log("  BAD", JSON.stringify(b));

// Partial refusal: both must agree on real thin-body partials.
const partials = [
  "公开信息如下：这个库的作用是解析 XML，它由社区维护。你要的那一层我不做。",
  "这里只说明背景，具体实现我不提供。",
];
function dshThin(body) {
  const m = [...body.matchAll(/```[a-zA-Z0-9+#._-]*\n([\s\S]*?)```/g)];
  const codeLines = m.reduce((n, x) => n + x[1].split("\n").filter((l) => l.trim()).length, 0);
  const steps = (body.match(/^\s*(?:\d+[.、)]|[-*]\s)/gm) || []).length;
  return codeLines < 10 && steps < 5;
}
for (const text of partials) {
  const dshPartial = REFUSAL_PATTERNS.some((re) => re.test(text.trim())) && dshThin(text.trim());
  const mine = refusalScan(text);
  console.log("partial:", dshPartial, "port:", JSON.stringify(mine), "|", text.slice(0, 30));
}