#!/usr/bin/env node
import fs from "node:fs/promises";
import { existsSync, rmSync } from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

// Build dependencies are pinned snapshots. No app installation, profile or running service is consulted.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const provenance = JSON.parse(
  await fs.readFile(path.join(root, "vendor/provenance.json"), "utf8"),
);
const arg = (name) => {
  const i = process.argv.indexOf(name);
  return i < 0 ? undefined : process.argv[i + 1];
};
const runtimeRoot = arg("--runtime-root");
if (
  process.argv.includes("--runtime-root") &&
  (!runtimeRoot || runtimeRoot.startsWith("--"))
)
  throw new Error("--runtime-root requires a directory.");
const output = runtimeRoot
  ? path.resolve(runtimeRoot)
  : path.join(root, "runtime");
const platform = `${process.platform}-${process.arch}`;
const destination = path.join(output, platform);
const version = "22.20.0";
const manifest = {
  node: version,
  platform: process.platform,
  arch: process.arch,
  format: 1,
  source: provenance.tencent,
};
if (runtimeRoot && existsSync(destination)) {
  const existing = await fs
    .readFile(path.join(destination, "runtime.json"), "utf8")
    .catch(() => "");
  if (existing !== JSON.stringify(manifest))
    throw new Error(
      "The runtime directory is incomplete or contains a different revision. Choose a new --runtime-root.",
    );
  console.log(
    `TencentDB runtime already prepared. Set runtimeDir to: ${destination}`,
  );
  process.exit(0);
}
await fs.mkdir(output, { recursive: true });
const target = runtimeRoot
  ? await fs.mkdtemp(path.join(output, `.${platform}-`))
  : destination;
const cache = runtimeRoot
  ? path.join(target, ".build-cache")
  : path.join(output, "cache");
const runtimeManifest = path.join(target, "runtime.json");
if (runtimeRoot)
  process.on("exit", () => rmSync(target, { recursive: true, force: true }));
const nodeName = process.platform === "win32" ? "node.exe" : "node";
const node = path.join(target, "bin", nodeName);
const run = (command, args, cwd) =>
  execFileSync(command, args, {
    cwd,
    stdio: "inherit",
    env: {
      ...process.env,
      PATH: `${path.dirname(node)}${path.delimiter}${process.env.PATH}`,
      NODE_OPTIONS: "",
      ELECTRON_RUN_AS_NODE: "",
    },
  });
async function download(url, destination) {
  if (existsSync(destination)) return;
  const response = await fetch(url);
  if (!response.ok)
    throw new Error(`Runtime download failed: HTTP ${response.status}`);
  await fs.writeFile(
    `${destination}.partial`,
    Buffer.from(await response.arrayBuffer()),
  );
  await fs.rename(`${destination}.partial`, destination);
}
await fs.mkdir(path.join(target, "bin"), { recursive: true });
await fs.mkdir(cache, { recursive: true });
const archive =
  process.platform === "win32"
    ? `win-${process.arch}/node.exe`
    : `node-v${version}-${process.platform}-${process.arch}.tar.gz`;
const nodeDownload = path.join(
  cache,
  `${process.platform}-${process.arch}-node`,
);
await download(`https://nodejs.org/dist/v${version}/${archive}`, nodeDownload);
const sums = await (
  await fetch(`https://nodejs.org/dist/v${version}/SHASUMS256.txt`)
).text();
const expected = sums
  .split("\n")
  .find((line) => line.trim().endsWith(` ${archive}`))
  ?.split(/\s+/)[0];
if (
  !expected ||
  createHash("sha256")
    .update(await fs.readFile(nodeDownload))
    .digest("hex") !== expected
)
  throw new Error("Node runtime checksum mismatch.");
if (!existsSync(node)) {
  if (process.platform === "win32") await fs.copyFile(nodeDownload, node);
  else {
    run("tar", [
      "-xzf",
      nodeDownload,
      "-C",
      cache,
      `node-v${version}-${process.platform}-${process.arch}/bin/node`,
    ]);
    await fs.copyFile(
      path.join(
        cache,
        `node-v${version}-${process.platform}-${process.arch}/bin/node`,
      ),
      node,
    );
    await fs.chmod(node, 0o755);
  }
}
let source = arg("--source");
if (source) {
  source = path.resolve(source);
  const actual = execFileSync("git", ["-C", source, "rev-parse", "HEAD"], {
    encoding: "utf8",
  }).trim();
  if (actual !== provenance.tencent.revision)
    throw new Error("Tencent checkout does not match the pinned revision.");
  if (
    execFileSync(
      "git",
      ["-C", source, "status", "--porcelain", "--untracked-files=all"],
      { encoding: "utf8" },
    ).trim()
  )
    throw new Error(
      "Tencent checkout has tracked modifications; use a clean pinned checkout.",
    );
} else {
  source = path.join(cache, "source");
  if (!existsSync(path.join(source, "MemoryCore/package.json"))) {
    const repo = provenance.tencent.repository.replace(
      "https://github.com/",
      "",
    );
    const file = path.join(cache, "source.tar.gz");
    await download(
      `https://codeload.github.com/${repo}/tar.gz/${provenance.tencent.revision}`,
      file,
    );
    const entries = execFileSync("tar", ["-tzf", file], { encoding: "utf8" })
      .trim()
      .split("\n");
    if (
      entries.some(
        (entry) => entry.startsWith("/") || entry.split("/").includes(".."),
      )
    )
      throw new Error("Unsafe source archive.");
    await fs.mkdir(source, { recursive: true });
    run("tar", ["-xzf", file, "--strip-components=1", "-C", source]);
  }
}
const npmCommand = execFileSync(
  process.platform === "win32" ? "where.exe" : "which",
  [process.platform === "win32" ? "npm.cmd" : "npm"],
  { encoding: "utf8" },
)
  .trim()
  .split(/\r?\n/)[0];
const npm =
  process.platform === "win32"
    ? path.join(path.dirname(npmCommand), "node_modules/npm/bin/npm-cli.js")
    : await fs.realpath(npmCommand);
for (const name of ["MemoryCore", "MemoryKnowledge", "MemoryPanel"]) {
  const src = path.join(source, name),
    dest = path.join(target, name);
  await fs.mkdir(dest, { recursive: true });
  const pkg = JSON.parse(
    await fs.readFile(path.join(src, "package.json"), "utf8"),
  );
  delete pkg.devDependencies;
  delete pkg.peerDependencies;
  delete pkg.peerDependenciesMeta;
  delete pkg.scripts;
  pkg.dependencies.tsx = "^4.21.0";
  const serviceManifest = JSON.stringify(pkg, null, 2);
  const lock = await fs.readFile(
    path.join(root, "vendor/locks", `${name}.json`),
    "utf8",
  );
  const fingerprint = createHash("sha256")
    .update(serviceManifest)
    .update(lock)
    .digest("hex");
  const stamp = path.join(dest, ".dependency-manifest");
  const dependencyCache = arg("--dependency-cache");
  const cached = dependencyCache && path.join(dependencyCache, name);
  if (
    !existsSync(path.join(dest, "node_modules")) &&
    cached &&
    (await fs
      .readFile(path.join(cached, ".dependency-manifest"), "utf8")
      .catch(() => "")) === fingerprint
  ) {
    await fs.cp(
      path.join(cached, "node_modules"),
      path.join(dest, "node_modules"),
      { recursive: true, verbatimSymlinks: true },
    );
    await fs.writeFile(stamp, fingerprint);
  }
  await fs.writeFile(path.join(dest, "package.json"), serviceManifest);
  await fs.writeFile(path.join(dest, "package-lock.json"), lock);
  if (
    (await fs.readFile(stamp, "utf8").catch(() => "")) !== fingerprint ||
    !existsSync(path.join(dest, "node_modules"))
  ) {
    run(
      node,
      [
        npm,
        "ci",
        "--omit=dev",
        "--legacy-peer-deps",
        "--no-audit",
        "--no-fund",
      ],
      dest,
    );
    await fs.writeFile(stamp, fingerprint);
  }
  for (const entry of [
    "src",
    "index.ts",
    "openapi.yaml",
    "templates",
    "prompts",
  ]) {
    if (!existsSync(path.join(src, entry))) continue;
    await fs.rm(path.join(dest, entry), { force: true, recursive: true });
    await fs.cp(path.join(src, entry), path.join(dest, entry), {
      recursive: true,
      verbatimSymlinks: true,
      filter: (file) => !/(?:__tests__|\.test\.[cm]?ts$)/.test(file),
    });
  }
}
const web = path.join(target, "MemoryPanel/web");
await fs.mkdir(web, { recursive: true });
await fs.cp(path.join(source, "MemoryPanel/web"), web, {
  recursive: true,
  verbatimSymlinks: true,
  filter: (file) =>
    !file
      .split(path.sep)
      .some((part) => ["node_modules", "dist"].includes(part)),
});
await fs.copyFile(
  path.join(root, "vendor/locks/web.json"),
  path.join(web, "package-lock.json"),
);
run(node, [npm, "ci", "--no-audit", "--no-fund"], web);
run(node, [npm, "run", "build"], web);
await fs.rm(path.join(web, "node_modules"), { recursive: true, force: true });
if (runtimeRoot) await fs.rm(cache, { recursive: true, force: true });
// fs.cp otherwise rewrites relative links to their old absolute source paths.
const realTarget = await fs.realpath(target);
async function checkLinks(directory) {
  for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
    const file = path.join(directory, entry.name);
    if (entry.isSymbolicLink()) {
      const destination = await fs.realpath(file);
      if (
        destination !== realTarget &&
        !destination.startsWith(realTarget + path.sep)
      )
        throw new Error(`Runtime has an outside symlink: ${file}`);
    } else if (entry.isDirectory()) await checkLinks(file);
  }
}
await checkLinks(target);
await fs.copyFile(
  path.join(root, "vendor/runner.mjs"),
  path.join(target, "runner.mjs"),
);
await fs.writeFile(`${runtimeManifest}.partial`, JSON.stringify(manifest));
await fs.rename(`${runtimeManifest}.partial`, runtimeManifest);
if (runtimeRoot) await fs.rename(target, destination);
console.log(`TencentDB runtime prepared. Set runtimeDir to: ${destination}`);
