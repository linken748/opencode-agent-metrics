# opencode-agent-metrics

Session observability HUD for OpenCode Desktop: keeps session duration, generation speed, cache hit rate, token usage, and SubAgent activity visible above the composer.

> Psychoscript GUI port of [LynnGuo666/opencode-agent-metrics](https://github.com/LynnGuo666/opencode-agent-metrics) for OpenCode Desktop 2.6+.

The plugin adds three compact composer pills:

- **Session duration** — cumulative run time, split into main Agent, SubAgent, and current turn
- **Generation speed** — cumulative and current-turn tok/s
- **Cache hit rate** — `cache.read / (input + cache.read + cache.write)`, one decimal

Click a pill to open a detail popover with:

- cumulative time, current-turn time, main Agent time, SubAgent time/count, compaction count
- cumulative/current-turn speed, generated/output/reasoning/total tokens, model calls
- cache hit rate, cache read/write, fresh input, total input, miss rate, read share, average input per call

## Compatibility

- Requires OpenCode Desktop **2.6.0 or newer** (Psychoscript GUI plugin runtime).
- Does not work on OpenCode Desktop 2.5.x and older. Upstream `1.0.x` uses the legacy
  Electron `.cjs` GUI bundle removed in 2.6.
- Desktop only.

## Install

```sh
opencode plugin add github:linken748/opencode-agent-metrics
```

Or add a local folder to the `plugins` list in `~/.config/opencode/opencode.json(c)`:

```jsonc
{
  "plugins": ["D:/project/misc/opencode-agent-metrics"]
}
```

OpenCode loads `./gui-experimental` from `package.json`, which resolves to
`./gui/plugin.toml`.

## Usage

Open a session that already has at least one completed step. The first time the
session is shown, the plugin exports full server-side history (including messages
removed by compaction) for the session and its subagents. While that read runs,
a `读取历史中…` pill is shown.

- While a turn is running, duration and speed show the current-turn value first
  with the cumulative value in parentheses:
  `12.4s (1m 03s)`, `86 tok/s (72 tok/s)`.
- The duration and speed icons turn orange while the session is running.
- Cache hit rate is green at ≥90%, amber at ≥50%, red below that.

## Mapping to Psychoscript APIs

The original `@opencode/plugin/gui` entrypoints were replaced with:

| Legacy | Psychoscript |
| --- | --- |
| `Plugin.define({ setup })` | `plugin.defineWindow((ctx) => ...)` |
| `ctx.add(ComposerPill, spec)` | `ctx.AddComposerPill(spec)` |
| `ctx.servers.list()` / `server.data.on(...)` | `Sessions.List` / `Server.OnEvent("session.", { allServers: true })` |
| `server.client.experimental.session.export(...)` | `Server.RequestAsync("GET", "/api/experimental/session/<id>/export?sanitize=false", ...)` |
| `createSignal` / `createKeyed` | `ctx.CreateSignal()` / `task.spawn` |

## Known limits

- The upstream streaming estimate read the partial assistant message text to
  estimate tokens before a step ended. The Psychoscript port does not inspect
  partial message text, so while a step is streaming the current-turn speed
  shows `—` until the step completes and exact token usage arrives; cumulative
  speed and the detail rows still show completed values.
- Full history loading uses the server export endpoint, so very large sessions
  take proportionally longer on first open. First load can show the loading pill
  for a few seconds.
- Row labels are kept in Chinese from the upstream plugin.

## Development

```sh
npm install
npm test          # node --test tests/*.test.js
npm run typecheck # tsc -p gui/tsconfig.json --noEmit
```

Layout:

```text
gui/
  plugin.toml  manifest (contract 1.0, window half)
  init.js      window half: event tracking, history loading, composer pills
  metrics.js   pure metric reducers/formatters (compiled CJS from upstream metrics.ts)
```

## Credits

Original plugin by [LynnGuo666](https://github.com/LynnGuo666).
Fork and Psychoscript port maintained by [linken748](https://github.com/linken748).

## License

MIT
