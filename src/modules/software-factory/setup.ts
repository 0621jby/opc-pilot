import { lstat } from "node:fs/promises";
import { join } from "node:path";
import { factoryConfig, type FactoryConfig } from "./config";

export type CodexSetup = "off" | "demo" | "windows_required" | "cli_missing" | "version_mismatch" | "login_required" | "saved" | "config_error";

export const codexSetupLabel: Record<CodexSetup, string> = {
  off: "尚未启用", demo: "演示模式", windows_required: "需要 Windows 运行环境", cli_missing: "找不到本机 Codex",
  version_mismatch: "Codex 版本需要核对", login_required: "需要专用登录", saved: "专用登录已保存", config_error: "配置需要修正",
};

export async function getCodexSetup(config: FactoryConfig): Promise<CodexSetup> {
  if (config.mode === "off" || config.mode === "demo") return config.mode;
  if (process.platform !== "win32") return "windows_required";
  if (!config.cli || !(await lstat(/* turbopackIgnore: true */ config.cli.executable).catch(() => null))?.isFile()) return "cli_missing";
  if (process.env.OPC_WORKBENCH_CLI_VERSION === "mismatch") return "version_mismatch";
  const auth = await lstat(/* turbopackIgnore: true */ join(config.cli.home, "auth.json")).catch(() => null);
  return auth?.isFile() && !auth.isSymbolicLink() && auth.nlink === 1 ? "saved" : "login_required";
}

export function workbenchConfig() {
  try { return { config: factoryConfig(), unavailable: false }; }
  catch { return { config: factoryConfig({ ...process.env, OPC_FACTORY_MODE: "off", OPC_FACTORY_DATA_ROOT: undefined }), unavailable: true }; }
}
