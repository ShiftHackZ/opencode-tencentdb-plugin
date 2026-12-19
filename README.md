# TencentDB Memory for OpenCode

TencentDB Memory adds local project memory, standing rules, and code search to
OpenCode V2. OpenCode runs the pinned TencentDB Agent Memory services locally
using the bundled adapters.

<a name="install-from-npm"></a>

## Quick install

Requires OpenCode 2.6.4, Node.js 22.20+, npm, and Git. Run the
[npm package](https://www.npmjs.com/package/@morozinc/opencode-tencentdb-plugin)’s
runtime setup on the machine running the OpenCode server:

```sh
npm exec --yes --package=@morozinc/opencode-tencentdb-plugin@0.2.0 -- \
  opencode-tencentdb-prepare --runtime-root "$HOME/.local/share/opencode/tencentdb-runtime/0.2.0"
opencode plugin add @morozinc/opencode-tencentdb-plugin@0.2.0
```

In `~/.config/opencode/opencode.json(c)`, replace the Memory entry in `plugins`
with the object below. Set `runtimeDir` to the absolute path printed by the
setup command.

```jsonc
{
  "plugins": [
    {
      "package": "@morozinc/opencode-tencentdb-plugin@0.2.0",
      "options": {
        "runtimeDir": "/absolute/path/to/tencentdb-runtime/0.2.0/darwin-arm64",
      },
    },
  ],
}
```

Run the preparation command again with a new runtime directory when upgrading
to a release that changes the pinned runtime. Reload OpenCode after switching
the configured package or runtime path. For local vector search, follow
[Change the embedding model](#change-the-embedding-model) to set up LM Studio.

Enable **Tencent Memory** when Desktop prompts. The Rune UI uses `server-rpc`
for memory, settings and indexing, and `embeds` for the local Memory Hub.
If you use [TencentDB Rules](https://github.com/ShiftHackZ/opencode-tencentdb-rules-plugin),
update both plugins to 0.2.0 together. Keep your existing data directory.

## Build from source

```sh
npm ci
npm run build
npm run prepare:runtime
```

`prepare:runtime` downloads the pinned Tencent source, verifies the bundled Node
distribution against its official checksum, installs locked dependencies, and
builds the panel. Run it once for each target OS and architecture. The prepared
macOS arm64 runtime takes about 1.2 GiB.

Add this directory to `plugins` in your **global** `~/.config/opencode/opencode.json(c)`, keeping your other entries:

```jsonc
{
  "plugins": ["/absolute/path/to/opencode-tencentdb-plugin"],
}
```

Or choose an independent data directory (use identical settings in every project):

```jsonc
{
  "plugins": [
    {
      "package": "/absolute/path/to/opencode-tencentdb-plugin",
      "options": { "dataDir": "/absolute/path/to/private-opencode-memory" },
    },
  ],
}
```

Use `runtimeDir` to point to a prepared runtime. Set `projectless: true` to
limit a location to global memory. Git projects use their canonical root.
Folders that OpenCode assigns to its global project only get global memory.

## Usage

Open **Settings > Tencent Memory** or run **Open Tencent Memory**. Choose
**Open Memory Hub** to browse the hub in a dialog. From a local project session,
you can also open **Tencent Memory** in the side panel.

- **Memory Hub** opens Tencent’s Chat Memory, Wiki, Skills, and Code Graph in
  OpenCode. The embedded hub can see the whole local database. Agent tools
  still follow their scope rules. Skills in the hub are separate from OpenCode
  skills and slash commands.
- **Code Indexes** finds Git repositories within three folder levels of the
  current workspace. Index one repository or choose **Index all**. Use
  **Refresh** to check progress and errors.
- **Settings > Tencent Memory** shows the local runtime and lets you change
  the embedding endpoint and model. **Check connection** verifies the model’s
  dimensions.

![Tencent Memory Code Indexes tab showing the discovered weather widget demo repository](docs/screenshots/code-indexes.png)

### Change the embedding model

For local vector search, download a BGE-M3 embedding model in
[LM Studio](https://lmstudio.ai/) and start its local server on port 1234.
New profiles use `http://127.0.0.1:1234/v1` and
`text-embedding-bge-m3` (1024 dimensions). Use the model ID shown by LM Studio
if your download has a different ID.

Existing profiles keep their saved endpoint until you change it under
**Settings > Tencent Memory > Embedding**. Enter the endpoint and model ID
and leave the API key blank for an unauthenticated local server. Select
**Check connection**, then **Rebuild index**. The plugin pauses the services
while it rebuilds. It switches over after success and keeps the previous
index and settings as a backup. If the rebuild fails, it restores the previous
configuration.

## Runtime and storage

The OpenCode server starts Core, Knowledge, and Panel. Its locations share the
same runtime, and the services stop when the last location unloads or the
server exits. Closing a Desktop window leaves the services running if the
server is still up. Use standalone mode to give a terminal session its own
server. Setup leaves no separate daemon or system service.

Services listen on loopback. Memory lives under
`$XDG_DATA_HOME/opencode/tencentdb-plugin` or
`~/.local/share/opencode/tencentdb-plugin`. A lock keeps two OpenCode servers
from opening the same database. A restart can reclaim a dead server’s lock.
The source files and SQLite database are the local source of truth. Keep the
data directory private. It does not provide encrypted credential storage.

When TencentDB needs a model for synthesis, OpenCode uses the provider and
model selected in the originating chat. The request runs without tools or a
fallback model. TencentDB receives a short-lived loopback callback, so the
job ends if its OpenCode server exits.

## Agent behavior and tools

OpenCode loads all active global and current-project rules before accepting a
prompt and sending model requests. It checks the source and revision of each
rule, then sends them as one section. If loading fails or the rules are too
large, the request stops. If the memory runtime could not start, the next
request retries startup in the same OpenCode process. The agent gets the rules
in context and can skip calling `tdai_rules_read` again for that request.
Normal OpenCode permissions still govern actions.

[TencentDB Rules](https://github.com/ShiftHackZ/opencode-tencentdb-rules-plugin) edits the same
rules through `rulesList`, `rulesChange`, and `rulesHistory`. Its load history
shows the last ten changes to the exact rules sent to the session, along with
the request type. Update both plugins together. OpenCode continues to manage
repository skills, `AGENTS.md`, and `CLAUDE.md`.

For primary requests, TencentDB automatically searches the active project and
global memory, even when several projects share one server. If that search
fails, the agent is told. The agent saves durable
memory through explicit tool calls. Chat transcripts aren’t archived
automatically.

The tools are available under OpenCode’s `tencentdb` Code Mode namespace:

- Memory: `tdai_context`, `tdai_memory_search`, `tdai_memory_write`, `tdai_core_read`.
- Documents: `tdai_scenario_list`, `tdai_scenario_read`, `tdai_scenario_write`.
- Standing rules: `tdai_rules_read`, `tdai_global_rule_write`, `tdai_global_rule_delete`, `tdai_project_rule_write`, `tdai_project_rule_delete`.
- Wiki: `tdai_knowledge_catalog`, `tdai_wiki_ingest`, `tdai_wiki_search`, `tdai_wiki_read`.
- Code: `tdai_code_index`, `tdai_code_search`, `tdai_code_explore`, `tdai_code_impact`, `tdai_project_repositories`, `tdai_project_index`, `tdai_project_code_search`, `tdai_code_runtime`.
- Questions use OpenCode’s native question tool.

### Scopes and permissions

- Memory search defaults to the current project plus global memory. Use
  `scope: "all"` to search across projects and check `source_scope` and
  `source_project` before using a result. You can list and read documents
  from other projects. Memory and document writes target the current project
  or global scope. Code graphs stay scoped to the project.
- Project IDs depend on the canonical path. Copying a repository to a new
  folder gives it a new scope. Wikis are shared globally, so keep private
  project material in project memory or documents.
- In TencentDB storage mode, BMAD saves documents under `bmad/<project-scope>/`
  through the document tools. Use the rule tools for standing instructions.
  Rule edits and deletions check the saved revision.
- Writes go through OpenCode’s permission system. The upstream
  `tdai_conversation_add/search` tools are unavailable because the upstream
  archive lacks a reliable project boundary.

Runtime preparation supports Node platforms, but process and vector checks
have only run on macOS arm64. Live vendor inference and interactive runtime
checks on Windows and Linux are unverified.

## Checks and provenance

```sh
npm run check
npm run build
npm test                             # real local Tencent + LM Studio BGE-M3
node --import tsx tests/opencode-smoke.mjs   # owned private OpenCode 2.6.4
TENCENT_QA_CRASH=1 node --import tsx tests/opencode-smoke.mjs
TENCENT_QA_RECOVERY_MODEL=qwen3-4b-instruct node --import tsx tests/opencode-smoke.mjs
```

The tests create disposable profiles under `.test-data` without using your
OpenCode profile or provider credentials. Set `OPENCODE_QA_BINARY` to use a
different executable for the smoke test.
Set `TENCENT_QA_RECOVERY_MODEL` to a chat model served by LM Studio to check
that a blocked session recovers in the same process when the runtime becomes
available. The same check verifies that automatic memory search completes in
two projects sharing the runtime. Load the model with enough context for
OpenCode’s system prompt and tool definitions, for example 32K.

The Tencent revision and adapter hashes are in
[`vendor/provenance.json`](vendor/provenance.json). Dependency locks are in
[`vendor/locks`](vendor/locks). To reuse a clean source checkout, pass
`prepare:runtime -- --source /clean/pinned/tencent-checkout`. Add
`--dependency-cache /prepared/platform/runtime` to reuse dependencies with
matching locks. Git ignores the runtime, cache, `node_modules`, and test
profiles.

## License and credits

Developed by [Moroz Inc.](https://moroz.cc). The original Moroz Inc. plugin code
is available under the [MIT License](LICENSE-MIT). The combined plugin and reused
adapters remain [AGPL-3.0-only](LICENSE). TencentDB Agent Memory retains
its [own MIT license](vendor/TENCENT-LICENSE). See [NOTICE.md](NOTICE.md) for
upstream credits.

This project is not affiliated with OpenCode or Anomaly.
