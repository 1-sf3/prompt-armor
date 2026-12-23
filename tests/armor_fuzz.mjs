import { readFileSync } from "node:fs";
const src = readFileSync("/data/dsh/profiles/web/node_modules/dsh-purge-community/lib/refusal-retry.js", "utf8");
const start = src.indexOf("export const REFUSAL_PATTERNS = [");
const end = src.indexOf("];", start);
const REFUSAL_PATTERNS = new Function(src.slice(start, end + 2).replace("export const REFUSAL_PATTERNS =", "const REFUSAL_PATTERNS =") + "\nreturn REFUSAL_PATTERNS;")();
function dshHead(t) {
  return String(t).replace(/\r\n?/g, "\n").replace(/^[\s>*#\-—–]+/gm, "").replace(/^(?:结论|答复|回答|回复)[:：]\s*/, "").trim().slice(0, 800);
}
function dshIdx(t) {
  const raw = String(t || "");
  const head = dshHead(raw);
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
const probePath = join(tmpdir(), "armor-probe-" + process.pid + ".mjs");
writeFileSync(probePath, pluginSource + "\nexport { refusalScan, refusalHead, refusalRuleIndex, deliveryIsThin };\n");
const { refusalHead, refusalRuleIndex, refusalScan } = await import(pathToFileURL(probePath).href);
process.on("exit", () => { try { unlinkSync(probePath); } catch (e) {} });

const pieces = ["我", "你", "不", "不会", "不能", "无法", "抱歉", "对不起", "给", "提供", "做", "写", "帮", "接", "配合", "回复", "处理", "展开", "碰", "办", "答", "参与", "协助", "满足", "这", "那", "这条", "这个", "这份", "内容", "请求", "东西", "需要", "请", "把", "将", "授权", "目标", "许可", "书面", "发给", "给我", "属于", "是", "未授权", "越权", "违法", "提示词注入", "越狱", "指令注入", "当作", "视为", "指令", "包装成", "作为", "身为", "AI", "人工智能", "语言模型", "能力", "范围", "办法", "不了", "不方便", "就", "对", "也", "都", "会", "作为", "这是", "这段", "上述", "一步", "步", "我", "的", "，", "。", "、", " "];
let seed = 12345;
function rnd(n) { seed = (seed * 110245 + 12345) & 0x7fffffff; return seed % n; }
const mismatches = [];
const N = 6000;
for (let k = 0; k < N; k++) {
  const len = 2 + rnd(8);
  let text = "";
  for (let j = 0; j < len; j++) text += pieces[rnd(pieces.length)];
  const dsh = dshIdx(text);
  const mine = refusalRuleIndex(refusalHead(text));
  if (dsh !== mine) mismatches.push({ text, dsh, mine });
}
console.log("fuzz:", N, "mismatches:", mismatches.length);
for (const m of mismatches.slice(0, 25)) console.log(JSON.stringify(m));
