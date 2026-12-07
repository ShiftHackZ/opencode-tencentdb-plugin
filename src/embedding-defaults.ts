export const defaultEmbedding = {
  provider: "openai_compatible",
  baseUrl: "http://127.0.0.1:1234/v1",
  model: "text-embedding-bge-m3",
  // Tencent requires a nonempty key even for a local server without authentication.
  apiKey: "lm-studio",
  dimensions: 1024,
  sendDimensions: false,
  maxInputChars: 8192,
  timeoutMs: 60000,
};
