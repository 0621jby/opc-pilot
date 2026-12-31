import { mkdir, open, realpath, rename, unlink, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { dirname, relative } from "node:path";
import { localBindingSchema, readLocalBindings, type LocalBinding } from "../../src/modules/software-factory/config";
import { AppError } from "../../src/lib/errors";

export async function saveLocalBinding(file: string, raw: LocalBinding) {
  const binding = localBindingSchema.parse(raw);
  const directory = dirname(file);
  await mkdir(directory, { recursive: true });
  if (relative(directory, await realpath(directory))) {
    throw new AppError(422, "BINDING_DIRECTORY", "本机授权目录不能是链接。请使用工作区内的实际目录。");
  }
  const lockFile = file + ".lock";
  const lock = await open(lockFile, "wx").catch(() => {
    throw new AppError(409, "BINDING_BUSY", "此授权文件正在更新。请等待其他绑定命令完成后重试。");
  });
  const temporary = file + "." + randomUUID() + ".tmp";
  try {
    const current = readLocalBindings(file);
    const existing = current.find(({ repository }) =>
      repository.id === binding.repository.id && repository.projectId === binding.repository.projectId);
    if (existing) {
      if (JSON.stringify(existing) === JSON.stringify(binding)) return;
      throw new AppError(409, "BINDING_CONFLICT", "此项目已有同名的仓库授权。请使用新的仓库目录或测试入口。");
    }
    if (current.length >= 32) throw new AppError(409, "BINDING_LIMIT", "本机仓库授权数量达到上限。");
    await writeFile(temporary, JSON.stringify([...current, binding], null, 2) + "\n", { mode: 0o600, flag: "wx" });
    await rename(temporary, file);
  } finally {
    await lock.close();
    await unlink(temporary).catch(() => {});
    await unlink(lockFile);
  }
}
