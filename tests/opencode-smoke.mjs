import { spawn, execFileSync } from "node:child_process";
import { mkdir, mkdtemp, writeFile, readFile, unlink } from "node:fs/promises";
import { randomBytes } from "node:crypto";
import { createServer } from "node:net";
import { once } from "node:events";
import path from "node:path";
import assert from "node:assert/strict";
import { OpenCode } from "@opencode/client";
import { TencentMemory } from "../src/rpc.ts";

await mkdir(".test-data", { recursive: true });
const profile = await mkdtemp(path.resolve(".test-data/opencode-"));
const recoveryModel = process.env.TENCENT_QA_RECOVERY_MODEL;
const dataDir = path.join(profile, "memory");
const runtimeLock = path.join(dataDir, "runtime.lock");
if (recoveryModel) {
  await mkdir(dataDir);
  await writeFile(runtimeLock, JSON.stringify({ pid: process.pid }));
}
const workspace = path.join(profile, "project");
await mkdir(workspace);
execFileSync("git", ["init", "-q", workspace]);
const config = path.join(profile, "config/opencode");
await mkdir(config, { recursive: true });
await writeFile(
  path.join(config, "opencode.json"),
  JSON.stringify({
    plugins: [
      {
        package: process.cwd(),
        options: { dataDir },
      },
    ],
  }),
);
const probe = createServer();
probe.listen(0, "127.0.0.1");
await once(probe, "listening");
const port = probe.address().port;
await new Promise((resolve) => probe.close(resolve));
const password = randomBytes(32).toString("hex");
const env = {
  PATH: process.env.PATH,
  TMPDIR: process.env.TMPDIR ?? "/tmp",
  HOME: profile,
  XDG_CONFIG_HOME: path.join(profile, "config"),
  XDG_DATA_HOME: path.join(profile, "data"),
  XDG_CACHE_HOME: path.join(profile, "cache"),
  XDG_STATE_HOME: path.join(profile, "state"),
  OPENCODE_DISABLE_PROJECT_CONFIG: "1",
  OPENCODE_DISABLE_CLAUDE_CODE: "1",
  OPENCODE_SERVER_PASSWORD: password,
  OPENCODE_SERVER_USERNAME: "opencode",
};
const log = [];
const child = spawn(
  process.env.OPENCODE_QA_BINARY ?? "opencode",
  ["serve", "--hostname", "127.0.0.1", "--port", String(port)],
  { cwd: workspace, env, stdio: ["ignore", "pipe", "pipe"] },
);
child.stdout.on("data", (chunk) => log.push(chunk.toString()));
child.stderr.on("data", (chunk) => log.push(chunk.toString()));
const client = OpenCode.make({
  baseUrl: `http://127.0.0.1:${port}`,
  headers: {
    Authorization: `Basic ${Buffer.from(`opencode:${password}`).toString("base64")}`,
  },
});
let status;
try {
  for (let i = 0; i < 120; i++) {
    if (child.exitCode !== null || child.signalCode !== null)
      throw new Error("Private OpenCode exited before readiness.");
    try {
      await client.server.info({ signal: AbortSignal.timeout(500) });
      break;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
  }
  const location = { directory: workspace };
  let plugins;
  for (let i = 0; i < 120; i++) {
    plugins = await client.plugin.list({ location });
    if (plugins.data.some((p) => JSON.stringify(p).includes("tencent"))) break;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  const installed = plugins.data.find(
    (p) => p.id === "opencode-tencentdb-plugin",
  );
  assert.equal(installed?.state.status, "active", JSON.stringify(installed));
  console.log("PLUGIN_LOAD", JSON.stringify(installed));
  const memory = client.rpc(TencentMemory);
  if (recoveryModel) {
    assert.equal((await memory.status({}, { location })).ready, false);
    const { id: sessionID } = await client.session.create({
      location,
      model: { providerID: "lmstudio", id: recoveryModel },
    });
    const recoveryText = 'Reply with the single word "Recovered".';
    const prompt = () =>
      client.session.prompt({ sessionID, text: recoveryText });
    await assert.rejects(prompt);
    assert(
      !(await client.session.context({ sessionID })).some(
        (message) => message.type === "user",
      ),
    );
    await unlink(runtimeLock);
    await prompt();
    await client.experimental.session.wait(
      { sessionID },
      { signal: AbortSignal.timeout(90_000) },
    );
    const messages = await client.session.context({ sessionID });
    assert(
      messages.some(
        (message) =>
          message.type === "assistant" &&
          message.content.some(
            (part) => part.type === "text" && /recovered/i.test(part.text),
          ),
      ),
    );
    const history = await memory.rulesHistory({ sessionID }, { location });
    assert(
      history.some((entry) => entry.text.includes("TencentDB standing rules:")),
    );
    console.log("REAL_OPENCODE_SAME_SESSION_RECOVERY_PASS");

    // Each location loads its own plugin module while sharing one Tencent runtime.
    const second = path.join(profile, "second-project");
    await mkdir(second);
    execFileSync("git", ["init", "-q", second]);
    const { id: secondSessionID } = await client.session.create({
      location: { directory: second },
      model: { providerID: "lmstudio", id: recoveryModel },
    });
    const secondText = 'Reply with the single word "Ready".';
    await client.session.prompt({
      sessionID: secondSessionID,
      text: secondText,
    });
    await client.experimental.session.wait(
      { sessionID: secondSessionID },
      { signal: AbortSignal.timeout(90_000) },
    );
    // A model can still answer when the hook falls back to a recall warning.
    const coreLog = await readFile(
      path.join(dataDir, "tencentdb/logs/MemoryCore.log"),
      "utf8",
    );
    const searches = coreLog.split("[tdai_memory_search] CALLED: ");
    for (const query of [recoveryText, secondText]) {
      const search = searches.find((entry) =>
        entry.startsWith(`query="${query}"`),
      );
      assert(
        search?.includes("[tdai_memory_search] RESULT"),
        `Automatic recall did not complete for: ${query}`,
      );
    }
    assert(
      (await client.session.context({ sessionID: secondSessionID })).some(
        (message) =>
          message.type === "assistant" &&
          message.content.some(
            (part) => part.type === "text" && /ready/i.test(part.text),
          ),
      ),
      "Second project did not complete its prompt",
    );
    console.log("REAL_OPENCODE_SECOND_PROJECT_RECALL_PASS");
  }
  status = await memory.status({}, { location });
  assert(status.ready && status.tools >= 20);
  console.log("REAL_OPENCODE_PLUGIN_PASS", JSON.stringify(status));
  const panel = await memory.panel({}, { location });
  const ticket = await fetch(panel.url, { redirect: "manual" });
  assert.equal(ticket.status, 200);
  console.log("REAL_OPENCODE_PANEL_TICKET_PASS");
  const gui = await client.plugin.gui({
    id: "opencode-tencentdb-plugin",
    location,
  });
  assert.equal(gui.data.directory, path.resolve("gui"));
  assert.equal(gui.data.manifest, path.resolve("gui/plugin.toml"));
  assert.match(
    await readFile(gui.data.manifest, "utf8"),
    /^entry = "init\.ts"$/m,
  );
  assert.match(await readFile("gui/init.ts", "utf8"), /plugin\.defineWindow/);
  console.log("REAL_OPENCODE_GUI_MANIFEST_PASS");
  if (process.env.TENCENT_QA_KEEP === "1") {
    await writeFile(
      path.join(profile, "qa-session.json"),
      JSON.stringify({ pid: child.pid, port, password, profile, workspace }),
      { mode: 0o600 },
    );
    console.log("PRIVATE_QA_PROFILE", profile);
    await once(child, "exit");
  }
} finally {
  if (child.exitCode === null && child.signalCode === null) {
    child.kill(process.env.TENCENT_QA_CRASH === "1" ? "SIGKILL" : "SIGTERM");
    await Promise.race([
      once(child, "exit"),
      new Promise((resolve) => setTimeout(resolve, 10_000)),
    ]);
  }
  if (child.exitCode === null && child.signalCode === null) {
    child.kill("SIGKILL");
    await once(child, "exit");
  }
  await writeFile(path.join(profile, "server.log"), log.join(""), {
    mode: 0o600,
  });
  console.log("PRIVATE_OPENCODE_STOPPED");
  const settings = JSON.parse(
    await readFile(
      path.join(profile, "memory/tencentdb/runtime-settings.json"),
      "utf8",
    ).catch(() => "{}"),
  );
  for (const key of ["corePort", "knowledgePort", "panelPort"])
    if (settings[key]) {
      let stopped = false;
      for (let i = 0; i < 30; i++) {
        try {
          await fetch(`http://127.0.0.1:${settings[key]}/health`, {
            signal: AbortSignal.timeout(300),
          });
        } catch {
          stopped = true;
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, 200));
      }
      assert(stopped, `${key} survived OpenCode shutdown`);
    }
  if (status)
    await writeFile(
      path.join(profile, "acceptance.json"),
      JSON.stringify(
        {
          status: "PASS",
          host: "OpenCode 2.6.4",
          tools: status.tools,
          guiManifest: true,
          shutdown:
            process.env.TENCENT_QA_CRASH === "1" ? "SIGKILL" : "SIGTERM",
          allServicePortsClosed: true,
        },
        null,
        2,
      ),
    );
}
