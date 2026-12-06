import {
  Command,
  MenuItem,
  Panel,
  Plugin,
  SettingsPage,
  usePlugin,
  type Context,
} from "@opencode/plugin/gui";
import type { MountedSession } from "@opencode/plugin/gui";
import { createResource, createSignal, For, Show } from "solid-js";
import { TencentMemory } from "./rpc.js";
import { EmbeddingSettings } from "./embedding-settings.js";
import { registerBmadArtifacts } from "./bmad-artifact-preview.js";

const tab = {
  id: "memory",
  title: "Tencent Memory",
  closable: "compact" as const,
};

async function loadStatus(ctx: Context) {
  return ctx.client.rpc(TencentMemory).status({});
}

const statusCache = new WeakMap<
  Context,
  Awaited<ReturnType<typeof loadStatus>>
>();

function Tabs(props: {
  active: string;
  select: (tab: string) => void;
  items: Array<{ id: string; title: string }>;
}) {
  return (
    <div
      role="tablist"
      style={{ display: "flex", gap: "16px", padding: "0 16px" }}
    >
      <For each={props.items}>
        {(item) => (
          <button
            type="button"
            role="tab"
            aria-selected={props.active === item.id}
            onClick={() => props.select(item.id)}
            style={{
              padding: "12px 4px",
              border: "0",
              "border-bottom":
                props.active === item.id
                  ? "2px solid currentColor"
                  : "2px solid transparent",
              background: "transparent",
              color: "inherit",
              cursor: "pointer",
              font: "inherit",
            }}
          >
            {item.title}
          </button>
        )}
      </For>
    </div>
  );
}

function HubFrame(props: { session?: MountedSession }) {
  const ctx = usePlugin();
  const [panel] = createResource(
    () => props.session?.directory ?? "global",
    () =>
      (props.session?.server.client ?? ctx.client)
        .rpc(TencentMemory)
        .panel(
          {},
          props.session
            ? { location: { directory: props.session.directory } }
            : undefined,
        ),
  );
  return (
    <div style={{ display: "flex", flex: "1", "min-height": "0" }}>
      <Show when={panel.error}>
        <p role="alert">Tencent Memory is unavailable. Reload OpenCode.</p>
      </Show>
      <Show when={panel()}>
        {(data) => (
          <iframe
            title="Tencent Memory Hub"
            src={data().url}
            style={{ flex: "1", width: "100%", height: "100%", border: "0" }}
          />
        )}
      </Show>
    </div>
  );
}

function GlobalMemory() {
  const ctx = usePlugin();
  const ui = ctx.ui;
  const [active, setActive] = createSignal("hub");
  const [status, { refetch }] = createResource(
    async () => {
      const result = await loadStatus(ctx);
      statusCache.set(ctx, result);
      return result;
    },
    { initialValue: statusCache.get(ctx) },
  );
  return (
    <div
      style={{
        display: "flex",
        "flex-direction": "column",
        height: "100dvh",
        "min-height": "650px",
      }}
    >
      <h2 style={{ margin: "16px 20px 4px" }}>Tencent Memory</h2>
      <Tabs
        active={active()}
        select={setActive}
        items={[
          { id: "hub", title: "Memory Hub" },
          { id: "settings", title: "Settings" },
        ]}
      />
      <div
        role="tabpanel"
        aria-label="Memory Hub"
        aria-hidden={active() !== "hub"}
        style={{
          display: active() === "hub" ? "flex" : "none",
          flex: "1",
          "min-height": "0",
        }}
      >
        <HubFrame />
      </div>
      <div
        role="tabpanel"
        aria-label="Settings"
        aria-hidden={active() !== "settings"}
        style={{
          display: active() === "settings" ? "block" : "none",
          flex: "1",
          "min-height": "0",
          overflow: "auto",
        }}
      >
        <ui.SettingsLayout
          title="Runtime Settings"
          description="The local TencentDB service and its embedding configuration."
          actions={
            <ui.Button onClick={() => void refetch()}>Refresh</ui.Button>
          }
        >
          <Show when={status.error}>
            <p role="alert">Could not load Tencent Memory settings.</p>
          </Show>
          <Show when={status()}>
            {(data) => (
              <ui.SettingsSection title="Runtime">
                <ui.SettingsRow
                  title="Status"
                  description={
                    data().ready ? "Running" : (data().error ?? "Unavailable")
                  }
                />
                <ui.SettingsRow
                  title="Memory tools"
                  description={String(data().tools)}
                />
                <ui.SettingsRow
                  title="Data directory"
                  description={data().dataDir}
                />
              </ui.SettingsSection>
            )}
          </Show>
          <EmbeddingSettings />
        </ui.SettingsLayout>
      </div>
    </div>
  );
}

function CodeIndexes(props: { session: MountedSession }) {
  const ctx = usePlugin();
  const ui = ctx.ui;
  const rpc = () => props.session.server.client.rpc(TencentMemory);
  const options = () => ({ location: { directory: props.session.directory } });
  const [catalog, { refetch }] = createResource(
    () => props.session.directory,
    () => rpc().repositories({}, options()),
  );
  const [busy, setBusy] = createSignal(false);
  const [notice, setNotice] = createSignal("");

  async function index(repository?: string) {
    setBusy(true);
    setNotice("");
    try {
      const result = await rpc().index({ repository }, options());
      const accepted = result.results.filter((item) => item.accepted).length;
      const failed = result.results.length - accepted;
      setNotice(
        `${accepted} index job${accepted === 1 ? "" : "s"} started${failed ? `, ${failed} failed` : ""}. Refresh to check completion.`,
      );
      await refetch();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      role="tabpanel"
      aria-label="Code Indexes"
      style={{ flex: "1", "min-height": "0", overflow: "auto" }}
    >
      <ui.SettingsLayout
        title="Code Indexes"
        description="Git repositories are discovered automatically under this project. Index each repository separately."
        actions={
          <div style={{ display: "flex", gap: "8px" }}>
            <ui.Button
              onClick={() => void refetch()}
              disabled={busy()}
              busy={catalog.loading}
            >
              Refresh
            </ui.Button>
            <ui.Button
              variant="contrast"
              onClick={() => void index()}
              disabled={busy() || !catalog()?.repositories.length}
            >
              Index all
            </ui.Button>
          </div>
        }
      >
        <Show when={catalog.error}>
          <p role="alert">{String(catalog.error)}</p>
        </Show>
        <Show when={notice()}>
          <p role="status">{notice()}</p>
        </Show>
        <Show when={catalog()}>
          {(data) => (
            <ui.SettingsSection
              title={`${data().repositories.length} discovered ${data().repositories.length === 1 ? "repository" : "repositories"}`}
              footer={data().workspace}
            >
              <Show when={!data().repositories.length}>
                <p>
                  No Git repositories found within three folder levels of this
                  project.
                </p>
              </Show>
              <For each={data().repositories}>
                {(repo) => (
                  <ui.SettingsRow
                    title={`${repo.name} · ${repo.status}`}
                    description={`${repo.path}${repo.indexed_at ? ` · indexed ${repo.indexed_at}` : ""}${repo.stats ? ` · ${repo.stats.files} files` : ""}${repo.error ? ` · ${repo.error}` : ""}`}
                  >
                    <ui.Button
                      onClick={() => void index(repo.path)}
                      disabled={
                        busy() ||
                        repo.status === "pending" ||
                        repo.status === "processing" ||
                        repo.status === "unavailable"
                      }
                    >
                      {repo.status === "ready" ? "Refresh index" : "Index"}
                    </ui.Button>
                  </ui.SettingsRow>
                )}
              </For>
              <For each={data().errors}>
                {(error) => (
                  <p role="alert">
                    {error.path}: {error.error}
                  </p>
                )}
              </For>
            </ui.SettingsSection>
          )}
        </Show>
      </ui.SettingsLayout>
    </div>
  );
}

function ProjectMemory(props: { session: MountedSession }) {
  const [active, setActive] = createSignal("hub");
  return (
    <div
      style={{
        display: "flex",
        "flex-direction": "column",
        width: "100%",
        height: "100%",
        "min-height": "0",
      }}
    >
      <Tabs
        active={active()}
        select={setActive}
        items={[
          { id: "hub", title: "Memory Hub" },
          { id: "indexes", title: "Code Indexes" },
        ]}
      />
      <div
        role="tabpanel"
        aria-label="Memory Hub"
        aria-hidden={active() !== "hub"}
        style={{
          display: active() === "hub" ? "flex" : "none",
          flex: "1",
          "min-height": "0",
        }}
      >
        <HubFrame session={props.session} />
      </div>
      <div
        style={{
          display: active() === "indexes" ? "flex" : "none",
          flex: "1",
          "min-height": "0",
        }}
        aria-hidden={active() !== "indexes"}
      >
        <CodeIndexes session={props.session} />
      </div>
    </div>
  );
}

export default Plugin.define({
  setup(ctx) {
    registerBmadArtifacts(ctx);
    const open = () => {
      const session = ctx.sessions.current();
      if (session?.server.local)
        ctx.layout.open(`${ctx.id}:${tab.id}`, session);
    };
    ctx.add(SettingsPage, {
      id: "memory",
      title: "Tencent Memory",
      icon: "brain",
      render: () => <GlobalMemory />,
    });
    ctx.add(Command, {
      id: "settings",
      title: "Open Tencent Memory",
      run: () => ctx.layout.settings("memory"),
    });
    ctx.add(MenuItem, (): MenuItem | undefined => {
      const session = ctx.sessions.current();
      if (!session?.server.local) return undefined;
      return {
        menu: "session.panel",
        id: tab.id,
        title: tab.title,
        icon: "brain",
        run: open,
        opened: ctx.layout.state(`${ctx.id}:${tab.id}`, session) !== "closed",
      };
    });
    ctx.add(Panel, {
      id: tab.id,
      region: "side",
      width: 700,
      list: ({ open, session }) =>
        session.server.local && open.includes(tab.id) ? [tab] : [],
      render: (input) => <ProjectMemory session={input.session} />,
    });
  },
});
