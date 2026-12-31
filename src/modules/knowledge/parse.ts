import { Worker } from "node:worker_threads";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { AppError } from "../../lib/errors";

export const maxUploadBytes = 2 * 1024 * 1024;
const maxCharacters = 150000;
type Chunk = { content: string; source: { page?: number; offset: number } };
const pdfWorker = `
const { workerData, parentPort } = require("node:worker_threads");
(async () => {
  const { getDocumentProxy } = await import(workerData.moduleUrl);
  const pdf = await getDocumentProxy(workerData.bytes, {
    isEvalSupported: false, disableFontFace: true, disableAutoFetch: true, useSystemFonts: false,
  });
  try {
    if (pdf.numPages > 60) throw new Error("PAGE_LIMIT");
    const pages = [];
    let chars = 0;
    for (let page = 1; page <= pdf.numPages; page++) {
      const proxy = await pdf.getPage(page);
      const { items } = await proxy.getTextContent();
      const text = items.map(item => (item.str ?? "") + (item.hasEOL ? "\\n" : " ")).join("");
      chars += text.length;
      if (chars > workerData.maxCharacters) throw new Error("TEXT_LIMIT");
      pages.push(text);
      proxy.cleanup();
    }
    parentPort.postMessage({ pages });
  } finally { await pdf.destroy(); }
})().catch(error => parentPort.postMessage({ code: ["PAGE_LIMIT", "TEXT_LIMIT"].includes(error.message) ? error.message : "PDF_INVALID" }));
`;

async function extractPdf(bytes: Uint8Array) {
  // Loading the package in the application also registers it with Next's
  // standalone file tracer. Parsing happens in a disposable, bounded thread.
  const parser = await import("unpdf");
  if (typeof parser.getDocumentProxy !== "function") throw new AppError(503, "PARSER_UNAVAILABLE", "PDF 解析器暂不可用。");
  const requireFromApp = createRequire(resolve("package.json"));
  const moduleUrl = pathToFileURL(requireFromApp.resolve("unpdf")).href;
  const worker = new Worker(pdfWorker, {
    eval: true, workerData: { bytes, moduleUrl, maxCharacters }, env: {},
    resourceLimits: { maxOldGenerationSizeMb: 96 }, stdout: true, stderr: true,
  });
  worker.stdout.resume(); worker.stderr.resume();
  let timer: NodeJS.Timeout | undefined;
  try {
    return await new Promise<string[]>((done, fail) => {
      const invalid = () => new AppError(422, "PDF_INVALID", "无法读取 PDF。请使用包含可选中文本且未加密的 PDF。");
      timer = setTimeout(() => fail(new AppError(422, "PDF_TIMEOUT", "PDF 解析超时，请拆分文件后再试。")), 12000);
      worker.once("error", () => fail(invalid()));
      worker.once("exit", (code) => { if (code !== 0) fail(invalid()); });
      worker.once("message", (data: { code?: string; pages?: string[] }) => {
        if (data.pages) done(data.pages);
        else if (data.code === "PAGE_LIMIT") fail(new AppError(422, data.code, "PDF 最多支持 60 页。"));
        else if (data.code === "TEXT_LIMIT") fail(new AppError(422, data.code, "文档提取文本过长，请拆分后上传。"));
        else fail(invalid());
      });
    });
  } finally {
    if (timer) clearTimeout(timer);
    await worker.terminate();
  }
}

export function documentName(raw: string | null) {
  let filename = "";
  try { filename = decodeURIComponent(raw ?? "").trim(); } catch { /* invalid encoding */ }
  if (!filename || filename.length > 140 || /[\\/\x00-\x1f\x7f]/.test(filename) || !/\.(txt|md|pdf)$/i.test(filename)) {
    throw new AppError(400, "UNSUPPORTED_FILE", "请选择扩展名为 .txt、.md 或 .pdf 的文件。");
  }
  return filename;
}

export async function parseKnowledge(filename: string, bytes: Uint8Array) {
  if (!bytes.length) throw new AppError(400, "EMPTY_FILE", "文件没有内容。");
  if (bytes.length > maxUploadBytes) throw new AppError(413, "BODY_TOO_LARGE", "文件不能超过 2 MB。");
  const pdf = filename.toLowerCase().endsWith(".pdf");
  const pdfHeader = Buffer.from(bytes.subarray(0, 5)).toString("ascii") === "%PDF-";
  if (pdf !== pdfHeader) throw new AppError(422, "TYPE_MISMATCH", "文件内容与扩展名不符。");
  let pages: string[];
  if (pdf) {
    pages = await extractPdf(bytes);
  } else {
    try { pages = [new TextDecoder("utf-8", { fatal: true }).decode(bytes)]; }
    catch { throw new AppError(422, "INVALID_TEXT", "TXT 和 Markdown 文件需要使用 UTF-8 编码。"); }
    if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(pages[0])) throw new AppError(422, "INVALID_TEXT", "文件包含非文本数据。");
  }
  if (pages.join("").length > maxCharacters) throw new AppError(422, "TEXT_LIMIT", "文档文本过长，请拆分后上传。");
  const chunks: Chunk[] = [];
  pages.forEach((raw, index) => {
    const text = raw.replaceAll("\r\n", "\n").trim();
    for (let offset = 0; offset < text.length;) {
      const candidate = text.slice(offset, offset + 1150);
      const split = candidate.lastIndexOf("\n");
      const length = split >= 750 ? split + 1 : candidate.length;
      const content = candidate.slice(0, length).trim();
      if (content) chunks.push({ content, source: pdf ? { page: index + 1, offset } : { offset } });
      offset += length;
    }
  });
  if (!chunks.length) throw new AppError(422, "NO_TEXT", "未提取到文本。扫描件需要先在本地完成 OCR。");
  return { contentType: pdf ? "application/pdf" : filename.toLowerCase().endsWith(".md") ? "text/markdown" : "text/plain", chunks };
}
