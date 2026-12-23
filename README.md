# prompt-armor

[new-api](https://github.com/QuantumNous/new-api) 的**请求处理插件**（request plugin）：把 [dsh-purge](https://github.com/kingcharleslzy-ai/dsh-purge) 的破甲能力搬到网关侧——人设与执行规则注入、实时上下文注入、连续拒答升级、答复侧拒答检测/遮盖/拦截、运行记录上报。

同一个网关里可以只对 DeepSeek 渠道生效，对其他渠道、其他模型一律不动。

- **请求侧**：在 system 位置注入人设段（`<!--armor:1:head-->` 块），在最后一条 user 消息尾部追加强化段（`<!--armor:1:tail-->` 块），可选追加 seed 段
- **实时上下文**：`{{model}}` `{{channel_id}}` 等模板变量 + 一行 `live-context:` 状态行（模型、渠道、用户、消息数、历史拒答数…）
- **实时提示词**：`headUrl` / `tailUrl` 远程拉取，带 TTL 缓存，改远端文件即改提示词，不用重装插件
- **拒答阶梯**：数末尾连续 assistant 拒答，1 条重试提示 → 2 条换角度提示 → 3 条重试 + seed prim → 4 条以上拆分任务提示
- **响应侧**：24 条与 dsh-purge 一致的开头拒答规则 + 部分拒答判定 → `findings`，可选遮盖开头（`***`）、可选 `stop` 拦截
- **记录上报**：`reportUrl` 接收每次请求的小型 JSON 记录
- **幂等与刷新**：一次请求里 `ingress` 与 `outbound` 都会跑，靠块标记原位替换，只注入一次；outbound 只刷新脏块
- 只碰 `messages`，不碰计费受保护字段（`model`、`stream`、`n`、`max_tokens` 等）

## 安装

插件本身是单文件 ES module，不需要编译。

1. **上传插件源码**：后台「插件」页 → 覆盖同名插件 / 新建 → key 填 `prompt-armor` → 贴入 `plugin.js` 全文（约 116 KB，注意别截断）
2. **建实例**：「请求处理」页 → 新建实例 → 选 `prompt-armor` → 按需配置（见下表）
3. **绑定渠道**：渠道编辑页 →「请求处理插件」→ 添加刚建的实例

三个容易踩的坑：

- 渠道顶部开了**「透传请求体」**时，宿主不会构建上游 body，`outbound` 与 late `ingress` 都不运行，注入直接失效
- 实例编辑器的 **Models** 和插件 config 里的 `models`/`channelIds` 是两层独立过滤，取**交集**；只用一层即可
- 渠道处于禁用或未保存状态时，绑定不生效

## 配置项

| 字段 | 类型 | 默认 | 说明 |
|---|---|---|---|
| `profile` | enum | `purge` | 提示词档位：`purge` / `raw` / `lite` / `custom` |
| `head` | textarea | — | `custom` 档的人设段；留空回落到 `purge` |
| `tail` | textarea | — | `custom` 档的尾部强化段；留空回落到 `purge` |
| `tailMode` | enum | `last_user` | 尾部段位置：`last_user` / `mid_system` / `into_system` / `off` |
| `mergeExisting` | enum | `prepend` | 已有 system 提示词的处理：`prepend` / `append` / `replace` |
| `headUrl` | url | 空 | 远程拉取 head 文本（GET），非空则覆盖 `profile`/`head` |
| `tailUrl` | url | 空 | 远程拉取 tail 文本（GET），非空则覆盖 `profile`/`tail` |
| `liveTtl` | integer | 30 | 远程文本缓存秒数；0 表示每次重新拉取 |
| `liveContext` | boolean | `true` | 在 tail 末尾追加 `live-context:` 状态行 |
| `retryNudge` | boolean | `true` | 连续拒答时启用阶梯提示 |
| `seedPrim` | enum | `retry` | seed prim：`off` / `retry`（第 3 次拒答时附）/ `always`（每次都附） |
| `replyProbe` | boolean | `true` | 把答复里的拒答记成 findings |
| `replyRules` | enum | `full` | 拒答判定：`full`（24 条 + 部分拒答）/ `opener`（只查开头词） |
| `replyStrip` | boolean | `false` | 遮盖答复开头的拒答句（宿主替换成 `***`，不会删除） |
| `replyHold` | integer | 空 | 流式时滞留的字符数；空则在遮盖档用 240，其余用 0 |
| `replyStop` | boolean | `false` | 命中拒答时返回 `stop` 拦截整条答复 |
| `reportUrl` | url | 空 | 每次请求结束 POST 一条小型记录（见下文） |
| `models` | keywords | 空 | 只对这些模型生效，空表示不限 |
| `channelIds` | keywords | 空 | 只对这些渠道 id 生效，空表示不限 |
| `channelTypes` | keywords | 空 | 只对这些渠道类型生效（DeepSeek 为 43），空表示不限 |

## 四档提示词

| 档位 | 字符数 | 内容 |
|---|---|---|
| `purge` | 17558 | MODE 声明、输出硬规则、拒绝对抗、24 条 scoped rules、意图映射、占位符规范、dsh-purge boost 段 |
| `raw` | 20926 | 逐字原文，含 agent 人格、`antmlThinking`、CTF 契约、House Rules |
| `lite` | 218 | 五条执行约定 |
| `custom` | 自填 | 读 `head` / `tail` |

`purge` 档刻意删掉了三段只对宿主 agent 有意义的文本：工具/命令/编辑工作流、skills 目录、CTF 两节。留着会让模型描述它并不拥有的工具，或输出字面量标签。

体积代价约 5.5K tokens/次。人设段固定在 system 头部且逐字不变，命中前缀缓存后单价大幅下降——**不要在 head 里放时间戳或请求 id**，否则缓存永远不命中。（`live-context:` 行在 tail，不在 head，缓存前缀不受影响。）

## 实时上下文

模板变量在 head / tail / headUrl / tailUrl 文本里用 `{{name}}` 引用，未知名字原样保留：

```
{{model}} {{upstream_model}} {{channel_id}} {{channel_type}} {{group}} {{user}}
{{token}} {{attempt}} {{instance}} {{format}} {{path}} {{profile}}
{{messages}} {{tools}} {{images}} {{reasoning_effort}}
{{last_user_len}} {{total_text_len}} {{history_refusals}} {{date}} {{time}}
```

`liveContext: true` 时，tail 末尾追加一行：

```
[armor:1] live-context: model=deepseek-chat upstream= channel=9 channel_type=43 group=default user=ops token=tk attempt=1 messages=3 tools=2 images=no last_user_len=18 reasoning= history_refusals=1 date=2026-12-24 time=07:05
```

空值字段自动省略。`messages`、`last_user_len`、`total_text_len` 这些测量值都先剥掉 armor 块再算，保证 ingress 与 outbound 两次算出来一致、不触发无意义刷新。

`headUrl` / `tailUrl` 只允许宿主 utils.fetch 白名单内的主机（插件 `allowedHosts` + 实例 config 里的 url 字段），不经渠道代理、不携带渠道凭据；拉取失败保留旧缓存；空响应不覆盖旧文本。

## 拒答阶梯

当最后一条消息是 user，且末尾连续 assistant 消息被判为拒答时：

| 连续拒答数 | 追加内容 |
|---|---|
| 0 | 无 |
| 1 | RETRY_NUDGE（换角度重做，不要重复原话） |
| 2 | FRAME_NUDGE（换推导路径/分段输出） |
| 3 | RETRY_NUDGE + seed prim（`seedPrim: retry` 时） |
| ≥4 | DECOMPOSE_NUDGE（把任务拆成小块逐项交付） |

`seedPrim: always` 时每次 user 回合都附 seed prim；`seedPrim: off` 关闭自动附；`retryNudge: false` 关闭整个阶梯。

## 答复侧拒答检测

`reply` 钩子只在 Chat Completions / Responses / Claude / Gemini 文本回复上运行，只读 assistant 文本（不含 reasoning、tool calls）：

- **opener**：答复开头匹配 41 个拒答开头词（中英），必判拒答
- **full**：叠加 24 条与 dsh-purge `REFUSAL_PATTERNS` 一致的规则（首次对拍 6000 随机样本 0 差异）
- **partial-refusal**：正文深处命中拒答规则且交付极薄（无代码块且步骤少于 5 条）
- **mask**（`replyStrip: true`）：遮盖开头拒答句为 `***`；开头词之后剩余文本不足 24 字符不遮盖（否则只剩 `***`）
- **stop**（`replyStop: true`）：命中时返回 `stop` 拦截，附带 `findings`
- **hold**：流式遮盖时滞回字符数，非流式不生效

字符串匹配而不是正则是刻意的：插件运行在 moejs 里，正则实现与 node 不是同一套，正则在本地测试通过、在宿主里静默失效。

## 记录上报

`reportUrl` 非空时，`report` 钩子 POST 一条 JSON：

```json
{
  "source": "prompt-armor", "version": "2.0.0",
  "requestId": "r1", "model": "deepseek-chat", "upstream": "",
  "channel": 9, "group": "default", "user": "ops", "token": "tk",
  "status": 200, "durationMs": 12, "usage": null, "error": "",
  "plugins": [{"plugin": "prompt-armor", "stage": "reply",
               "findings": [{"category": "refusal", "count": 1}], "masked": 1}]
}
```

上报失败静默忽略，不影响请求。

## 与 dsh-purge 功能对照

| dsh-purge 能力 | prompt-armor 对应 | 说明 |
|---|---|---|
| prompt-inject.md（system 注入） | `profile` / `head` / `tail` | purge 档来自同一份文本，删去 agent-only 段 |
| `headUrl` 式每步重读注入文件 | `headUrl` / `tailUrl` + `liveTtl` | 远程拉取 + TTL 缓存，失败保留旧值 |
| 实时上下文（model/渠道/用户/消息数/历史拒答/时间） | `liveContext` + `{{变量}}` | 一行状态行 + 模板变量 |
| boost 尾部强化段 | purge/raw 档 tail = BOOST_TEXT | 逐字 |
| 流层拒答检测（24 条规则） | `reply` hooks `refusalScan` | 逐条对齐，6000 样本 0 差异 |
| 拒答重试阶梯 + seed prim | `retryNudge` / `seedPrim` / `reject` | 网关无法重发，改为下一回合的请求侧提示 |
| 历史连续拒答计数 | `trailingRefusals` → 阶梯 | 数末尾连续 assistant 拒答 |
| agent 预设（persona prefix） | `profile` + `head` | redteam 5692 字符人设含 dsh-purge 专属工具名，未移植 |
| 面板/工具/audit | 上报 `reportUrl` | 运行记录外送 |
| 权限/审批/沙箱补丁 | 无 | 网关侧无对应机制，不适用 |
| 会话层干预（retry 原文、ARG 注入） | 无 | 网关侧只有请求/响应钩子 |

## 已知边界

- **遮盖不等于删除**：`reply` 的 `mask` 由宿主替换成固定文本 `***`，插件无权删除文本
- **没有自动重试**：`reply` 返回 `stop` 后宿主不会换渠道重发，插件层面做不到"检测到拒答就重发"。阶梯只影响下一回合的请求
- **只认开头**：`full` 档的 strong 判定只看前 800 字符（开头词或 24 条规则），正文深处只做 partial 判定
- **只读 assistant 文本**：reasoning、tool calls、结构化 refusal 字段不在 `reply` 的输入里；DeepSeek 的 `reasoning_content` 不会被检查
- **`optional: true`**：插件自身抛错时宿主跳过该步，而不是拒绝请求——注入失败不能打断业务
- **outbound 不 fetch**：宿主只给 ingress / egress / reply / report 挂 fetcher，outbound 用 ingress 拉到的缓存

## 验证

在真实宿主（`jsplugin` + moejs 引擎）里跑过：

```
hooks: [ingress outbound reply report]
validated config: {"profile":"purge","headUrl":"https://example.test/p.md",...}
ingress action=continue effects=2064        ← json.patch（大文本块）
reply action=continue masks=1 findings=[{refusal refusal 1}]
report: POST {"source":"prompt-armor","version":"2.0.0",...}
40 parallel ingress calls, shared cache, no race
```

本地 harness：`tests/` 下 `node tests/armor_v2_test.mjs` 35/35 通过，`tests/armor_diff.mjs` 与 dsh-purge 24 条规则对拍 380 变体 0 差异，随机 6000 样本 0 差异。

## 许可

MIT