import { spawn } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { delimiter, isAbsolute, join, resolve } from "node:path";
import { z } from "zod";

const receipt = z.object({ verified: z.boolean(), started: z.boolean(), reason: z.enum(["exit", "launch", "timeout", "stopped"]), code: z.number().int() });

export function cleanEnvironment(scratch: string) {
  const system = process.env.SystemRoot || "C:\\Windows";
  const systemBin = join(system, "System32");
  return {
    NODE_ENV: "test" as const,
    SystemRoot: system, WINDIR: system, SystemDrive: process.env.SystemDrive,
    ComSpec: join(systemBin, "cmd.exe"),
    PATH: [systemBin, join(systemBin, "WindowsPowerShell", "v1.0")].join(delimiter), TEMP: scratch, TMP: scratch,
  };
}

const supervise = [
  "$ErrorActionPreference = 'Stop'",
  "$launch = ConvertFrom-Json -InputObject $env:OPC_FACTORY_LAUNCH",
  "Remove-Item Env:OPC_FACTORY_LAUNCH",
  "Add-Type -Path $launch.source",
  "exit [OpcFactoryJob]::Run($launch.exe, [string[]]$launch.args, $launch.cwd, $launch.stop, $launch.result, $launch.owner, $launch.timeout)",
].join("; ");

export type ManagedResult = z.infer<typeof receipt> & { limited: boolean };
type ManagedOptions = {
  exe: string;
  args: string[];
  cwd: string;
  control: string;
  env: NodeJS.ProcessEnv;
  timeout: number;
  signal: AbortSignal;
  input?: string;
  output?: (stream: "stdout" | "stderr", data: Buffer) => void;
};

// A positive receipt requires process creation behind the job boundary and
// the whole native process tree to have terminated, even when the leader exits first.
export async function runWindows(options: ManagedOptions): Promise<ManagedResult> {
  if (process.platform !== "win32" || !isAbsolute(options.exe)) return { reason: "launch", verified: true, started: false, code: 125, limited: false };
  if (options.signal.aborted) return { reason: "stopped", verified: true, started: false, code: 125, limited: false };
  const id = randomUUID();
  const stop = join(options.control, id + ".stop");
  const result = join(options.control, id + ".receipt");
  const source = resolve("scripts/factory/JobSupervisor.cs");
  const host = join(process.env.SystemRoot || "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  const launch = JSON.stringify({
    exe: options.exe, args: options.args, cwd: options.cwd, source, stop, result, owner: process.pid, timeout: options.timeout,
  });
  let received = 0;
  let limited = false;
  let shutdownTimer: NodeJS.Timeout | undefined;
  const processHandle = spawn(host, ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", supervise], {
    cwd: options.control, windowsHide: true, env: { ...options.env, OPC_FACTORY_LAUNCH: launch },
    stdio: ["pipe", "pipe", "pipe"],
  });
  function stopChild() {
    void writeFile(stop, "", { flag: "wx" }).catch(() => {});
    shutdownTimer ??= setTimeout(() => processHandle.kill(), 8_000);
  }
  const finished = new Promise<void>((complete) => {
    processHandle.once("error", () => complete());
    processHandle.once("close", () => complete());
  });
  const guard = setTimeout(stopChild, options.timeout + 10_000);
  processHandle.stdin.on("error", () => {});
  processHandle.stdin.end(options.input);
  for (const stream of ["stdout", "stderr"] as const) processHandle[stream].on("data", (data: Buffer) => {
    received += data.length;
    if (received > 8 * 1024 * 1024) {
      limited = true;
      stopChild();
      return;
    }
    options.output?.(stream, data);
  });
  options.signal.addEventListener("abort", stopChild, { once: true });
  if (options.signal.aborted) stopChild();
  try {
    await finished;
    const report = receipt.parse(JSON.parse(await readFile(result, "utf8")));
    return { ...report, limited };
  } catch {
    return { verified: false, started: false, reason: "launch", code: 125, limited };
  } finally {
    options.signal.removeEventListener("abort", stopChild);
    clearTimeout(guard);
    clearTimeout(shutdownTimer);
  }
}

export function safeLog(text: string) {
  return text.replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, "")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "")
    .replace(/\b(?:sk-(?:proj-)?[a-z0-9_-]{12,}|gh[pousr]_[a-z0-9]{15,})\b/gi, "[凭证已隐藏]")
    .replace(/\beyJ[a-z0-9_-]{12,}\.[a-z0-9_-]{12,}\.[a-z0-9_-]{12,}\b/gi, "[凭证已隐藏]")
    .replace(/((?:api[_ -]?key|token|authorization|secret|password)\s*[:=]\s*)(?:Bearer\s+)?[^\s,;]+/gi, "$1[已隐藏]")
    .replace(/postgres(?:ql)?:\/\/[^\s]+/gi, "[数据库连接已隐藏]")
    .trim().slice(0, 1600);
}
