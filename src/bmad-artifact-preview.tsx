import {
  LinkHandler,
  Panel,
  usePlugin,
  type Context,
  type PanelProps,
  type PanelTab,
  type SessionRef,
} from "@opencode/plugin/gui";
import { createResource, Show } from "solid-js";
import { bmadArtifactPath, TencentMemory } from "./rpc.js";

function readArtifact(session: SessionRef, path: string) {
  return session.server.client
    .rpc(TencentMemory)
    .readBmadArtifact(
      { path },
      { location: { directory: session.location?.directory } },
    );
}

function ArtifactPreview(props: PanelProps) {
  const { ui } = usePlugin();
  const [artifact, { refetch }] = createResource(
    () => ({ session: props.session, path: props.tab.id }),
    ({ session, path }) => readArtifact(session, path).catch(() => null),
  );

  return (
    <div style={{ height: "100%", overflow: "auto", padding: "16px" }}>
      <header
        style={{
          display: "flex",
          "justify-content": "space-between",
          gap: "8px",
        }}
      >
        <p>TencentDB · BMAD artifact</p>
        <ui.Button disabled={artifact.loading} onClick={() => void refetch()}>
          Refresh
        </ui.Button>
      </header>
      <Show when={artifact.loading}>
        <p role="status">Loading artifact…</p>
      </Show>
      <Show when={artifact() === null}>
        <p role="alert">Could not load this BMAD artifact from TencentDB.</p>
      </Show>
      <Show when={artifact()}>
        {(document) => <ui.Markdown text={document().content} />}
      </Show>
    </div>
  );
}

export function registerBmadArtifacts(ctx: Context) {
  const tabs = new Map<string, PanelTab>();

  ctx.add(LinkHandler, {
    priority: 10,
    match: (link) =>
      link.session?.server.local === true &&
      !link.exact &&
      bmadArtifactPath.safeParse(link.href).success,
    exists: async ({ href, session }) => {
      if (!session) return false;
      return readArtifact(session, href).then(
        () => true,
        () => false,
      );
    },
    open: ({ href, session, background }) => {
      if (session)
        ctx.layout.open(`${ctx.id}:${href}`, session, { background });
    },
  });

  ctx.add(Panel, {
    id: "bmad-artifacts",
    region: "side",
    mobile: {
      title: "BMAD Artifact",
      kind: "menu",
      order: 50,
      icon: "file-document",
    },
    list: ({ session, open }) =>
      session.server.local
        ? open
            .filter((id) => bmadArtifactPath.safeParse(id).success)
            .map((id) => {
              const existing = tabs.get(id);
              if (existing) return existing;
              const tab = {
                id,
                title: id.slice(id.lastIndexOf("/") + 1),
                closable: "compact" as const,
              };
              tabs.set(id, tab);
              return tab;
            })
        : [],
    render: (props) => (
      <ArtifactPreview
        session={props.session}
        tab={props.tab}
        screen={props.screen}
      />
    ),
  });
}
