import ui from "@opencode/ui";
import { localRpc } from "./rpc";

interface Runtime {
  ready: boolean;
  error?: string;
  dataDir: string;
  tools: number;
}
interface Embedding {
  phase: string;
  done: number;
  total: number;
  layer?: string;
  error?: string;
  current?: { baseUrl: string; model: string; dimensions: number };
}

export function settings(ctx: WindowContext, changed: ScriptSignal) {
  const rpc = localRpc(ctx);
  const endpoint = ctx.CreateEditor(),
    model = ctx.CreateEditor(),
    key = ctx.CreateEditor();
  key.SetText("");
  const version = () =>
    `${endpoint.Version()}:${model.Version()}:${key.Version()}`;
  // Editor.Version also tracks focus and selection. Only text changes invalidate a probe.
  const inputVersion = () =>
    JSON.stringify([endpoint.Text(), model.Text(), key.Text()]);
  let runtime: Runtime | undefined, status: Embedding | undefined;
  let isBusy = false,
    hasLoaded = false;
  let checked = "",
    notice = "",
    error = "";
  let revision = 0;
  let timer: TaskHandle | undefined;
  const isChanging = () =>
    status?.phase === "checking" || status?.phase === "reindexing";
  function reset() {
    revision++;
    if (timer) task.cancel(timer);
    timer = undefined;
    key.SetText("");
    checked = error = notice = "";
    hasLoaded = false;
    isBusy = false;
    changed.Fire();
  }
  async function load() {
    if (timer) task.cancel(timer);
    timer = undefined;
    const token = ++revision;
    const initial = inputVersion();
    error = "";
    try {
      const next = await rpc<Embedding>("embeddingStatus");
      if (token !== revision) return;
      if (initial !== inputVersion() || key.Text()) hasLoaded = true;
      else if (
        next.current &&
        (!hasLoaded || (isChanging() && next.phase === "complete"))
      ) {
        endpoint.SetText(next.current.baseUrl);
        model.SetText(next.current.model);
        checked = "";
        hasLoaded = true;
      }
      status = next;
      if (isChanging()) timer = task.delay(1, load);
    } catch {
      if (token === revision)
        error = "Could not load embedding settings. Refresh to retry.";
    }
    changed.Fire();
  }
  async function refresh() {
    if (isBusy) return;
    const request = load();
    const token = revision;
    try {
      const next = await rpc<Runtime>("status");
      if (token === revision) runtime = next;
    } catch {
      if (token === revision) runtime = undefined;
    }
    await request;
    changed.Fire();
  }
  async function verify(shouldApply: boolean) {
    if (
      isBusy ||
      isChanging() ||
      !endpoint.Text().trim() ||
      !model.Text().trim()
    )
      return;
    const fingerprint = inputVersion();
    const token = revision;
    if (shouldApply) {
      if (
        checked !== fingerprint ||
        !(await ctx.GetService("Dialog").ConfirmAsync({
          title: "Change embedding model?",
          body: "Tencent Memory will pause while it rebuilds the vector index. A backup of the previous index and settings is kept for recovery.",
          confirmLabel: "Rebuild index",
        }))
      )
        return;
      if (token !== revision || inputVersion() !== fingerprint) return;
    }
    isBusy = true;
    notice = error = checked = "";
    changed.Fire();
    const input = {
      baseUrl: endpoint.Text().trim(),
      model: model.Text().trim(),
      ...(key.Text().trim() ? { apiKey: key.Text().trim() } : {}),
    };
    try {
      if (shouldApply) {
        const result = await rpc<{ started: boolean }>("applyEmbedding", input);
        if (token !== revision) return;
        key.SetText("");
        if (!result.started)
          notice = "No rebuild started. Check the current model.";
        hasLoaded = false;
      } else {
        const result = await rpc<{ dimensions: number }>(
          "probeEmbedding",
          input,
        );
        if (token !== revision) return;
        checked = fingerprint;
        notice = `Connection works · ${result.dimensions} dimensions.`;
      }
    } catch (cause) {
      if (token === revision) error = String(cause);
    } finally {
      if (token === revision) {
        isBusy = false;
        changed.Fire();
      }
    }
    if (shouldApply && token === revision && !error) await load();
  }
  function render() {
    const disabled = isBusy || isChanging();
    const canCheck =
      !disabled && !!endpoint.Text().trim() && !!model.Text().trim();
    const current = status?.current;
    return ui.col({ gap: 12, w: "full" }, [
      ui.settingsList({ title: "Runtime" }, [
        ui.settingsRow({
          id: "status",
          title: "Status",
          description: runtime?.ready
            ? "Running"
            : runtime?.error || "Unavailable",
        }),
        runtime &&
          ui.settingsRow({
            id: "tools",
            title: "Memory tools",
            description: String(runtime.tools),
          }),
        runtime &&
          ui.settingsRow({
            id: "data",
            title: "Data directory",
            description: runtime.dataDir,
          }),
      ]),
      ui.settingsList({ title: "Embedding" }, [
        current &&
          ui.settingsRow({
            id: "current",
            title: "Current model",
            description: `${current.model} · ${current.dimensions} dimensions`,
          }),
        ui.settingsRow(
          {
            id: "endpoint",
            title: "Endpoint",
            description: "OpenAI compatible /v1 endpoint",
          },
          ui.field({
            key: "url",
            label: "Embedding endpoint",
            editor: endpoint,
            disabled,
            w: 250,
          }),
        ),
        ui.settingsRow(
          { id: "model", title: "Model" },
          ui.field({
            key: "model",
            label: "Embedding model",
            editor: model,
            disabled,
            w: 250,
          }),
        ),
        ui.settingsRow(
          {
            id: "key",
            title: "API key",
            description:
              "Leave blank for unauthenticated local servers or to keep the current key for this endpoint.",
          },
          ui.field({
            key: "key",
            label: "Embedding API key",
            editor: key,
            secure: true,
            disabled,
            w: 210,
          }),
        ),
        ui.settingsRow(
          { id: "defaults", title: "Local server" },
          ui.button({
            text: "LM Studio defaults",
            disabled,
            onPress: () => {
              endpoint.SetText("http://127.0.0.1:1234/v1");
              model.SetText("text-embedding-bge-m3");
              key.SetText("");
              checked = notice = "";
              changed.Fire();
            },
          }),
        ),
        ui.settingsRow(
          { id: "check", title: "Verify connection" },
          ui.button({
            text: "Check connection",
            disabled: !canCheck,
            onPress: () => verify(false),
          }),
        ),
        ui.settingsRow(
          {
            id: "apply",
            title: "Apply model",
            description:
              "Rebuild the vector index, keeping your memory and a backup of the previous index.",
          },
          ui.button({
            text: "Rebuild index",
            variant: "contrast",
            disabled: !canCheck || checked !== inputVersion(),
            onPress: () => verify(true),
          }),
        ),
      ]),
      isChanging() &&
        ui.text(
          `Rebuilding embeddings: ${status?.phase} · ${status?.done}/${status?.total} ${status?.layer ?? ""}`,
          { role: "status", wrap: true },
        ),
      status?.phase === "complete" &&
        ui.text("Embedding index rebuilt.", { role: "status" }),
      notice && ui.text(notice, { role: "status", wrap: true }),
      (error || status?.error) &&
        ui.text(error || status?.error || "", {
          role: "alert",
          color: "status-danger",
          wrap: true,
        }),
    ]);
  }
  return { render, version, refresh, reset };
}
