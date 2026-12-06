import { build } from "esbuild";
await build({
  stdin: {
    contents: `export { createServer } from './vendor/integration/server';
export { TencentMemoryClient, memoryScope } from './vendor/integration/tencentMemoryClient';
export { nativeConfig } from './vendor/integration/native/config';
export { startNativeMemory, stopNativeMemory } from './vendor/integration/native/index';
export { configureEmbeddingRuntime, embeddingStatus, probeEmbedding, applyEmbedding, stopEmbeddingJob } from './vendor/integration/native/embedding';
export { runWithBinding } from './src/binding';`,
    resolveDir: process.cwd(),
    loader: "ts",
  },
  outfile: "dist/integration.mjs",
  bundle: true,
  platform: "node",
  format: "esm",
  packages: "external",
});
