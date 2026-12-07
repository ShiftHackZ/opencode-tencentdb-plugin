import { usePlugin } from "@opencode/plugin/gui";
import {
  createEffect,
  createResource,
  createSignal,
  onCleanup,
  Show,
} from "solid-js";
import { TencentMemory } from "./rpc.js";
import { defaultEmbedding } from "./embedding-defaults.js";

export function EmbeddingSettings() {
  const ctx = usePlugin();
  const ui = ctx.ui;
  const rpc = () => ctx.client.rpc(TencentMemory);
  const [status, { refetch }] = createResource(() => rpc().embeddingStatus({}));
  const [baseUrl, setBaseUrl] = createSignal("");
  const [model, setModel] = createSignal("");
  const [apiKey, setApiKey] = createSignal("");
  const [checked, setChecked] = createSignal("");
  const [notice, setNotice] = createSignal("");
  const [busy, setBusy] = createSignal(false);
  let initialized = false;

  createEffect(() => {
    const current = status()?.current;
    if (current && !initialized) {
      setBaseUrl(current.baseUrl);
      setModel(current.model);
      initialized = true;
    }
  });
  createEffect(() => {
    if (!["checking", "reindexing"].includes(status()?.phase ?? "")) return;
    const timer = setInterval(() => void refetch(), 1000);
    onCleanup(() => clearInterval(timer));
  });
  createEffect(() => {
    if (status()?.phase === "complete") {
      const current = status()?.current;
      if (current) {
        setBaseUrl(current.baseUrl);
        setModel(current.model);
      }
    }
  });

  const fingerprint = () => JSON.stringify([baseUrl(), model(), apiKey()]);
  const input = () => ({
    baseUrl: baseUrl().trim(),
    model: model().trim(),
    apiKey: apiKey().trim() || undefined,
  });
  const changing = () =>
    ["checking", "reindexing"].includes(status()?.phase ?? "");
  const ready = () =>
    !!baseUrl().trim() && !!model().trim() && !busy() && !changing();

  async function check() {
    setBusy(true);
    setNotice("");
    setChecked("");
    try {
      const result = await rpc().probeEmbedding(input());
      setChecked(fingerprint());
      setNotice(`Connection works · ${result.dimensions} dimensions.`);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }

  async function apply() {
    if (checked() !== fingerprint()) return;
    const confirmed = await ctx.dialogs.confirm({
      title: "Change embedding model?",
      description:
        "Tencent Memory will pause while it rebuilds the vector index. A backup of the previous index and settings is kept for recovery.",
      confirm: "Rebuild index",
    });
    if (!confirmed) return;
    setBusy(true);
    setNotice("");
    try {
      await rpc().applyEmbedding(input());
      setApiKey("");
      setChecked("");
      await refetch();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <ui.SettingsSection
      title="Embedding"
      footer="Changing the model rebuilds the vector index. Existing memory stays in place and the previous index is backed up."
    >
      <Show when={status.error}>
        <p role="alert">Could not load embedding settings.</p>
      </Show>
      <Show when={status()?.current}>
        {(current) => (
          <ui.SettingsRow
            title="Current model"
            description={`${current().model} · ${current().dimensions} dimensions`}
          />
        )}
      </Show>
      <ui.SettingsRow
        title="Endpoint"
        description="OpenAI compatible /v1 endpoint"
      >
        <ui.TextInput
          label="Embedding endpoint"
          value={baseUrl()}
          onInput={setBaseUrl}
          disabled={changing()}
        />
      </ui.SettingsRow>
      <ui.SettingsRow title="Model">
        <ui.TextInput
          label="Embedding model"
          value={model()}
          onInput={setModel}
          disabled={changing()}
        />
      </ui.SettingsRow>
      <ui.SettingsRow
        title="API key"
        description="Leave blank for unauthenticated local servers or to keep the current key for this endpoint."
      >
        <ui.TextInput
          label="Embedding API key"
          type="password"
          value={apiKey()}
          onInput={setApiKey}
          disabled={changing()}
        />
      </ui.SettingsRow>
      <ui.SettingsRow title="Verify and apply">
        <div style={{ display: "flex", gap: "8px", "flex-wrap": "wrap" }}>
          <ui.Button
            onClick={() => {
              setBaseUrl(defaultEmbedding.baseUrl);
              setModel(defaultEmbedding.model);
              setApiKey("");
            }}
            disabled={changing()}
          >
            LM Studio defaults
          </ui.Button>
          <ui.Button
            onClick={() => void check()}
            disabled={!ready()}
            busy={busy()}
          >
            Check connection
          </ui.Button>
          <ui.Button
            variant="contrast"
            onClick={() => void apply()}
            disabled={!ready() || checked() !== fingerprint()}
          >
            Rebuild index
          </ui.Button>
        </div>
      </ui.SettingsRow>
      <Show when={changing()}>
        <p role="status" style={{ padding: "0 16px" }}>
          Rebuilding embeddings: {status()?.phase} · {status()?.done}/
          {status()?.total} {status()?.layer ?? ""}
        </p>
      </Show>
      <Show when={status()?.phase === "complete"}>
        <p role="status" style={{ padding: "0 16px" }}>
          Embedding index rebuilt.
        </p>
      </Show>
      <Show when={status()?.error || notice()}>
        <p
          role={status()?.error ? "alert" : "status"}
          style={{ padding: "0 16px" }}
        >
          {status()?.error || notice()}
        </p>
      </Show>
    </ui.SettingsSection>
  );
}
