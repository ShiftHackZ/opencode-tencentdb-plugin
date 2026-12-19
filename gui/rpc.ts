export function localRpc(ctx: WindowContext, directory?: string) {
  const server = ctx.GetService("Server");
  return async function rpc<T>(method: string, input: object = {}): Promise<T> {
    if (!ctx.GetService("Servers").Endpoint("local")?.sameMachine)
      throw new Error("Tencent Memory requires the local OpenCode server.");
    const result = await server.RpcAsync<{ output?: T; message?: string }>(
      ctx.id,
      method,
      input,
      { server: "local", directory },
    );
    if (!result.ok || result.json?.output === undefined)
      throw new Error(
        result.json?.message || result.error || `Could not run ${method}.`,
      );
    return result.json.output;
  };
}
