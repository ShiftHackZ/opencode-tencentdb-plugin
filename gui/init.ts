import plugin from "@opencode/plugin";
import ui from "@opencode/ui";
import { localRpc } from "./rpc";
import { registerArtifacts } from "./artifacts";
import { settings } from "./settings";
import { indexes } from "./indexes";

const id = "memory",
  title = "Tencent Memory",
  icon = "brain";

export default plugin.defineWindow((ctx) => {
  const embeds = ctx.GetService("Embeds");
  const dialog = ctx.GetService("Dialog");
  const app = ctx.GetService("App");
  const layout = ctx.GetService("Layout");
  const sessions = ctx.GetService("Sessions");
  const changed = ctx.CreateSignal<[]>();
  const runtime = settings(ctx, changed);
  registerArtifacts(ctx);

  function memory(directory?: string) {
    const rpc = localRpc(ctx, directory);
    const catalog = directory ? indexes(ctx, directory, changed) : undefined;
    let tab = "hub",
      embed = "",
      error = "";
    let revision = 0,
      isLoading = false;
    function close() {
      revision++;
      if (embed) embeds.Close(embed);
      embed = error = "";
      isLoading = false;
    }
    async function load() {
      if (isLoading || embed) return;
      const token = ++revision;
      isLoading = true;
      error = "";
      changed.Fire();
      try {
        if (!embeds.Available()) {
          error = "Embedded web views are unavailable on this build.";
          return;
        }
        const { url } = await rpc<{ url: string }>("panel");
        if (token !== revision) return;
        if (!/^http:\/\/127\.0\.0\.1:\d+\/\?ticket=[0-9a-f]{64}$/.test(url))
          throw new Error("Unexpected panel address");
        const handle = await embeds.CreateAsync({
          url,
          title: "Tencent Memory Hub",
          width: 700,
          height: 720,
        });
        if (token === revision) embed = handle;
        else embeds.Close(handle);
      } catch {
        if (token === revision) error = "Tencent Memory Hub is unavailable.";
      } finally {
        if (token === revision) {
          isLoading = false;
          changed.Fire();
        }
      }
    }
    function refresh() {
      close();
      return load();
    }
    function render() {
      const hasFailed =
        !!embed &&
        ["closed", "error", "unavailable"].includes(embeds.State(embed).status);
      return ui.col({ w: "full", h: "full", gap: 10 }, [
        catalog
          ? ui.tabs({
              w: "full",
              items: [
                { id: "hub", label: "Memory Hub" },
                { id: "options", label: "Code Indexes" },
              ],
              value: tab,
              onChange: (event) => {
                tab = event.value || "hub";
                changed.Fire();
                if (tab === "options") task.spawn(catalog.refresh);
                else task.spawn(load);
              },
            })
          : ui.row({ w: "full", align: "center", pr: 12 }, [
              ui.dialogHeader({
                title: "Memory Hub",
                grow: 1,
                hideClose: true,
              }),
              ui.iconButton({
                icon: "outline-rotate-clockwise",
                label: "Refresh Memory Hub",
                disabled: isLoading,
                onPress: refresh,
              }),
              ui.iconButton({
                icon: "close-small",
                label: "Close Memory Hub",
                onPress: () => {
                  close();
                  dialog.Close();
                },
              }),
            ]),
        catalog && tab !== "hub"
          ? catalog.render()
          : error || hasFailed
            ? ui.col({ pad: 12, gap: 10 }, [
                ui.text(error || "Could not load Tencent Memory Hub.", {
                  role: "alert",
                  wrap: true,
                }),
                ui.button({ text: "Retry", onPress: refresh }),
              ])
            : embed
              ? ui.embed({
                  embed,
                  w: "full",
                  grow: 1,
                  minH: 0,
                  label: "Tencent Memory Hub",
                })
              : ui.text("Loading Memory Hub…", { role: "status" }),
      ]);
    }
    return { render, load, refresh, close };
  }

  const globalHub = memory();
  let isSettingsOpen = false;
  const projects = new Map<string, ReturnType<typeof memory>>();
  type Scope = Pick<PanelProps, "sessionId" | "directory">;
  const key = (props: Scope) =>
    JSON.stringify([props.sessionId, props.directory]);
  const isLocal = (sessionId: string) =>
    ctx.GetService("Servers").Endpoint("local")?.sameMachine === true &&
    sessions.Get(sessionId)?.serverId === "local";
  function focus(props: Scope) {
    if (!isLocal(props.sessionId) || !props.directory) return;
    const tab = key(props);
    if (!projects.has(tab)) projects.set(tab, memory(props.directory));
    task.spawn(projects.get(tab)!.load);
    changed.Fire();
  }
  function release() {
    const open = new Set(
      sessions
        .Open()
        .filter((session) => session.serverId === "local")
        .map((session) =>
          key({ sessionId: session.id, directory: session.directory }),
        ),
    );
    const active = sessions.Routed();
    if (active?.serverId === "local")
      open.add(key({ sessionId: active.id, directory: active.directory }));
    for (const [tab, project] of projects) {
      if (
        !open.has(tab) ||
        layout.PanelState(id, JSON.parse(tab)[0]) === "closed"
      ) {
        project.close();
        projects.delete(tab);
      }
    }
  }
  function restore() {
    release();
    const session = sessions.Routed();
    if (
      session &&
      isLocal(session.id) &&
      ["selected", "visible"].includes(layout.PanelState(id, session.id))
    )
      focus({ sessionId: session.id, directory: session.directory });
  }
  embeds.Changed.Connect(() => changed.Fire());
  app.RouteChanged.Connect(({ settingsPage }) => {
    if (!isSettingsOpen || settingsPage === `${ctx.id}.${id}`) return;
    isSettingsOpen = false;
    if (dialog.IsOpen("hub")) dialog.Close();
    globalHub.close();
    runtime.reset();
  });
  // Desktop 2.6.4 suspends inline embeds on settings pages, but keeps dialogs live.
  ctx.AddDialog({
    id: "hub",
    title: "Memory Hub",
    size: "x-large",
    onDismiss: globalHub.close,
    render: (view) => view.Memo("hub", changed.Version(), globalHub.render),
  });
  ctx.AddSettingsPage({
    id,
    title,
    icon,
    renderActions: () =>
      ui.button({ text: "Refresh", onPress: runtime.refresh }),
    render: (view) => {
      // A page can first render after the route notification has already fired.
      if (!isSettingsOpen) {
        isSettingsOpen = true;
        task.defer(() => {
          if (isSettingsOpen) return runtime.refresh();
        });
      }
      return view.Memo(
        "memory",
        `${changed.Version()}:${runtime.version()}`,
        () =>
          ui.col({ w: "full", gap: 12 }, [
            ui.settingsList({ title: "Memory Hub" }, [
              ui.settingsRow(
                {
                  id: "hub",
                  title: "Local memory",
                  description:
                    "Browse memory, wikis, skills and code graphs across projects.",
                },
                ui.button({
                  text: "Open Memory Hub",
                  onPress: () => {
                    dialog.Open("hub");
                    return globalHub.refresh();
                  },
                }),
              ),
            ]),
            runtime.render(),
          ]),
      );
    },
  });
  ctx.AddCommand({
    id: "settings",
    title: "Open Tencent Memory",
    run: () => layout.OpenSettings(id),
  });
  ctx.AddMenuItem({
    menu: "session.panel",
    id,
    title,
    icon,
    when: isLocal,
    opened: (sessionId) => layout.PanelState(id, sessionId) !== "closed",
    run: (sessionId = sessions.Routed()?.id) => {
      if (sessionId && isLocal(sessionId)) layout.OpenPanel(id, { sessionId });
    },
  });
  ctx.AddPanel({
    id,
    title,
    icon,
    width: 700,
    launcher: false,
    enabled: isLocal,
    onFocus: focus,
    onClose: (props) => {
      projects.get(key(props))?.close();
      projects.delete(key(props));
      task.defer(release);
    },
    render: (view, props) =>
      view.Memo("project", `${key(props)}:${changed.Version()}`, () =>
        projects.get(key(props))?.render(),
      ),
  });
  sessions.RoutedChanged.Connect(restore);
  ctx.GetService("Tabs").Changed.Connect(release);
  task.spawn(restore);
});
