declare module "*integration.mjs" {
  import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
  export type Configuration = {
    gatewayUrl: string;
    knowledgeUrl: string;
    serviceId: string;
    userId: string;
    teamId: string;
    agentId: string;
    gatewayApiKey: string;
    knowledgeServiceKey: string;
    nativeKnowledgeProjectsDir: string;
  };
  export function createServer(config: Configuration): Promise<McpServer>;
  export function memoryScope(workspace: string): string;
  export function nativeConfig(dataDir: string): {
    root: string;
    panelUrl: string;
    settings: Record<string, unknown>;
  };
  export function startNativeMemory(
    bundle: string,
    dataDir: string,
  ): Promise<string>;
  export function stopNativeMemory(): Promise<void>;
  export function configureEmbeddingRuntime(
    bundle: string,
    dataDir: string,
  ): void;
  export function stopEmbeddingJob(): Promise<void>;
  export function embeddingStatus(): {
    available: boolean;
    phase: string;
    done: number;
    total: number;
    layer?: string;
    error?: string;
    current?: {
      baseUrl: string;
      model: string;
      dimensions: number;
      hasApiKey: boolean;
    };
  };
  export function probeEmbedding(input: {
    baseUrl: string;
    model: string;
    apiKey?: string;
  }): Promise<{ dimensions: number }>;
  export function applyEmbedding(input: {
    baseUrl: string;
    model: string;
    apiKey?: string;
  }): void;
  export class TencentMemoryClient {
    constructor(config: Configuration);
    call<T = Record<string, unknown>>(
      route: string,
      body: Record<string, unknown>,
    ): Promise<T>;
    search(
      query: string,
      limit?: number,
      excerptLength?: number,
      options?: Record<string, unknown>,
    ): Promise<{
      items: Array<{ content: string; source_path?: string }>;
      degraded: boolean;
    }>;
  }
  export const runWithBinding: <T>(
    binding: import("./binding").Binding,
    action: () => T,
  ) => T;
}
