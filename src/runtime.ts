import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import { createServer as portProbe } from "node:net";
import { randomBytes } from "node:crypto";
import { mkdir, readFile, writeFile, rm, realpath } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import {
  nativeConfig,
  configureEmbeddingRuntime,
  embeddingStatus,
  probeEmbedding,
  applyEmbedding,
  stopEmbeddingJob,
  startNativeMemory,
  stopNativeMemory,
  TencentMemoryClient,
  type Configuration,
} from "../dist/integration.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const optionsSchema = z.object({
  dataDir: z.string().min(1).optional(),
  runtimeDir: z.string().min(1).optional(),
  projectless: z.boolean().default(false),
});
type Options = z.infer<typeof optionsSchema>;
type Model = { id: string; providerID: string; variant?: string };
type Generate = (prompt: string, signal: AbortSignal) => Promise<string>;
type Capability = { model: Model; generate: Generate; expires: number };
const nonce = () => randomBytes(32).toString("hex");

async function freePort(): Promise<number> {
  const server = portProbe();
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  if (!address || typeof address === "string")
    throw new Error("Could not allocate a memory port.");
  await new Promise<void>((resolve, reject) =>
    server.close((e) => (e ? reject(e) : resolve())),
  );
  return address.port;
}

async function rawBody(
  request: IncomingMessage,
  limit = 1024 * 1024,
): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > limit) throw new Error("Memory request exceeds its size limit.");
    chunks.push(Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

/** One runtime per OpenCode server, shared across its project plugin instances. */
export class Runtime {
  config!: Configuration;
  dataDir: string;
  panelUrl = "";
  origin = "";
  private lock = "";
  private lockOwner = "";
  private capabilities = new Map<string, Capability>();
  private tickets = new Map<string, number>();
  private browserKeys = new Map<string, number>();
  private server = createServer((request, response) => {
    void this.serve(request, response);
  });
  private cookie = "";
  constructor(readonly options: Options) {
    this.dataDir = path.resolve(
      options.dataDir ??
        path.join(
          process.env.XDG_DATA_HOME ?? path.join(homedir(), ".local/share"),
          "opencode/tencentdb-plugin",
        ),
    );
  }
  async start() {
    const bundle = path.resolve(
      this.options.runtimeDir ??
        path.join(root, "runtime", `${process.platform}-${process.arch}`),
    );
    await readFile(path.join(bundle, "runtime.json")); // Fail before creating an incomplete profile.
    await mkdir(this.dataDir, { recursive: true, mode: 0o700 });
    this.dataDir = await realpath(this.dataDir);
    this.lock = path.join(this.dataDir, "runtime.lock");
    this.lockOwner = JSON.stringify({ pid: process.pid, nonce: nonce() });
    try {
      await writeFile(this.lock, this.lockOwner, { flag: "wx", mode: 0o600 });
    } catch (cause) {
      if ((cause as NodeJS.ErrnoException).code !== "EEXIST") throw cause;
      const owner = JSON.parse(await readFile(this.lock, "utf8")) as {
        pid: number;
      };
      try {
        process.kill(owner.pid, 0);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error;
        await rm(this.lock); // Reclaim only a positively dead owner; never stop another server.
        await writeFile(this.lock, this.lockOwner, { flag: "wx", mode: 0o600 });
      }
      if ((await readFile(this.lock, "utf8")) !== this.lockOwner)
        throw new Error("Another OpenCode process owns this memory directory.");
    }
    try {
      configureEmbeddingRuntime(bundle, this.dataDir);
      const settings = path.join(
        this.dataDir,
        "tencentdb/runtime-settings.json",
      );
      try {
        await readFile(settings);
      } catch (cause) {
        if ((cause as NodeJS.ErrnoException).code !== "ENOENT") throw cause;
        await mkdir(path.dirname(settings), { recursive: true, mode: 0o700 });
        const ports = new Set<number>();
        while (ports.size < 3) ports.add(await freePort());
        const [corePort, knowledgePort, panelPort] = [...ports];
        await writeFile(
          settings,
          JSON.stringify(
            {
              corePort,
              knowledgePort,
              panelPort,
              embedding: {
                provider: "openai",
                baseUrl: "http://127.0.0.1:11434/v1",
                apiKey: "ollama",
                model: "bge-m3",
                dimensions: 1024,
                sendDimensions: false,
                maxInputChars: 8192,
                timeoutMs: 60000,
              },
              knowledgeWorkspaces: [],
            },
            null,
            2,
          ),
          { flag: "wx", mode: 0o600 },
        );
      }
      const configFile = await startNativeMemory(bundle, this.dataDir);
      this.config = JSON.parse(
        await readFile(configFile, "utf8"),
      ) as Configuration;
      this.panelUrl = nativeConfig(this.dataDir).panelUrl;
      await new Promise<void>((resolve, reject) => {
        this.server.once("error", reject);
        this.server.listen(0, "127.0.0.1", resolve);
      });
      const address = this.server.address();
      if (!address || typeof address === "string")
        throw new Error("Memory host could not listen.");
      this.origin = `http://127.0.0.1:${address.port}`;
      this.cookie = `opencode_tc_${address.port}`;
    } catch (cause) {
      await this.stop();
      throw cause;
    }
    return this;
  }
  client() {
    return new TencentMemoryClient(this.config);
  }
  embeddingStatus() {
    return embeddingStatus();
  }
  probeEmbedding(input: { baseUrl: string; model: string; apiKey?: string }) {
    return probeEmbedding(input);
  }
  applyEmbedding(input: { baseUrl: string; model: string; apiKey?: string }) {
    applyEmbedding(input);
  }
  generation(model: Model, generate: Generate) {
    for (const [key, value] of this.capabilities)
      if (value.expires < Date.now()) this.capabilities.delete(key);
    if (this.capabilities.size >= 1000)
      throw new Error("Too many pending memory generation jobs.");
    const token = nonce();
    this.capabilities.set(token, {
      model: { ...model },
      generate,
      expires: Date.now() + 24 * 60 * 60_000,
    });
    return {
      base_url: `${this.origin}/v1`,
      model: `${model.providerID}/${model.id}`,
      callback_token: token,
    };
  }
  panel() {
    for (const [key, expires] of this.tickets)
      if (expires < Date.now()) this.tickets.delete(key);
    const ticket = nonce();
    this.tickets.set(ticket, Date.now() + 60_000);
    return `${this.origin}/?ticket=${ticket}`;
  }
  private async serve(request: IncomingMessage, response: ServerResponse) {
    try {
      if (request.headers.host !== new URL(this.origin).host) {
        response.writeHead(403).end();
        return;
      }
      const url = new URL(request.url ?? "/", this.origin);
      if (url.pathname === "/v1/chat/completions") {
        const token =
          request.headers.authorization?.replace(/^Bearer /, "") ?? "";
        const job = this.capabilities.get(token);
        if (!job || job.expires < Date.now()) {
          response.writeHead(401).end();
          return;
        }
        if (request.method !== "POST") {
          response.writeHead(405).end();
          return;
        }
        const input = z
          .record(z.string(), z.unknown())
          .parse(JSON.parse((await rawBody(request)).toString("utf8")));
        if (
          input.model !== `${job.model.providerID}/${job.model.id}` ||
          input.stream === true ||
          input.tools
        )
          throw new Error(
            "Memory generation must use its bound model without tools or streaming.",
          );
        const messages = z
          .array(z.object({ role: z.string(), content: z.unknown() }))
          .min(1)
          .parse(input.messages);
        const signal = AbortSignal.timeout(300_000);
        const text = await job.generate(
          messages
            .map(
              (m) =>
                `${m.role}:\n${typeof m.content === "string" ? m.content : JSON.stringify(m.content)}`,
            )
            .join("\n\n"),
          signal,
        );
        response.writeHead(200, { "Content-Type": "application/json" }).end(
          JSON.stringify({
            id: "memory-generation",
            object: "chat.completion",
            model: input.model,
            choices: [
              {
                index: 0,
                message: { role: "assistant", content: text },
                finish_reason: "stop",
              },
            ],
          }),
        );
        return;
      }
      const ticket = url.searchParams.get("ticket");
      let bootstrap = "";
      if (ticket && (this.tickets.get(ticket) ?? 0) > Date.now()) {
        this.tickets.delete(ticket);
        bootstrap = nonce();
        this.browserKeys.set(bootstrap, Date.now() + 12 * 60 * 60_000);
        response.setHeader(
          "Set-Cookie",
          `${this.cookie}=${bootstrap}; HttpOnly; SameSite=Strict; Path=/; Max-Age=43200`,
        );
      }
      const headerKey = request.headers["x-opencode-tencent-session"];
      const key =
        bootstrap ||
        (typeof headerKey === "string" ? headerKey : "") ||
        request.headers.cookie
          ?.split(";")
          .map((c) => c.trim())
          .find((c) => c.startsWith(`${this.cookie}=`))
          ?.slice(this.cookie.length + 1) ||
        "";
      const asset =
        request.method === "GET" &&
        (url.pathname === "/logo.png" ||
          /^\/assets\/[a-zA-Z0-9_.-]+\.(js|css|svg|png|woff2?)$/.test(
            url.pathname,
          ));
      if (!asset && (this.browserKeys.get(key) ?? 0) <= Date.now()) {
        response
          .writeHead(401)
          .end("Open Tencent Memory from OpenCode to sign in.");
        return;
      }
      if (request.headers.origin && request.headers.origin !== this.origin) {
        response.writeHead(403).end();
        return;
      }
      const forwardHeaders: Record<string, string> = {};
      for (const name of [
        "content-type",
        "x-tdai-service-id",
        "x-tdai-user-key",
      ]) {
        const value = request.headers[name];
        if (typeof value === "string") forwardHeaders[name] = value;
      }
      const upstream = await fetch(
        new URL(url.pathname + (ticket ? "" : url.search), this.panelUrl),
        {
          method: request.method,
          redirect: "error",
          signal: AbortSignal.timeout(30_000),
          headers: forwardHeaders,
          body: ["GET", "HEAD"].includes(request.method ?? "")
            ? undefined
            : Uint8Array.from(await rawBody(request, 20 * 1024 * 1024)),
        },
      );
      const headers: Record<string, string> = {
        "Content-Type":
          upstream.headers.get("content-type") ?? "application/octet-stream",
        "Cache-Control": "no-store",
        "Referrer-Policy": "no-referrer",
      };
      if (
        upstream.headers.get("content-type")?.includes("text/html") &&
        url.pathname === "/"
      ) {
        const userKey = (
          await readFile(
            path.join(this.dataDir, "tencentdb/business-key"),
            "utf8",
          )
        ).trim();
        const identity = await this.client().call<{ user: unknown }>(
          "meta/auth/verify",
          { user_key: userKey },
        );
        const session = JSON.stringify({
          authMethod: "user_key",
          instanceId: "default",
          instanceName: "OpenCode",
          userKey,
          user: identity.user,
        }).replace(/</g, "\\u003c");
        // Cross-site Desktop iframes may block cookies. Add a capability only to same-origin fetches.
        const html = (await upstream.text()).replace(
          "<head>",
          `<head><script>localStorage.setItem('tdai-panel.session',JSON.stringify(${session}));const originalFetch=window.fetch.bind(window);window.fetch=(input,init)=>{const r=new Request(input,init);if(new URL(r.url).origin!==location.origin)return originalFetch(r);const h=new Headers(r.headers);h.set('X-OpenCode-Tencent-Session',${JSON.stringify(key)});return originalFetch(new Request(r,{headers:h}));};</script>`,
        );
        response.writeHead(upstream.status, headers).end(html);
      } else
        response
          .writeHead(upstream.status, headers)
          .end(Buffer.from(await upstream.arrayBuffer()));
    } catch {
      response
        .writeHead(502, { "Content-Type": "text/plain" })
        .end("Tencent memory request failed. Check the private runtime logs.");
    }
  }
  async stop() {
    this.capabilities.clear();
    this.tickets.clear();
    this.browserKeys.clear();
    this.server.closeAllConnections();
    if (this.server.listening)
      await new Promise<void>((resolve) => this.server.close(() => resolve()));
    await stopEmbeddingJob();
    await stopNativeMemory();
    if (
      this.lock &&
      (await readFile(this.lock, "utf8").catch(() => "")) === this.lockOwner
    )
      await rm(this.lock);
  }
}

type Shared = {
  key: string;
  refs: number;
  runtime: Promise<Runtime>;
  closing?: Promise<void>;
};
const key = Symbol.for("opencode-tencentdb-plugin.runtime.v1");
const host = globalThis as typeof globalThis & { [key]?: Shared };
export async function acquire(options: Options) {
  while (host[key]?.closing) await host[key]!.closing;
  const identity = JSON.stringify({
    dataDir: options.dataDir,
    runtimeDir: options.runtimeDir,
  });
  if (host[key] && host[key].key !== identity)
    throw new Error(
      "Tencent runtime settings must be identical across OpenCode projects. Set them globally.",
    );
  const state = (host[key] ??= {
    key: identity,
    refs: 0,
    runtime: new Runtime(options).start(),
  });
  state.refs++;
  let runtime: Runtime;
  try {
    runtime = await state.runtime;
  } catch (cause) {
    if (--state.refs === 0) delete host[key];
    throw cause;
  }
  let released = false;
  return {
    runtime,
    async release() {
      if (released) return;
      released = true;
      if (--state.refs === 0) {
        state.closing = runtime.stop().finally(() => {
          if (host[key] === state) delete host[key];
        });
        await state.closing;
      }
    },
  };
}
