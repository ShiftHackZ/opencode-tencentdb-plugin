import { Rpc } from "@opencode/plugin/rpc";
import { z } from "zod";
import {
  ruleChange,
  ruleList,
  ruleScope,
  rulesHistory,
} from "./rules-contract.js";
export {
  ruleFields,
  ruleIdentity,
  ruleList,
  ruleView,
  rulesHistory,
} from "./rules-contract.js";
export const pluginID = "opencode-tencentdb-plugin";
const empty = z.strictObject({});
const rulesErrors = {
  rules_error: z.strictObject({}).describe("No additional rule error data."),
};
export const bmadArtifactPath = z
  .string()
  .regex(/^bmad\/[a-z0-9]+(?:-[a-z0-9]+)*-[a-f0-9]{10}\/.+\.md$/u)
  .refine(
    (value) =>
      !/[\\:\p{Cc}]/u.test(value) &&
      !value.split("/").some((part) => ["", ".", ".."].includes(part)),
  )
  .describe("TencentDB-relative Markdown path in a BMAD project namespace.");
export const bmadArtifact = z
  .object({
    content: z.string().describe("The stored artifact's Markdown body."),
  })
  .describe("A read-only BMAD artifact preview from TencentDB.");
export const embeddingInput = z
  .object({
    baseUrl: z.url().describe("OpenAI compatible embedding API base URL."),
    model: z
      .string()
      .trim()
      .min(1)
      .max(200)
      .describe("Model identifier at the endpoint."),
    apiKey: z
      .string()
      .optional()
      .describe(
        "New key, or omit to reuse the current key at the same endpoint.",
      ),
  })
  .describe("Candidate embedding connection for verification or rebuild.");
export const embeddingState = z
  .object({
    available: z
      .boolean()
      .describe("Whether the native runtime is configured."),
    phase: z
      .string()
      .describe(
        "Current rebuild phase: idle, checking, reindexing, complete, failed, or unavailable.",
      ),
    done: z.number().int().describe("Memory records processed."),
    total: z.number().int().describe("Total memory records to process."),
    layer: z
      .string()
      .optional()
      .describe("Current memory layer reported by the worker."),
    error: z.string().optional().describe("Last rebuild failure detail."),
    current: z
      .object({
        baseUrl: z.string().describe("Active embedding API base URL."),
        model: z.string().describe("Active model identifier."),
        dimensions: z.number().int().describe("Active vector dimensions."),
        hasApiKey: z
          .boolean()
          .describe("Whether a key is configured, without exposing it."),
      })
      .optional()
      .describe("Active embedding configuration, if available."),
  })
  .describe("Embedding configuration and rebuild progress.");
const repository = z.object({
  name: z.string(),
  path: z.string(),
  code_graph_id: z.string().optional(),
  status: z.string(),
  indexed_at: z.string().nullable().optional(),
  error: z.string().optional(),
  stats: z
    .object({ files: z.number(), nodes: z.number(), edges: z.number() })
    .nullable()
    .optional(),
});
export const repositoriesSchema = z.object({
  project_id: z.string().nullable(),
  name: z.string(),
  workspace: z.string(),
  repositories: z.array(repository),
  errors: z.array(z.object({ path: z.string(), error: z.string() })),
});
export const indexResultSchema = z.object({
  results: z.array(
    z.object({
      repository: z.string(),
      name: z.string().optional(),
      accepted: z.boolean(),
      error: z.string().optional(),
    }),
  ),
  errors: z.array(z.object({ path: z.string(), error: z.string() })),
});
export const TencentMemory = Rpc.define({
  id: pluginID,
  methods: {
    rulesList: {
      input: z
        .strictObject({ scope: ruleScope })
        .describe("Select the global or current project rule inventory."),
      output: ruleList,
      errors: rulesErrors,
    },
    rulesChange: {
      input: ruleChange,
      output: ruleList,
      errors: rulesErrors,
    },
    rulesHistory: {
      input: z
        .strictObject({
          sessionID: z
            .string()
            .min(1)
            .max(128)
            .describe("Session whose injected rules to inspect."),
        })
        .describe("Select a session's rule-load history."),
      output: rulesHistory,
      errors: rulesErrors,
    },
    status: {
      input: empty,
      output: z.object({
        ready: z.boolean(),
        dataDir: z.string(),
        tools: z.number().int(),
        error: z.string().optional(),
        embedding: z
          .object({
            baseUrl: z.string(),
            model: z.string(),
            dimensions: z.number().int(),
          })
          .optional(),
      }),
    },
    panel: { input: empty, output: z.object({ url: z.url() }) },
    readBmadArtifact: {
      input: z
        .strictObject({ path: bmadArtifactPath })
        .describe("Identifies the BMAD artifact to open in OpenCode."),
      output: bmadArtifact,
    },
    embeddingStatus: { input: empty, output: embeddingState },
    probeEmbedding: {
      input: embeddingInput,
      output: z
        .object({
          dimensions: z
            .number()
            .int()
            .describe("Dimensions returned by the candidate model."),
        })
        .describe("Live connection check result."),
    },
    applyEmbedding: {
      input: embeddingInput,
      output: z
        .object({
          started: z
            .boolean()
            .describe("Whether an offline rebuild was started."),
        })
        .describe("Rebuild acceptance."),
    },
    repositories: {
      input: empty,
      output: repositoriesSchema,
    },
    index: {
      input: z.object({ repository: z.string().optional() }),
      output: indexResultSchema,
    },
  },
  events: {},
});
