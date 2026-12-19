import ui from "@opencode/ui";
import { localRpc } from "./rpc";

function artifactPath(href: string) {
  let path = href;
  try {
    if (href.includes("%")) path = decodeURIComponent(href);
  } catch {
    return "";
  }
  return validPath(path);
}
function validPath(path: string) {
  return /^bmad\/[a-z0-9]+(?:-[a-z0-9]+)*-[a-f0-9]{10}\/.+\.md$/.test(path) &&
    !/[\\:\u0000-\u001f\u007f-\u009f]/.test(path) &&
    !path.split("/").some((part) => !part || part === "." || part === "..")
    ? path
    : "";
}

export function registerArtifacts(ctx: WindowContext) {
  const id = "bmad-artifacts";
  const sessions = ctx.GetService("Sessions");
  const layout = ctx.GetService("Layout");
  const prefix = `${ctx.id}:`;
  const changed = ctx.CreateSignal();
  const previews = new Map<string, { content?: string; error?: string }>();
  type Tab = Pick<PanelProps, "sessionId" | "directory" | "instance">;
  const selected = new Map<string, string>();
  const key = (props: Tab) =>
    JSON.stringify([props.sessionId, props.directory, props.instance]);
  const isLocal = (sessionId?: string) =>
    ctx.GetService("Servers").Endpoint("local")?.sameMachine === true &&
    (sessionId ? sessions.Get(sessionId) : sessions.Routed())?.serverId ===
      "local";
  function tab(props: Tab): Tab {
    const instance =
      validPath(props.instance ?? "") || selected.get(props.sessionId);
    return { ...props, instance };
  }
  function focus(props: Tab) {
    const current = tab(props);
    if (!current.instance || !current.directory) return;
    selected.set(current.sessionId, current.instance);
    if (!previews.has(key(current))) task.spawn(refresh, current);
    changed.Fire();
  }
  function release() {
    const open = sessions
      .Open()
      .filter((session) => session.serverId === "local");
    const active = sessions.Routed();
    if (active?.serverId === "local") open.push(active);
    for (const key of previews.keys()) {
      const [sessionId, directory, instance] = JSON.parse(key);
      if (
        !open.some((s) => s.id === sessionId && s.directory === directory) ||
        layout.PanelState(prefix + instance, sessionId) === "closed"
      )
        previews.delete(key);
    }
    for (const [sessionId, instance] of selected)
      if (
        !open.some((s) => s.id === sessionId) ||
        layout.PanelState(prefix + instance, sessionId) === "closed"
      )
        selected.delete(sessionId);
  }
  ctx.GetService("Tabs").Changed.Connect(release);
  function restore() {
    release();
    const session = sessions.Routed();
    if (!session || !session.directory || !isLocal(session.id)) return;
    for (const panel of layout.StoredPanels(session.id)) {
      if (!panel.startsWith(prefix)) continue;
      const instance = validPath(panel.slice(prefix.length));
      if (
        instance &&
        ["visible", "selected"].includes(layout.PanelState(panel, session.id))
      )
        focus({
          sessionId: session.id,
          directory: session.directory,
          instance,
        });
    }
  }
  sessions.RoutedChanged.Connect(restore);
  const match = (link: Link) =>
    !link.exact && isLocal(link.sessionId) && !!artifactPath(link.href);
  // Rune's synchronous existence hook can't read contents. Resolve the document on open.
  ctx.AddLinkHandler({
    id,
    priority: 10,
    match,
    exists: match,
    open: (link) => {
      if (match(link)) {
        const sessionId = link.sessionId ?? sessions.Routed()?.id;
        const session = sessionId ? sessions.Get(sessionId) : null;
        if (!session) return;
        const instance = artifactPath(link.href);
        if (!link.background)
          focus({
            sessionId: session.id,
            directory: session.directory,
            instance,
          });
        ctx.GetService("Layout").OpenPanel(id, {
          sessionId,
          instance,
          background: link.background,
        });
      }
    },
  });
  async function refresh(props: Tab) {
    if (!props.instance || !isLocal(props.sessionId)) return;
    const pending = {};
    const tab = key(props);
    previews.set(tab, pending);
    changed.Fire();
    try {
      const data = await localRpc(ctx, props.directory)<{ content: string }>(
        "readBmadArtifact",
        { path: props.instance },
      );
      if (previews.get(tab) === pending) previews.set(tab, data);
    } catch {
      if (previews.get(tab) === pending)
        previews.set(tab, {
          error: "Could not load this BMAD artifact from TencentDB.",
        });
    }
    changed.Fire();
  }
  ctx.AddPanel({
    id,
    title: "BMAD Artifact",
    icon: "file-document",
    launcher: false,
    enabled: isLocal,
    mobile: {
      title: "BMAD Artifact",
      kind: "menu",
      order: 50,
      icon: "file-document",
    },
    list: (_, open) =>
      open
        .filter((value) => !!validPath(value))
        .map((instance) => ({
          instance,
          title: instance.slice(instance.lastIndexOf("/") + 1),
        })),
    onFocus: focus,
    onClose: (props) => {
      const current = tab(props);
      previews.delete(key(current));
      if (selected.get(props.sessionId) === current.instance)
        selected.delete(props.sessionId);
      task.defer(restore);
    },
    render: (view, input) => {
      const props = tab(input);
      const version = changed.Version();
      if (!props.instance)
        return ui.text("Open a BMAD artifact link to preview it here.", {
          pad: 16,
          wrap: true,
        });
      return view.Memo("preview", `${key(props)}:${version}`, () => {
        const result = previews.get(key(props));
        const isLoading =
          !!result && !result.error && result.content === undefined;
        return ui.col(
          { w: "full", h: "full", pad: 16, gap: 12, scrollY: true },
          [
            ui.row({ w: "full", gap: 8, align: "center" }, [
              ui.text("TencentDB · BMAD artifact", { grow: 1 }),
              ui.button({
                text: "Refresh",
                disabled: isLoading,
                onPress: () => refresh(props),
              }),
            ]),
            isLoading && ui.text("Loading artifact…", { role: "status" }),
            result?.error &&
              ui.text(result.error, { role: "alert", wrap: true }),
            result?.content !== undefined &&
              ui.markdown({ source: result.content, w: "full" }),
          ],
        );
      });
    },
  });
  task.defer(restore);
}
