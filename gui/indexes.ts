import ui from "@opencode/ui";
import { localRpc } from "./rpc";

interface Catalog {
  workspace: string;
  repositories: {
    name: string;
    path: string;
    status: string;
    indexed_at?: string;
    stats?: { files: number };
    error?: string;
  }[];
  errors: { path: string; error: string }[];
}

export function indexes(
  ctx: WindowContext,
  directory: string,
  changed: ScriptSignal,
) {
  const rpc = localRpc(ctx, directory);
  let catalog: Catalog | undefined;
  let isBusy = false;
  let notice = "",
    error = "";
  async function run(shouldIndex: boolean, repository?: string) {
    if (isBusy) return;
    isBusy = true;
    error = notice = "";
    changed.Fire();
    try {
      if (shouldIndex) {
        const { results } = await rpc<{ results: { accepted: boolean }[] }>(
          "index",
          repository ? { repository } : {},
        );
        const count = results.filter((item) => item.accepted).length;
        const failed = results.length - count;
        notice = `${count} index job${count === 1 ? "" : "s"} started${failed ? `, ${failed} failed` : ""}. Refresh to check completion.`;
      }
      catalog = await rpc<Catalog>("repositories");
    } catch (cause) {
      error = String(cause);
    } finally {
      isBusy = false;
      changed.Fire();
    }
  }
  function render() {
    const repos = catalog?.repositories;
    return ui.col(
      { w: "full", grow: 1, minH: 0, pad: 14, gap: 12, scrollY: true },
      [
        ui.text(
          "Git repositories are discovered automatically under this project. Index each repository separately.",
          { wrap: true },
        ),
        ui.row({ gap: 8 }, [
          ui.button({
            text: "Refresh",
            disabled: isBusy,
            onPress: () => run(false),
          }),
          ui.button({
            text: "Index all",
            variant: "contrast",
            disabled: isBusy || !repos?.length,
            onPress: () => run(true),
          }),
        ]),
        notice && ui.text(notice, { role: "status", wrap: true }),
        error &&
          ui.text(error, { role: "alert", color: "status-danger", wrap: true }),
        catalog &&
          ui.text(catalog.workspace, { wrap: true, color: "text-weak" }),
        repos &&
          !repos.length &&
          ui.text(
            "No Git repositories found within three folder levels of this project.",
            { wrap: true },
          ),
        repos &&
          !!repos.length &&
          ui.settingsList(
            {
              title: `${repos.length} discovered ${repos.length === 1 ? "repository" : "repositories"}`,
            },
            repos.map((repo) =>
              ui.settingsRow(
                {
                  id: repo.path,
                  title: `${repo.name} · ${repo.status}`,
                  description: [
                    repo.path,
                    repo.indexed_at && `indexed ${repo.indexed_at}`,
                    repo.stats && `${repo.stats.files} files`,
                    repo.error,
                  ]
                    .filter(Boolean)
                    .join(" · "),
                },
                ui.button({
                  text: repo.status === "ready" ? "Refresh index" : "Index",
                  disabled:
                    isBusy ||
                    ["pending", "processing", "unavailable"].includes(
                      repo.status,
                    ),
                  onPress: () => run(true, repo.path),
                }),
              ),
            ),
          ),
        ...(catalog?.errors ?? []).map((item) =>
          ui.text(`${item.path}: ${item.error}`, {
            role: "alert",
            color: "status-danger",
            wrap: true,
          }),
        ),
      ],
    );
  }
  return { render, refresh: () => run(false) };
}
