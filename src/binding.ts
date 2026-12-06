import { AsyncLocalStorage } from "node:async_hooks";

export type Project = {
  project_id: string | null;
  name: string;
  workspace: string;
  roots: string[];
};
export type Binding = {
  project: Project;
  generation(): Promise<{
    base_url: string;
    model: string;
    callback_token: string;
  }>;
  host(
    route: string,
    mutation?: unknown,
    questions?: unknown[],
    signal?: AbortSignal,
  ): Promise<unknown>;
};
const bindings = new AsyncLocalStorage<Binding>();
export function binding(): Binding {
  const current = bindings.getStore();
  if (!current)
    throw new Error(
      "Tencent memory requires an OpenCode-bound project/session.",
    );
  return current;
}
export const runWithBinding = <T>(value: Binding, action: () => T): T =>
  bindings.run(value, action);
