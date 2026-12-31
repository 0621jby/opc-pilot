import { randomUUID } from "node:crypto";
import { z } from "zod";
import { AppError } from "./errors";

export function json(value: unknown, status = 200) {
  return Response.json(value, { status, headers: { "Cache-Control": "private, no-store" } });
}

export async function handleApi(action: () => Promise<Response>) {
  try { return await action(); }
  catch (error) {
    if (error instanceof AppError) return json({ error: { code: error.code, message: error.message } }, error.status);
    if (error instanceof z.ZodError) return json({ error: { code: "INVALID_INPUT", message: "请检查输入内容。", fields: [...new Set(error.issues.map((issue) => issue.path.join(".")))] } }, 400);
    const requestId = randomUUID();
    console.error(JSON.stringify({ event: "api.failed", requestId }));
    return json({ error: { code: "INTERNAL_ERROR", message: "服务暂时不可用，请稍后重试。", requestId } }, 500);
  }
}

export async function readJson(request: Request, maxBytes = 16384): Promise<unknown> {
  if (request.headers.get("content-type")?.split(";")[0].trim() !== "application/json") {
    throw new AppError(415, "JSON_REQUIRED", "请使用 JSON 请求。");
  }
  const bytes = await readBytes(request, maxBytes);
  try { return JSON.parse(bytes.toString("utf8")); }
  catch { throw new AppError(400, "INVALID_JSON", "请求格式不正确。"); }
}

export async function readBytes(request: Request, maxBytes: number) {
  const reader = request.body?.getReader();
  if (!reader) throw new AppError(400, "EMPTY_BODY", "请求内容为空。");
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > maxBytes) { await reader.cancel(); throw new AppError(413, "BODY_TOO_LARGE", "请求内容过长。"); }
      chunks.push(value);
    }
    return Buffer.concat(chunks);
  } finally { reader.releaseLock(); }
}

export function allowedOrigins(appUrl: string) {
  const url = new URL(appUrl);
  const origins = [url.origin];
  if (["localhost", "127.0.0.1"].includes(url.hostname)) {
    url.hostname = url.hostname === "localhost" ? "127.0.0.1" : "localhost";
    origins.push(url.origin);
  }
  return origins;
}

export function requireOrigin(request: Request, appUrl: string) {
  const origin = request.headers.get("origin");
  if (!origin || !allowedOrigins(appUrl).includes(origin) || request.headers.get("sec-fetch-site") === "cross-site") {
    throw new AppError(403, "INVALID_ORIGIN", "请求来源无效，请从本站页面操作。");
  }
}
