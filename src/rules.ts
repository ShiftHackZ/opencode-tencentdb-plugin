import { createHash } from "node:crypto";
import { z } from "zod";
import type { Project } from "./binding.js";
import { memoryScope, TencentMemoryClient } from "../dist/integration.mjs";
import { ruleDocument } from "./rule-document.js";

const digest = (text: string) =>
  createHash("sha256").update(text).digest("hex");
const record = z.object({
  id: z.string().min(1),
  source_path: z.string().min(1),
  guidance_scope: z.enum(["global", "project"]),
  guidance_status: z.literal("active"),
  source_status: z.literal("active"),
  type: z.enum(["instruction", "persona"]),
});
const page = z.object({
  guidance_inventory: z.literal(true),
  degraded: z.literal(false),
  guidance_locality: z.literal("local"),
  guidance_revision: z.string().min(1),
  guidance_write_version: z.literal(1),
  items: z.array(record),
  returned: z.number().int().nonnegative(),
  total_candidates: z.number().int().min(0).max(512),
  complete: z.boolean(),
  next_offset: z.number().int().optional().nullable(),
});
export type Rule = {
  scope: "global" | "project";
  path: string;
  content: string;
  revision: string;
  source_id: string;
  type: string;
};
export type Snapshot = {
  rules: Rule[];
  revision: string;
  project_scope: string | null;
};
const mutation = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("add"),
    scope: z.enum(["global", "project"]),
    title: z.string().trim().min(1).max(160),
    content: z.string().trim().min(1).max(16384),
  }),
  z.object({
    action: z.literal("edit"),
    scope: z.enum(["global", "project"]),
    title: z.string().trim().min(1).max(160),
    content: z.string().trim().min(1).max(16384),
    path: z.string().min(1),
    revision: z.string().regex(/^[a-f0-9]{64}$/),
  }),
  z.object({
    action: z.literal("delete"),
    scope: z.enum(["global", "project"]),
    path: z.string().min(1),
    revision: z.string().regex(/^[a-f0-9]{64}$/),
  }),
]);

/** Reuse Tencent's complete inventory and transactional revision checks, never semantic top-k for rules. */
export async function readRules(
  client: TencentMemoryClient,
  project: Project,
): Promise<Snapshot> {
  const scope = project.project_id ? memoryScope(project.workspace) : null;
  async function inventory() {
    const rows: z.infer<typeof record>[] = [];
    const ids = new Set<string>();
    let offset = 0,
      revision = "",
      total = -1;
    for (;;) {
      const data = page.parse(
        await client.call("atomic/search", {
          query: "project guidance",
          intent: "rules",
          guidance_inventory: true,
          include_global: true,
          scope_mode: "current_project",
          project_scopes: scope ? [scope] : [],
          project_aliases: [],
          limit: 100,
          offset,
        }),
      );
      if (
        (revision && revision !== data.guidance_revision) ||
        (total !== -1 && total !== data.total_candidates) ||
        data.returned !== data.items.length ||
        data.items.length > 100
      )
        throw new Error("Rule inventory changed or is incomplete. Retry.");
      revision = data.guidance_revision;
      total = data.total_candidates;
      for (const row of data.items) {
        if (ids.has(row.id)) throw new Error("Duplicate rule inventory entry.");
        ids.add(row.id);
        rows.push(row);
      }
      if (data.complete) {
        if (rows.length !== total || data.next_offset != null)
          throw new Error("Incomplete rules inventory.");
        return { rows, revision };
      }
      if (
        !data.items.length ||
        data.next_offset !== offset + data.items.length ||
        data.next_offset >= total
      )
        throw new Error("Invalid rules cursor.");
      offset = data.next_offset;
    }
  }
  const before = await inventory();
  const rules: Rule[] = [];
  const paths = new Set<string>();
  for (const row of before.rows) {
    const global = /^(knowledge\/global\/|global\/|v2\/wiki\/|wiki\/)/.test(
      row.source_path,
    );
    if (
      paths.has(row.source_path) ||
      (row.guidance_scope === "global"
        ? !global
        : !scope || !row.source_path.startsWith(`knowledge/${scope}/`))
    )
      throw new Error("Rule source is outside the current scope.");
    paths.add(row.source_path);
    const source = z
      .object({
        path: z.literal(row.source_path),
        content: z.string().min(1),
        truncated: z.literal(false).optional(),
      })
      .parse(await client.call("scenario/read", { path: row.source_path }));
    rules.push({
      scope: row.guidance_scope,
      path: source.path,
      content: source.content,
      revision: digest(source.content),
      source_id: row.id,
      type: row.type,
    });
    if (Buffer.byteLength(JSON.stringify(rules)) > 256 * 1024)
      throw new Error(
        "Complete standing rules exceed 256 KiB. Shorten the rules before retrying.",
      );
  }
  const after = await inventory();
  if (JSON.stringify(before) !== JSON.stringify(after))
    throw new Error("Rules changed during preflight. Retry.");
  return {
    rules: rules.sort(
      (a, b) => a.scope.localeCompare(b.scope) || a.path.localeCompare(b.path),
    ),
    revision: before.revision,
    project_scope: scope,
  };
}

export async function changeRule(
  client: TencentMemoryClient,
  project: Project,
  input: unknown,
) {
  const change = mutation.parse(input);
  const snapshot = await readRules(client, project);
  if (change.scope === "project" && !snapshot.project_scope)
    throw new Error("Temporary chats have no project rules.");
  let request: Record<string, unknown>;
  if (change.action === "add") {
    const subject =
      change.title
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "")
        .slice(0, 100) || `rule-${digest(change.title).slice(0, 12)}`;
    request = {
      action: "write",
      path: `knowledge/${change.scope === "global" ? "global" : snapshot.project_scope}/${subject}.md`,
      expected_sha256: null,
      content: `# ${change.title}\n\n${change.content}`,
      summary: change.title,
      index_type: "instruction",
    };
  } else {
    const current = snapshot.rules.find(
      (r) =>
        r.scope === change.scope &&
        r.path === change.path &&
        r.revision === change.revision,
    );
    if (!current)
      throw new Error(
        "Rule changed or is outside this chat. Read tdai_rules_read and retry.",
      );
    request = {
      action: change.action === "delete" ? "delete" : "write",
      path: current.path,
      source_id: current.source_id,
      expected_sha256: change.revision,
    };
    if (change.action === "edit") {
      // Preserve imported provenance and metadata; edit its rule body in place.
      const document = ruleDocument(current.content, current.path);
      if (
        !document.hasNestedMetadata &&
        document.title === change.title &&
        document.body === change.content
      )
        return { saved: true };
      request.content =
        document.prefix +
        "\n\n" +
        `# ${change.title}\n\n${change.content}\n` +
        document.suffix;
      request.summary = change.title;
      request.index_type = current.type;
    }
  }
  if (request.action === "write")
    request.index_content = `${request.summary}\n\n${request.content}`.slice(
      0,
      7800,
    );
  await client.call("scenario/rule-mutate", {
    ...request,
    expected_inventory: snapshot.revision,
    local_only: true,
  });
  return { saved: true };
}
