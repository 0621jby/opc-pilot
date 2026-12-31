import { createServer, type Server } from "node:http";
import { randomBytes } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { extname, join } from "node:path";
import { validRepoPath } from "../software-factory/workspace";
import { AppError } from "../../lib/errors";
import { starterFiles } from "./template";

export type StaticBundle = Map<string, Buffer>;
export async function staticBundle(snapshot: string): Promise<StaticBundle> {
  const files: StaticBundle = new Map();
  let total = 0;
  for (const entry of await readdir(snapshot, { recursive: true, withFileTypes: true })) {
    if (entry.isSymbolicLink()) throw new AppError(422, "UNSAFE_WEB_FILE", "网页文件不能使用链接。");
    if (!entry.isFile()) continue;
    const path = join(entry.parentPath, entry.name);
    const name = path.slice(snapshot.length + 1).replaceAll("\\", "/");
    if (!validRepoPath(name)) throw new AppError(422, "UNSAFE_WEB_FILE", "网页文件名不受支持。");
    const bytes = await readFile(path);
    total += bytes.length;
    if (total > 4 * 1024 * 1024 || files.size >= 160) throw new AppError(422, "WEB_APP_LIMIT", "首轮网页项目限制为 160 个文件和 4 MB。");
    files.set(name, bytes);
  }
  for (const name of ["index.html", "app.js", "styles.css", "server.mjs", "package.json", "test/smoke.test.mjs"]) {
    if (!files.has(name)) throw new AppError(422, "WEB_ENTRY_MISSING", "应用缺少必要入口文件 " + name);
  }
  for (const name of ["server.mjs", "package.json", "test/smoke.test.mjs"]) {
    if (files.get(name)!.toString("utf8") !== starterFiles[name]) throw new AppError(422, "PROTECTED_FILE_CHANGED", "运行器或基础测试被修改，当前候选不能交付。");
  }
  return files;
}

const types: Record<string, string> = { ".html": "text/html", ".css": "text/css", ".js": "text/javascript", ".svg": "image/svg+xml", ".json": "application/json" };
// A separate loopback IP prevents the app from reading OPC's cookies, even on localhost.
export async function startStaticPreview(files: StaticBundle) {
  const token = randomBytes(24).toString("hex");
  const prefix = "/" + token + "/";
  const server: Server = createServer((req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Content-Security-Policy", "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'none'; frame-src 'none'; worker-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=(), usb=()");
    try {
      if (!/^127\.0\.0\.2:\d+$/.test(req.headers.host || "")) throw Error();
      const path = new URL(req.url || "/", "http://127.0.0.2").pathname;
      if (!["GET", "HEAD"].includes(req.method || "") || !path.startsWith(prefix)) throw Error();
      const name = decodeURIComponent(path.slice(prefix.length)) || "index.html";
      const type = types[extname(name)];
      if (!validRepoPath(name) || name.startsWith("test/") || !type || !files.has(name)) throw Error();
      res.setHeader("Content-Type", type + "; charset=utf-8");
      res.end(req.method === "HEAD" ? undefined : files.get(name));
    } catch { res.writeHead(404); res.end("Not found"); }
  });
  await new Promise<void>((resolve, reject) => { server.once("error", reject); server.listen(0, "127.0.0.2", resolve); });
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Preview address unavailable");
  return { url: `http://127.0.0.2:${address.port}${prefix}`, close: () => new Promise<void>((resolve) => {
    server.close(() => resolve()); server.closeAllConnections();
  }) };
}

// Small, dependency-free ZIP with stored entries. Inputs come only from a verified candidate.
export function sourceZip(files: StaticBundle) {
  const parts: Buffer[] = [], directory: Buffer[] = [];
  let offset = 0;
  for (const [name, data] of files) {
    if (!validRepoPath(name)) throw new Error("Unsafe archive entry");
    const filename = Buffer.from(name);
    let crc = 0xffffffff;
    for (const byte of data) { crc ^= byte; for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0); }
    crc = (crc ^ 0xffffffff) >>> 0;
    const local = Buffer.alloc(30); local.writeUInt32LE(0x04034b50); local.writeUInt16LE(20, 4); local.writeUInt16LE(0x800, 6);
    local.writeUInt16LE(0x21, 12); // ZIP DOS date, 1980-01-01.
    local.writeUInt32LE(crc, 14); local.writeUInt32LE(data.length, 18); local.writeUInt32LE(data.length, 22); local.writeUInt16LE(filename.length, 26);
    const central = Buffer.alloc(46); central.writeUInt32LE(0x02014b50); central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x21, 14);
    central.writeUInt16LE(0x800, 8); central.writeUInt32LE(crc, 16); central.writeUInt32LE(data.length, 20); central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(filename.length, 28); central.writeUInt32LE(offset, 42);
    parts.push(local, filename, data); directory.push(central, filename); offset += local.length + filename.length + data.length;
  }
  const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50); end.writeUInt16LE(files.size, 8); end.writeUInt16LE(files.size, 10);
  end.writeUInt32LE(directory.reduce((sum, b) => sum + b.length, 0), 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, ...directory, end]);
}
