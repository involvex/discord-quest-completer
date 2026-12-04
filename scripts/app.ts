#!/usr/bin/env bun
/**
 * One-shot app orchestrator: sync platform runner into Tauri resources,
 * then optionally run `tauri dev` or `tauri build`.
 *
 * Respects CARGO_TARGET_DIR when set; otherwise uses <crate>/target.
 *
 * Usage:
 *   bun scripts/app.ts --sync-only
 *   bun scripts/app.ts --dev
 *   bun scripts/app.ts --build [-- …tauri args]
 */
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");

type RunnerSpec = {
  crateDir: string;
  binaryName: string;
};

function runnerForPlatform(platform: NodeJS.Platform): RunnerSpec {
  if (platform === "win32") {
    return { crateDir: join(rootDir, "src-win"), binaryName: "src-win.exe" };
  }
  if (platform === "darwin") {
    return { crateDir: join(rootDir, "src-darwin"), binaryName: "src-darwin" };
  }
  console.error(
    `Unsupported platform for runner sync: ${platform}. Supported: win32, darwin.`,
  );
  process.exit(1);
}

function cargoTargetDir(crateDir: string): string {
  const fromEnv = process.env.CARGO_TARGET_DIR?.trim();
  return fromEnv ? resolve(fromEnv) : join(crateDir, "target");
}

function run(
  command: string,
  args: string[],
  options: { cwd?: string } = {},
): void {
  const result = spawnSync(command, args, {
    cwd: options.cwd,
    stdio: "inherit",
    shell: false,
    env: process.env,
  });
  if (result.error) {
    console.error(result.error.message);
    process.exit(1);
  }
  if (result.status !== 0) {
    process.exit(result.status ?? 1);
  }
}

function syncRunner(): void {
  const { crateDir, binaryName } = runnerForPlatform(process.platform);
  const targetDir = cargoTargetDir(crateDir);
  const builtBinary = join(targetDir, "release", binaryName);
  const resourcesDir = join(rootDir, "src-tauri", "resources");
  const destBinary = join(resourcesDir, binaryName);

  console.log(`Building runner in ${crateDir}`);
  if (process.env.CARGO_TARGET_DIR?.trim()) {
    console.log(`CARGO_TARGET_DIR=${targetDir}`);
  }

  run("cargo", ["build", "--release"], { cwd: crateDir });

  if (!existsSync(builtBinary)) {
    console.error(
      `Runner binary not found at ${builtBinary}. ` +
        `If you set CARGO_TARGET_DIR, confirm it matches this path.`,
    );
    process.exit(1);
  }

  mkdirSync(resourcesDir, { recursive: true });
  copyFileSync(builtBinary, destBinary);
  console.log(`Copied ${builtBinary} → ${destBinary}`);
}

function parseArgs(argv: string[]): {
  mode: "sync-only" | "dev" | "build" | null;
  tauriArgs: string[];
} {
  const flags = new Set(["--sync-only", "--dev", "--build"]);
  let mode: "sync-only" | "dev" | "build" | null = null;
  const tauriArgs: string[] = [];
  let passthrough = false;

  for (const arg of argv) {
    if (passthrough) {
      tauriArgs.push(arg);
      continue;
    }
    if (arg === "--") {
      passthrough = true;
      continue;
    }
    if (flags.has(arg)) {
      if (mode !== null) {
        console.error("Pass only one of --sync-only, --dev, or --build.");
        process.exit(1);
      }
      mode = arg.slice(2) as "sync-only" | "dev" | "build";
      continue;
    }
    console.error(`Unknown argument: ${arg}`);
    printUsage();
    process.exit(1);
  }

  return { mode, tauriArgs };
}

function printUsage(): void {
  console.error(`Usage:
  bun scripts/app.ts --sync-only
  bun scripts/app.ts --dev
  bun scripts/app.ts --build [-- tauri-args...]`);
}

function main(): void {
  const { mode, tauriArgs } = parseArgs(process.argv.slice(2));
  if (mode === null) {
    printUsage();
    process.exit(1);
  }

  syncRunner();

  if (mode === "sync-only") {
    return;
  }

  const tauriCmd = mode === "dev" ? "dev" : "build";
  console.log(`Running tauri ${tauriCmd}${tauriArgs.length ? ` ${tauriArgs.join(" ")}` : ""}`);
  run("bunx", ["tauri", tauriCmd, ...tauriArgs], { cwd: rootDir });
}

main();
