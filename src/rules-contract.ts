import { z } from "zod";

export const ruleScope = z.enum(["global", "project"]).describe("Rule scope.");
export const ruleFields = z
  .strictObject({
    title: z
      .string()
      .trim()
      .min(1)
      .max(160)
      .regex(/^[^\r\n]+$/)
      .describe("Single-line rule title."),
    body: z
      .string()
      .trim()
      .min(1)
      .max(16384)
      .describe("Editable Markdown instructions, without storage metadata."),
  })
  .describe("Editable standing rule.");
export const ruleIdentity = z
  .strictObject({
    id: z.string().min(1).describe("Canonical TencentDB source path."),
    revision: z
      .string()
      .regex(/^[a-f0-9]{64}$/)
      .describe("SHA-256 of the complete source read by the editor."),
  })
  .describe("Optimistic concurrency identity for a standing rule.");
export const ruleView = z
  .strictObject({
    ...ruleIdentity.shape,
    title: z.string().describe("Rule title extracted from its source."),
    body: z.string().describe("Editable Markdown body."),
    source: z.string().describe("Canonical TencentDB source path."),
  })
  .describe("Standing rule as displayed in the editor.");
export const ruleList = z
  .strictObject({
    project: z
      .string()
      .nullable()
      .describe("Canonical project directory, or null for global rules."),
    rules: z.array(ruleView).describe("Complete rules in the selected scope."),
  })
  .describe("Current TencentDB rules for one scope.");
export const ruleChange = z
  .discriminatedUnion("action", [
    ruleFields.extend({
      action: z.literal("add").describe("Create a rule."),
      scope: ruleScope,
    }),
    ruleFields.extend({
      ...ruleIdentity.shape,
      action: z.literal("edit").describe("Replace a rule's editable body."),
      scope: ruleScope,
    }),
    ruleIdentity.extend({
      action: z.literal("delete").describe("Delete a rule."),
      scope: ruleScope,
    }),
  ])
  .describe("A revision-checked change to a TencentDB standing rule.");
export const rulesHistory = z
  .array(
    z
      .strictObject({
        time: z.number().describe("Snapshot timestamp in Unix milliseconds."),
        project: z.string().describe("Canonical project directory."),
        kind: z
          .enum(["context", "compaction", "title", "generate"])
          .describe("OpenCode request hook that supplied these rules."),
        text: z.string().describe("Exact TencentDB standing-rules section."),
      })
      .describe("Rules supplied to an outgoing model request."),
  )
  .describe("Up to ten changes to the rules supplied in this session.");
