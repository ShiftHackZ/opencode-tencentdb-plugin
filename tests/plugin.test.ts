import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import plugin from "../src/index.ts";
import type { Context } from "@opencode/plugin";

test(
  "OpenCode boundary: fresh rules once, cross-project reads, permission gate and scoped writes",
  { timeout: 120_000 },
  async () => {
    await mkdir(".test-data", { recursive: true });
    const directory = await mkdtemp(path.resolve(".test-data/hooks-"));
    const repository = path.join(directory, "source-repo");
    await mkdir(repository);
    execFileSync("git", ["-C", repository, "init", "-q"]);
    await writeFile(
      path.join(repository, "index.ts"),
      "export const marker = 1;\n",
    );
    const hooks: Record<string, (event: any) => Promise<void>> = {};
    const tools = new Map<string, any>();
    let editTools: ((editor: any) => void) | undefined;
    const stored = new Map<string, unknown>();
    let rpc: any;
    let approved = true,
      asked = 0;
    const cleanup = await plugin.setup({
      options: { dataDir: path.join(directory, "memory") },
      location: { project: { id: "qa-project", canonical: directory } },
      storage: {
        get: async (key: string) => stored.get(key),
        set: async (key: string, value: unknown) => {
          stored.set(key, value);
        },
      },
      session: {
        hook: async (name: string, action: (event: any) => Promise<void>) => {
          hooks[name] = action;
        },
      },
      tool: {
        transform: async (edit: (editor: any) => void) => {
          editTools = edit;
        },
        reload: async () => {
          tools.clear();
          editTools?.({
            namespace() {},
            add(tool: any) {
              tools.set(tool.name, tool);
            },
          });
        },
      },
      permission: {
        assert: async () => {
          asked++;
          if (!approved) throw new Error("Denied by private test permission");
        },
      },
      rpc: {
        register: async (_definition: unknown, methods: unknown) => {
          rpc = methods;
        },
      },
    } as unknown as Context);
    const context = {
      sessionID: "qa",
      agent: "build",
      messageID: "message",
      id: "toolcall",
      signal: new AbortController().signal,
    };
    const call = async (name: string, input: Record<string, unknown>) =>
      JSON.parse((await tools.get(name).execute(input, context)).content);
    try {
      assert.equal(tools.size, 25);
      const discovered = await rpc.repositories();
      assert.equal(discovered.repositories.length, 1);
      assert.equal(discovered.repositories[0].path, repository);
      const indexing = await rpc.index({ repository });
      assert.equal(indexing.results[0].repository, repository);
      assert.equal(indexing.results[0].accepted, true);
      await call("tdai_memory_write", {
        subject: "qa-boundary",
        content: "Remember the JUNIPER-913 boundary marker.",
        scope: "project",
      });
      await call("tdai_project_rule_write", {
        title: "QA standing rule",
        content: "Always preserve the MAHOGANY-411 convention.",
      });
      const event = {
        sessionID: "qa",
        model: { providerID: "private-test", id: "offline" },
        system: [],
        messages: [
          { role: "user", content: "What is the JUNIPER-913 boundary marker?" },
        ],
      };
      await hooks.prompt({});
      await hooks.context(event);
      assert.equal(
        event.system.filter((p: any) =>
          p.text.includes("TencentDB standing rules:"),
        ).length,
        1,
      );
      assert(event.system.some((p: any) => p.text.includes("MAHOGANY-411")));
      assert(
        event.system.some(
          (p: any) =>
            p.text.includes("Historical memory") &&
            p.text.includes("JUNIPER-913"),
        ),
      );
      await hooks.generate(event);
      assert.equal(
        event.system.filter((p: any) =>
          p.text.includes("TencentDB standing rules:"),
        ).length,
        1,
      );
      const snapshot = await call("tdai_rules_read", {});
      const rule = snapshot.rules.find((r: any) => r.scope === "project");
      await call("tdai_project_rule_write", {
        title: "QA standing rule",
        content: "Now follow the ASH-525 convention.",
        path: rule.path,
        revision: rule.revision,
      });
      await hooks.context(event);
      assert(!event.system.some((p: any) => p.text.includes("MAHOGANY-411")));
      assert(event.system.some((p: any) => p.text.includes("ASH-525")));
      approved = false;
      await assert.rejects(
        call("tdai_global_rule_write", {
          title: "Denied",
          content: "Must not be saved",
        }),
        /Denied/,
      );
      assert(asked >= 4);
      const cross = await call("tdai_memory_search", {
        query: "JUNIPER-913",
        scope: "all",
      });
      assert(
        cross.items.some((hit: any) => hit.content.includes("JUNIPER-913")),
      );
      await assert.rejects(
        call("tdai_scenario_read", { path: "../secret.md" }),
        /Invalid document path/,
      );
      await assert.rejects(
        call("tdai_scenario_write", {
          path: "knowledge/foreign-123/secret.md",
          content: "Must not be saved",
        }),
        /write scope/,
      );
      assert(!tools.has("tdai_conversation_search"));
    } finally {
      if (cleanup) await cleanup();
    }
  },
);

test("missing runtime blocks prompts instead of silently dropping rules", async () => {
  const directory = await mkdtemp(path.resolve(".test-data/missing-"));
  const hooks: Record<string, () => Promise<void>> = {};
  let methods: any;
  await plugin.setup({
    options: { dataDir: directory, runtimeDir: path.join(directory, "absent") },
    location: { project: { id: "qa", canonical: directory } },
    session: {
      hook: async (name: string, callback: () => Promise<void>) => {
        hooks[name] = callback;
      },
    },
    tool: { transform: async () => {} },
    rpc: {
      register: async (_definition: unknown, handlers: unknown) => {
        methods = handlers;
      },
    },
  } as unknown as Context);
  assert.equal((await methods.status()).ready, false);
  await assert.rejects(hooks.prompt, /blocked/);
});
