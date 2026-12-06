import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { Runtime, optionsSchema, acquire } from "../src/runtime.js";
import {
  createServer,
  runWithBinding,
  memoryScope,
} from "../dist/integration.mjs";
import { readRules, changeRule } from "../src/rules.js";
import type { Binding } from "../src/binding.js";

test(
  "real Tencent services: vector memory, full scoped rules, revision conflicts, panel auth, persistence and shutdown",
  { timeout: 120_000 },
  async () => {
    await mkdir(".test-data", { recursive: true });
    const directory = await mkdtemp(path.resolve(".test-data/memory-"));
    const options = optionsSchema.parse({ dataDir: directory });
    const runtime = await new Runtime(options).start();
    const project = {
      project_id: "qa-project",
      name: "qa-project",
      workspace: directory,
      roots: [directory],
    };
    const other = {
      ...project,
      workspace: `${directory}/other`,
      roots: [`${directory}/other`],
    };
    await mkdir(other.workspace);
    const binding = (current = project): Binding => ({
      project: current,
      generation: async () => {
        throw new Error("No provider calls in this service contract check.");
      },
      host: async (route) => {
        if (route === "project/context") return current;
        if (route === "rules/read") return readRules(runtime.client(), current);
        throw new Error(`Unexpected host route ${route}`);
      },
    });
    const client = new Client({ name: "memory-contract-check", version: "1" });
    const server = await createServer(runtime.config);
    const [left, right] = InMemoryTransport.createLinkedPair();
    let gateway = runtime.config.gatewayUrl;
    try {
      await server.connect(right);
      await client.connect(left);
      const { tools } = await client.listTools();
      for (const name of [
        "tdai_memory_search",
        "tdai_memory_write",
        "tdai_rules_read",
        "tdai_global_rule_write",
        "tdai_project_rule_delete",
        "tdai_project_repositories",
      ])
        assert(
          tools.some((t) => t.name === name),
          name,
        );
      assert(
        !tools.some((t) => t.name.startsWith("tdai_conversation_")),
        "Unscoped conversation archives must not be exposed",
      );
      async function call(
        name: string,
        args: Record<string, unknown>,
        current = project,
      ) {
        const result = await runWithBinding(binding(current), () =>
          client.callTool({ name, arguments: args }),
        );
        assert(!result.isError, JSON.stringify(result));
        const parts = result.content as Array<{ type: string; text: string }>;
        return JSON.parse(
          parts
            .filter((p) => p.type === "text")
            .map((p) => p.text)
            .join("\n"),
        );
      }
      const saved = await call("tdai_memory_write", {
        subject: "durable-vector-check",
        content: "The astronomy acceptance marker is MARIGOLD-82.",
        summary: "Astronomy marker",
        scope: "project",
      });
      assert.equal(saved.indexed, true);
      const searches = await Promise.all([
        call("tdai_memory_search", { query: "astronomy acceptance marker" }),
        call(
          "tdai_memory_search",
          { query: "astronomy acceptance marker" },
          other,
        ),
      ]);
      assert(
        searches[0].items.some((hit: { content: string }) =>
          hit.content.includes("MARIGOLD-82"),
        ),
      );
      assert(
        !searches[1].items.some((hit: { content: string }) =>
          hit.content.includes("MARIGOLD-82"),
        ),
      );
      const fromAnotherProject = await call(
        "tdai_memory_search",
        { query: "astronomy acceptance marker", scope: "all" },
        other,
      );
      const foreignHit = fromAnotherProject.items.find(
        (hit: { content: string }) => hit.content.includes("MARIGOLD-82"),
      );
      assert(foreignHit, "Cross-project search should find the saved memory");
      assert.equal(foreignHit.source_scope, "project");
      assert.equal(foreignHit.source_project, memoryScope(directory));
      const foreignSource = await call(
        "tdai_scenario_read",
        { path: foreignHit.source_path },
        other,
      );
      assert(foreignSource.content.includes("MARIGOLD-82"));
      assert.equal(foreignSource.source_scope, "project");
      assert.equal(foreignSource.source_project, memoryScope(directory));
      const embedding = runtime.embeddingStatus().current!;
      const input = { baseUrl: embedding.baseUrl, model: embedding.model };
      assert.equal(
        (await runtime.probeEmbedding(input)).dimensions,
        embedding.dimensions,
      );
      runtime.applyEmbedding(input);
      let rebuild = runtime.embeddingStatus();
      for (
        let attempt = 0;
        attempt < 240 && ["checking", "reindexing"].includes(rebuild.phase);
        attempt++
      ) {
        await new Promise((resolve) => setTimeout(resolve, 250));
        rebuild = runtime.embeddingStatus();
      }
      assert.equal(rebuild.phase, "complete", rebuild.error);
      const afterRebuild = await call("tdai_memory_search", {
        query: "astronomy acceptance marker",
      });
      assert(
        afterRebuild.items.some((hit: { content: string }) =>
          hit.content.includes("MARIGOLD-82"),
        ),
      );
      await changeRule(runtime.client(), project, {
        action: "add",
        scope: "global",
        title: "Global QA rule",
        content: "Preserve the global acceptance rule.",
      });
      await changeRule(runtime.client(), project, {
        action: "add",
        scope: "project",
        title: "Project QA rule",
        content: "Preserve the project acceptance rule.",
      });
      const snapshot = await readRules(runtime.client(), project);
      assert.equal(snapshot.rules.length, 2);
      const temporary = await readRules(runtime.client(), {
        ...project,
        project_id: null,
      });
      assert.equal(temporary.rules.length, 1);
      assert.equal(temporary.rules[0].scope, "global");
      const rule = snapshot.rules.find((r) => r.scope === "project")!;
      await changeRule(runtime.client(), project, {
        action: "edit",
        scope: "project",
        path: rule.path,
        revision: rule.revision,
        title: "Project QA rule",
        content: "The updated rule is current.",
      });
      await assert.rejects(
        changeRule(runtime.client(), project, {
          action: "delete",
          scope: "project",
          path: rule.path,
          revision: rule.revision,
        }),
      );
      await assert.rejects(
        changeRule(runtime.client(), other, {
          action: "delete",
          scope: "project",
          path: rule.path,
          revision: rule.revision,
        }),
      );
      const link = runtime.panel();
      assert.equal((await fetch(runtime.origin)).status, 401);
      const ticket = await fetch(link, { redirect: "manual" });
      assert.equal(ticket.status, 200);
      const bootstrap = await ticket.text();
      const capability = bootstrap.match(
        /h\.set\('X-OpenCode-Tencent-Session',"([a-f0-9]+)"\)/,
      )?.[1];
      assert(capability, "Missing iframe capability");
      const cookie = ticket.headers.get("set-cookie")!.split(";")[0];
      assert.equal((await fetch(link, { redirect: "manual" })).status, 401);
      const html = await fetch(runtime.origin, { headers: { Cookie: cookie } });
      assert.equal(html.status, 200);
      assert((await html.text()).includes("tdai-panel.session"));
      const userKey = (
        await readFile(path.join(directory, "tencentdb/business-key"), "utf8")
      ).trim();
      const panelApi = await fetch(`${runtime.origin}/api/v1/meta/agent/list`, {
        method: "POST",
        headers: {
          Cookie: cookie,
          "Content-Type": "application/json",
          "X-Tdai-Service-Id": "default",
          "X-Tdai-User-Key": userKey,
        },
        body: JSON.stringify({ team_id: runtime.config.teamId, limit: 20 }),
      });
      const envelope = (await panelApi.json()) as { code: number };
      assert.equal(panelApi.status, 200);
      assert.equal(envelope.code, 0, JSON.stringify(envelope));
      const headerOnly = await fetch(
        `${runtime.origin}/api/v1/meta/agent/list`,
        {
          method: "POST",
          headers: {
            "X-OpenCode-Tencent-Session": capability,
            "Content-Type": "application/json",
            "X-Tdai-Service-Id": "default",
            "X-Tdai-User-Key": userKey,
          },
          body: JSON.stringify({ team_id: runtime.config.teamId, limit: 20 }),
        },
      );
      assert.equal(headerOnly.status, 200);
      assert.equal(((await headerOnly.json()) as { code: number }).code, 0);
      assert.equal((await fetch(`${runtime.origin}/logo.png`)).status, 200);
      assert.equal(
        (
          await fetch(runtime.origin, {
            headers: { Cookie: cookie, Origin: "https://example.com" },
          })
        ).status,
        403,
      );
    } finally {
      await client.close();
      await server.close();
      await runtime.stop();
    }
    await assert.rejects(
      fetch(`${gateway}/health`, { signal: AbortSignal.timeout(1000) }),
    );
    const restarted = await new Runtime(options).start();
    try {
      assert(
        (
          await restarted.client().call<{ content: string }>("scenario/read", {
            path: `knowledge/${memoryScope(directory)}/durable-vector-check.md`,
          })
        ).content.includes("MARIGOLD-82"),
      );
    } finally {
      await restarted.stop();
    }
  },
);

test(
  "shared runtime reference ownership serializes final shutdown and reacquire",
  { timeout: 120_000 },
  async () => {
    const directory = await mkdtemp(path.resolve(".test-data/references-"));
    const options = optionsSchema.parse({ dataDir: directory });
    const first = await acquire(options);
    const second = await acquire(options);
    assert.equal(first.runtime, second.runtime);
    await first.release();
    assert.equal(
      (await fetch(`${second.runtime.config.gatewayUrl}/health`)).status,
      200,
    );
    const closing = second.release();
    const next = await acquire(options);
    await closing;
    assert.notEqual(next.runtime, second.runtime);
    try {
      assert.equal(
        (await fetch(`${next.runtime.config.gatewayUrl}/health`)).status,
        200,
      );
    } finally {
      await next.release();
    }
  },
);
