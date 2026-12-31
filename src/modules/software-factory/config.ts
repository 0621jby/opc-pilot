import { createHash } from "node:crypto";
import { lstatSync, readFileSync, realpathSync } from "node:fs";
import { isAbsolute, normalize, relative, resolve } from "node:path";
import { z } from "zod";
import { AppError } from "../../lib/errors";

export const entityId = z.string().regex(/^[a-z0-9][a-z0-9_-]{0,95}$/i);
export const objectId = z.string().regex(/^[a-f0-9]{40}$/);
export const hash = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");

export const repositorySchema = z.object({
  id: entityId,
  projectId: entityId,
  name: z.string().trim().min(1).max(80),
  path: z.string().max(512).refine(isAbsolute),
  testEntry: z.string().min(1).max(240),
}).strict();

export type Repository = z.infer<typeof repositorySchema>;

export const localBindingSchema = z.object({ ownerId: entityId, repository: repositorySchema }).strict();
export type LocalBinding = z.infer<typeof localBindingSchema>;

export function readLocalBindings(file: string) {
  if (!isAbsolute(file)) throw new Error("Local bindings file must be absolute.");
  const entry = lstatSync(/* turbopackIgnore: true */ file, { throwIfNoEntry: false });
  if (!entry) return [];
  if (!entry.isFile() || entry.isSymbolicLink() || entry.nlink !== 1 || entry.size > 64 * 1024 ||
      relative(file, realpathSync(/* turbopackIgnore: true */ file))) {
    throw new Error("Invalid local bindings file.");
  }
  return z.array(localBindingSchema).max(32).parse(JSON.parse(readFileSync(/* turbopackIgnore: true */ file, "utf8")));
}

export type FactoryConfig = {
  mode: "off" | "demo" | "codex";
  repositories: Repository[];
  root: string;
  cli: { executable: string; home: string; version: string } | null;
  allow: Set<string>;
  localBindings?: LocalBinding[];
};

export function factoryConfig(env = process.env): FactoryConfig {
  const mode = z.enum(["off", "demo", "codex"]).safeParse(env.OPC_FACTORY_MODE || "off");
  try {
    if (!mode.success) throw new Error();
    const repositories = mode.data === "off" ? [] : z.array(repositorySchema).max(32).parse(
      JSON.parse(env.OPC_FACTORY_REPOSITORIES || "[]"),
    );
    const localBindings = mode.data !== "off" && env.OPC_WORKBENCH_BINDINGS_FILE ? readLocalBindings(env.OPC_WORKBENCH_BINDINGS_FILE) : [];
    repositories.push(...localBindings.map(({ repository }) => repository));
    if (new Set(repositories.map(({ projectId, id }) => projectId + "/" + id)).size !== repositories.length) throw new Error();
    const executable = env.OPC_FACTORY_CODEX_EXE;
    const home = env.OPC_FACTORY_CODEX_HOME;
    const version = env.OPC_FACTORY_CODEX_VERSION;
    const allow = new Set(env.OPC_FACTORY_CODEX_USER_IDS?.split(",").map((id) => id.trim()).filter(Boolean));
    const cli = executable && isAbsolute(executable) && home && isAbsolute(home) && version && /^[0-9]+\.[0-9]+\.[0-9]+[a-z0-9.-]*$/i.test(version)
      ? { executable, home, version } : null;
    const root = env.OPC_FACTORY_DATA_ROOT || resolve(/* turbopackIgnore: true */ ".local/software-factory");
    if (!isAbsolute(root)) throw new Error();
    return { mode: mode.data, repositories, root: normalize(root), cli, allow, localBindings };
  } catch {
    throw new AppError(503, "FACTORY_CONFIG", "代码工作台配置有误，请检查服务端的仓库授权。");
  }
}

export function bindingHash(repository: Repository) {
  return hash(JSON.stringify([repository.projectId, repository.id, resolve(repository.path), repository.testEntry]));
}

export function allowedRepository(config: FactoryConfig, projectId: string, id: string) {
  const repository = config.repositories.find((entry) => entry.projectId === projectId && entry.id === id);
  if (!repository) throw new AppError(404, "REPOSITORY_UNAVAILABLE", "仓库没有授权给此项目。");
  return repository;
}

export function canRun(config: FactoryConfig, actorId: string, mode: "demo" | "codex", projectId: string, repositoryId?: string) {
  if (config.mode !== mode) return false;
  if (mode === "demo") return true;
  const granted = config.allow.has(actorId) || config.localBindings?.some(({ ownerId, repository }) =>
    ownerId === actorId && repository.projectId === projectId && (repositoryId === undefined || repository.id === repositoryId));
  return process.platform === "win32" && config.cli !== null && Boolean(granted);
}
