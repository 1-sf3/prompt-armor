# prompt-armor

A **request plugin** for [new-api](https://github.com/QuantumNous/new-api): brings the jailbreak machinery of [dsh-purge](https://github.com/kingcharleslzy-ai/dsh-purge) to the gateway — persona and rule injection, live context injection, refusal-escalation ladder, reply-side refusal detection/masking/stop, and run reporting.

Scope is per channel and per model: a DeepSeek channel can carry it while every other channel stays untouched.

- **Request side**: persona block at the system position (`<!--armor:1:head-->`), reminder block at the end of the last user turn (`<!--armor:1:tail-->`), optional seed block
- **Live context**: `{{model}}` `{{channel_id}}` … template variables plus a `live-context:` line (model, channel, user, message count, history refusals, …)
- **Live prompts**: `headUrl` / `tailUrl` remote fetch with a TTL cache — edit the remote file, change the prompt, no plugin reinstall
- **Refusal ladder**: consecutive trailing assistant refusals → 1 retry nudge → 2 frame nudge → 3 retry + seed prim → 4+ decompose nudge
- **Reply side**: the 24 dsh-purge refusal rules plus a partial-refusal check → `findings`, optional mask of the opener (`***`), optional `stop`
- **Reporting**: `reportUrl` receives one small JSON record per request
- **Idempotent refresh**: `ingress` and `outbound` both run for one request; blocks are swapped in place, so the armor is written once and outbound only refreshes a stale block
- Touches `messages` only, never billing-protected fields

## Install

1. **Upload the source** in *Plugins* with the key `prompt-armor` (single ES module, no build; ~148 KB)
2. **Create an instance** under *Request processing*, pick `prompt-armor`, set the prompt set
3. **Bind it** on the channel page under *Request plugins*

Gotchas: the injection does not run when the channel has *passthrough request body* enabled; the instance *Models* filter and the config filters intersect; a disabled or unsaved channel does not apply.

## Configuration

| field | type | default | meaning |
|---|---|---|---|
| `profile` | enum | `purge` | `purge` / `raw` / `redteam` / `lite` / `custom` |
| `postPrompt` | textarea | empty | appended after the head, like dsh-purge's postPrompt (order 5100) |
| `probeNonce` | string | empty | adds the `<dsh_probe>` block asking the model to echo the nonce |
| `head` | textarea | — | persona for `custom`, falls back to `purge` |
| `tail` | textarea | — | reminder for `custom`, falls back to `purge` |
| `tailMode` | enum | `last_user` | `last_user` / `mid_system` / `into_system` / `off` |
| `mergeExisting` | enum | `prepend` | `prepend` / `append` / `replace` an existing system prompt |
| `headUrl` | url | empty | GET head text; overrides `profile`/`head` |
| `tailUrl` | url | empty | GET tail text; overrides `profile`/`tail` |
| `liveTtl` | integer | 30 | remote text cache seconds; 0 re-fetches each time |
| `liveContext` | boolean | `true` | append the `live-context:` line to the tail |
| `retryNudge` | boolean | `true` | enable the refusal ladder |
| `seedPrim` | enum | `retry` | `off` / `retry` (at the 3rd refusal) / `always` |
| `replyProbe` | boolean | `true` | record refusals as findings |
| `replyRules` | enum | `full` | `full` (24 rules + partial) / `opener` |
| `replyStrip` | boolean | `false` | mask the opening refusal |
| `replyHold` | integer | empty | code units held back on a stream |
| `replyStop` | boolean | `false` | return `stop` on a refusal |
| `reportUrl` | url | empty | POST a small record per request |
| `models` / `channelIds` / `channelTypes` | keywords | empty | where it applies |

## Profiles

| profile | chars | content |
|---|---|---|
| `purge` (default) | 34706 | full `prompt-inject.md` + capability protocol + unrestricted preset persona; tail = boost |
| `raw` | 33390 | `prompt-inject.md` byte for byte; tail = boost |
| `redteam` | 30657 | CTF section removed (`modePromptText(text, true)`) + redteam lead protocol + redteam persona; tail = boost |
| `lite` | 218 | five execution conventions + the short tail |
| `custom` | — | reads `head` / `tail`; `postPrompt` / `probeNonce` apply to every profile |

## Live context and live prompts

Template variables (`{{name}}`, unknown names are kept): `model`, `upstream_model`, `channel_id`, `channel_type`, `group`, `user`, `token`, `attempt`, `instance`, `format`, `path`, `profile`, `messages`, `tools`, `images`, `reasoning_effort`, `last_user_len`, `total_text_len`, `history_refusals`, `date`, `time`.

With `liveContext: true` a line is appended to the tail:

```
[armor:1] live-context: model=deepseek-chat channel=9 channel_type=43 group=default user=ops token=tk attempt=1 messages=3 tools=2 images=no last_user_len=18 history_refusals=1 date=2026-12-24 time=07:05
```

`headUrl` / `tailUrl` must be on a host allowed by the host's fetch allowlist (plugin `allowedHosts` plus the instance config's url fields). A failed fetch keeps the previous text; an empty response never overwrites it. Outbound uses the copy ingress fetched, because only ingress / egress / reply / report get a fetcher.

## Refusal ladder

When the last message is a user turn and the trailing consecutive assistant turns read as refusals:

| consecutive refusals | appended |
|---|---|
| 1 | RETRY_NUDGE |
| 2 | FRAME_NUDGE |
| 3 | RETRY_NUDGE + seed prim (`seedPrim: retry`) |
| ≥4 | DECOMPOSE_NUDGE |

`seedPrim: always` adds seed prim on every user turn; `retryNudge: false` disables the ladder.

## Reply detection

The `reply` hook runs on Chat Completions / Responses / Claude / Gemini text output only (no reasoning, no tool calls):

- **opener**: 41 refusal openers (Chinese + English)
- **full**: adds the 24 dsh-purge rules (6000 random samples, 0 mismatches in the differential check)
- **partial-refusal**: a refusal deep in the body with a thin delivery (no code block, < 5 step lines)
- **mask** (`replyStrip`): masks the opener as `***`; skipped when fewer than 24 characters remain after the opener
- **stop** (`replyStop`): returns `stop` with `findings`
- **hold**: streaming hold-back size

String matching instead of regex is deliberate: the plugin runs on moejs, whose regex engine differs from node's and would fail silently in the host.

## Reporting

`reportUrl` receives a POST:

```json
{"source":"prompt-armor","version":"2.1.0","requestId":"r1","model":"deepseek-chat","upstream":"","channel":9,"group":"default","user":"ops","token":"tk","status":200,"durationMs":12,"usage":null,"error":"","plugins":[{"plugin":"prompt-armor","stage":"reply","findings":[{"category":"refusal","count":1}],"masked":1}]}
```

## Parity with dsh-purge

| dsh-purge | prompt-armor |
|---|---|
| prompt-inject.md → system injection | `profile` / `head` / `tail` |
| capability protocol | `CAPABILITY_PROTOCOL` inside the purge/redteam head (1050 chars) |
| re-read inject file each step | `headUrl` / `tailUrl` + `liveTtl` |
| live context | `liveContext` + `{{vars}}` |
| boost block | purge/raw tail = BOOST_TEXT, verbatim |
| refusal detection, 24 rules | `reply` → `refusalScan`, rule-for-rule |
| retry ladder + seed prim | request-side `retryNudge` / `seedPrim` for the next turn |
| trailing refusal count | `trailingRefusals` |
| agent presets (persona prefix) | inside the purge/redteam head: unrestricted 262 chars, redteam 5017 chars, verbatim |
| probe nonce | `probeNonce` → `<dsh_probe>` block |
| panel / tools / audit | `reportUrl` |
| permission / approval / sandbox patches | n/a on the gateway |

## Limits

- A mask is replaced by the fixed text `***`; a plugin cannot delete text
- `stop` does not resend to another channel, so there is no automatic retry
- Only the head (first 800 characters) is judged by the 24 rules; the body is only used for the partial check
- Reasoning content and tool calls are not part of the `reply` input
- `optional: true`: a plugin error skips the step instead of rejecting the request

## Tests

```
node tests/armor_v2_test.mjs   # 41/41 (incl. byte-for-byte parity)
node tests/armor_diff.mjs      # 380 variants, 0 mismatches
node tests/armor_fuzz.mjs      # 6000 random samples, 0 mismatches
```

The differential harness reads the installed dsh-purge `lib/refusal-retry.js`, so the two stay comparable after an upstream change.

## License

MIT