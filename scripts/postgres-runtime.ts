import { createRequire } from "node:module";
import { dirname, resolve, join } from "node:path";
import { tmpdir } from "node:os";
import { mkdtemp, symlink, writeFile, unlink, rmdir } from "node:fs/promises";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { setTimeout } from "node:timers/promises";
import pg from "pg";

const execute = promisify(execFile);

// Windows PostgreSQL uses the ANSI code page for some installation paths.
// Junctions provide ASCII paths while keeping all database data in the project.
// No service, system user, drive mapping or database data deletion is involved.
export async function createLocalPostgres(localDir: string, password: string, port = 55432) {
  if (process.platform !== "win32") {
    const { default: EmbeddedPostgres } = await import("embedded-postgres");
    const instance = new EmbeddedPostgres({
      databaseDir: resolve(localDir, "postgres"), user: "opc", password, port,
      authMethod: "scram-sha-256", persistent: true, createPostgresUser: false,
      initdbFlags: ["--encoding=UTF8", "--locale=C"],
      // All clients use loopback TCP. Avoid a shared /tmp socket and its host permissions.
      postgresFlags: ["-h", "127.0.0.1", "-c", "unix_socket_directories="],
    });
    return {
      initialise: () => instance.initialise(), start: () => instance.start(), stop: () => instance.stop(),
      getPgClient: () => instance.getPgClient(), dispose: async () => {},
    };
  }
  if (!/^[\x00-\x7F]+$/.test(tmpdir())) {
    throw new Error("Windows PostgreSQL needs an ASCII temporary path. Set TEMP/TMP to an ASCII directory or use Docker.");
  }
  const require = createRequire(import.meta.url);
  const packageRequire = createRequire(require.resolve("embedded-postgres"));
  const packagePath = packageRequire.resolve("@embedded-postgres/windows-x64");
  const nativePath = resolve(dirname(packagePath), "../native");
  const alias = await mkdtemp(join(tmpdir(), "opc-pg-"));
  const nativeAlias = join(alias, "native");
  const dataAlias = join(alias, "data");
  const passwordFile = join(alias, "init-password");
  await symlink(nativePath, nativeAlias, "junction");
  await symlink(localDir, dataAlias, "junction");
  const dataPath = join(dataAlias, "postgres");
  const run = async (binary: string, args: string[]) => {
    try {
      await execute(join(nativeAlias, "bin", binary), args, { windowsHide: true, cwd: alias, timeout: 30000 });
    } catch {
      throw new Error(`PostgreSQL ${binary} failed. Check its local log and port ${port}.`);
    }
  };
  return {
    initialise: async () => {
      await writeFile(passwordFile, `${password}\n`, { flag: "wx", mode: 0o600 });
      try {
        await run("initdb.exe", ["-D", dataPath, "-U", "opc", "--auth=scram-sha-256", `--pwfile=${passwordFile}`, "--encoding=UTF8", "--locale=C"]);
      } finally { await unlink(passwordFile); }
    },
    start: () => run("pg_ctl.exe", ["start", "-D", dataPath, "-l", join(dataAlias, "postgres.log"), "-w", "-t", "15", "-o", "-h 127.0.0.1 -p " + port]),
    stop: () => run("pg_ctl.exe", ["stop", "-D", dataPath, "-m", "fast", "-w", "-t", "15"]),
    getPgClient: () => new pg.Client({ host: "127.0.0.1", port, user: "opc", password, database: "postgres", connectionTimeoutMillis: 5000 }),
    dispose: async () => {
      // unlink removes only the junction itself. Never recursively remove it.
      await unlink(nativeAlias);
      await unlink(dataAlias);
      for (let attempt = 0; ; attempt++) {
        try { await rmdir(alias); break; }
        catch (error) {
          const code = (error as NodeJS.ErrnoException).code;
          if (attempt >= 9 || !["EBUSY", "EPERM"].includes(code ?? "")) throw error;
          await setTimeout(200);
        }
      }
    },
  };
}
