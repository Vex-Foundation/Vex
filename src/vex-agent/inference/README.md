# Inference

Everything outside this folder talks to a model through the `InferenceProvider`
contract (`types.ts`) and the neutral modules beside it: the registry, session
routing, the provider error signal and the reasoning-effort helpers. The
architecture gate (`src/__tests__/architecture/inference-boundary.test.ts`)
keeps OpenRouter's internals, and the Anthropic and Gemini SDKs, inside this
folder.

## Backends

`AGENT_PROVIDER` picks one (`config.ts`, `registry.ts`):

| Mode | Where | Key (vault) |
| --- | --- | --- |
| `openrouter` | `openrouter.ts`, `openrouter/` | `OPENROUTER_API_KEY` |
| `vexcloud` | `vex-cloud.ts` | the Vex Cloud session |
| `openai-compatible` | `openai-compatible/` (a preset or a Custom address) | the preset's own slot |
| `anthropic` | `anthropic/` (`@anthropic-ai/sdk`) | `ANTHROPIC_API_KEY` |
| `gemini` | `gemini/` (`@google/genai`) | `GEMINI_API_KEY` |

The user's own keys (`own-keys.ts`, the `OWN_MODEL_KEYS` vault entry) name a
provider each. The default key is the running selection; the verified others,
then Vex Inference when Fallback is on, stand behind it (`own-key-members.ts`,
`key-failover.ts`).

## The direct adapters (Anthropic, Google Gemini)

Each adapter is one folder: `client.ts` (the only place the SDK client is
built), `params.ts` (the request), `stream.ts` (the event stream to
`StreamChunk`s), `errors.ts` (every failure to a lean error), `capabilities.ts`
(reasoning levels), `models.ts` (the provider's model list), `key-check.ts` (one
cheap real call) and `provider.ts`. Shared pieces live in `native/`: the
transcript builder (tool calls paired with their results, a missing result
answered with the engine's placeholder), the response collector, the cost
(from the models.dev snapshot, at the long-context price above its threshold),
the lean error builder and a fetch that refuses redirects.

What both cover:

- **Streaming**, always; a buffered call is the same stream collected.
- **Tools both ways**: the engine's tools as client tools; streamed calls back
  as `tool_call_delta`s; results sent as `tool_result` (Claude) or
  `functionResponse` with the call's id (Gemini).
- **System prompt**: the leading system messages; a later one (turn state)
  rides as user text, so the cached prefix stays stable.
- **Usage**: prompt tokens include cache reads and writes; Claude reports
  both, Gemini reports cache reads (implicit caching) and thought tokens.
- **Prompt caching**: Claude gets `cache_control` breakpoints on the stable
  system prefix and the history tail; Gemini caches implicitly.
- **Stop reasons**: end of turn is `stop`, the output cap is `length`, tool use
  is `tool_calls`. A refusal (Claude's `refusal`, Gemini's safety, recitation
  or blocked prompt) ends as `content_filter` with a visible note, and any
  tool call already begun is spoiled on purpose so the turn loop refuses the
  batch. Never a crash.
- **Structured output**: `output_config.format` (Claude, where the model
  supports it) and `responseJsonSchema` (Gemini), for the memory judge,
  entity extraction and compaction.
- **Reasoning**: Claude uses `output_config.effort` with adaptive thinking
  (summarized display), never `budget_tokens` and no sampling fields; Off is
  offered only where the Models API says the model can switch thinking off.
  Gemini 3 uses `thinkingLevel`, Gemini 2.5 `thinkingBudget`; Off only where a
  budget of 0 is allowed. Each model's levels come from the provider
  (Anthropic's Models API capabilities) or its generation (Gemini).
- **Reasoning replay**: off for Claude (preserved-thinking blocks are bound
  to the conversation and a resumed turn could fail the prefix check);
  Gemini's thought signatures are kept per call id and handed back within the
  tool loop, as Gemini 3 requires.
- **Model list and key check** for Add key: chat models only; the check is one
  small call to the chosen model with a no-op tool, sent once.

### Never resent, and what charged nothing

The SDKs' own retries are off (`maxRetries: 0`, `retryOptions.attempts: 1`,
Gemini's `automaticContinuation: false`). A failure becomes a lean error with a
status, a bounded error type and a class; the SDK error, its message and the
request never leave `errors.ts`.

| Failure | Status / type kept | May have run | Moves to the next key |
| --- | --- | --- | --- |
| 401, 403 before the stream | status, type | no | yes (`key_refused`) |
| Gemini 400 `API_KEY_INVALID` | 400, `api_key_invalid` | no | yes (`key_refused`) |
| 402 before the stream | status | no | yes (`no_credit`) |
| 429 before the stream | status, type | no | yes (`rate_limited`) |
| 503, 529 before the stream | status, type | no | yes (`unavailable`) |
| Claude 500, 502, 504 before the stream | status, type | no | yes (`unavailable`, marked by the adapter) |
| Gemini 500, 502, 504 before the stream | status, type | no | no |
| 400, 404, 413, 422 | status, type | no | no |
| A connection never made (`ECONNREFUSED` and the like) | cause code | no | yes (`unreachable`) |
| An `error` event or error chunk after the stream opened | type only | yes | no |
| A dropped stream, or one that ends without its final event | class | yes | no |
| A timeout or a Stop | name | yes | no |

A prompt over the model's window is labelled `context_length_exceeded` (the
one fact read from the API's text), so the app offers to compact.

### Server-side fallbacks: not used

Anthropic's server-side `fallbacks` (a refused request answered by another
model) are not opted into. The engine names, prices and records one model per
turn, and a server-side switch would serve a model the user did not pick and
the price table did not price. A refusal ends the turn with a note instead;
the user can pick another model, and the own-keys failover covers failures
that charged nothing.

### Secrets

Keys live only in the vault, mirrored to `process.env` while it is unlocked.
The client gets the key explicitly, so `ANTHROPIC_*` and `GOOGLE_*` environment
variables (base URLs, Vertex switches, other keys) are never read. The SDKs'
loggers are off, Anthropic's tracing is off, and no key or request body is
logged. The secret scans and log redaction cover `sk-ant-` and `AIza` keys.
