import { cp, lstat, unlink, access, realpath } from "node:fs/promises";
import { resolve } from "node:path";

export const standaloneRoot = resolve(".next", "standalone");
export const standaloneServer = resolve(standaloneRoot, "server.js");

// Next's standalone builder copies .env and .env.production automatically.
// A deployable build receives credentials only through runtime configuration.
export async function stripStandaloneEnv() {
  const root = await lstat(standaloneRoot).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
  if (!root) return;
  if (!root.isDirectory() || root.isSymbolicLink()) throw new Error("Unexpected standalone output directory.");
  for (const name of [".env", ".env.production"]) {
    await unlink(resolve(standaloneRoot, name)).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "ENOENT") throw error;
    });
  }
}

export async function prepareStandalone() {
  await access(standaloneServer);
  await stripStandaloneEnv();
  for (const name of [".local", ".git", "uploads", "postgres-data"]) {
    const present = await lstat(resolve(standaloneRoot, name)).then(() => true, (error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return false;
      throw error;
    });
    if (present) throw new Error("Standalone output includes private runtime data. Build a clean artifact before use.");
  }
  await cp(resolve(".next", "static"), resolve(standaloneRoot, ".next", "static"), { recursive: true });
  // The isolated PDF Worker resolves a runtime path. Package this dependency
  // explicitly, since the framework's tracer cannot see inside its source string.
  const unpdf = await realpath(resolve("node_modules", "unpdf"));
  const packagedUnpdf = resolve(standaloneRoot, "node_modules", "unpdf");
  const traced = await lstat(packagedUnpdf).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
  if (traced?.isSymbolicLink()) await unlink(packagedUnpdf);
  await cp(unpdf, packagedUnpdf, { recursive: true });
}
