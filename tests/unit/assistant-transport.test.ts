import { once } from "node:events";
import { createServer, type ServerResponse } from "node:http";
import { describe, expect, it } from "vitest";
import { infer, ready, unload, type Engine } from "../../src/modules/assistant/ollama";

const model = "qwen3.5:4b";
const digest = "b".repeat(64);
const local = { name: model, digest, size: 3300000000 };
const prompt = { system: "只读", input: "用来判断是否发送的测试文本", schema: { type: "object" } };
type Reply = (response: ServerResponse, path: string, body: string) => void;
const json = (res: ServerResponse, body: unknown) => res.end(JSON.stringify(body));
async function localServer(reply: Reply, test: (engine: Engine, paths: string[]) => Promise<void>) {
  const paths: string[] = [];
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    paths.push(req.url!);
    reply(res, req.url!, Buffer.concat(chunks).toString());
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Missing loopback port");
    await test({ port: address.port, model, digest }, paths);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((done) => server.close(() => done()));
  }
}

describe("private local model transport", () => {
  it("uses the fixed model, no tools and a short keep-alive, then unloads that model explicitly", async () => {
    const writes: unknown[] = [];
    await localServer((res, path, body) => {
      if (path === "/api/tags") return json(res, { models: [local] });
      writes.push(JSON.parse(body));
      json(res, { model, done: true, done_reason: "stop", message: { role: "assistant", content: '{"answer":"已核对"}' } });
    }, async (engine, paths) => {
      expect(await infer(engine, prompt, new AbortController().signal)).toEqual({ answer: "已核对" });
      await unload(engine);
      expect(paths).toEqual(["/api/tags", "/api/chat", "/api/tags", "/api/generate"]);
    });
    expect(writes[0]).toMatchObject({ model, stream: false, think: false, keep_alive: "3m", format: prompt.schema });
    expect(writes[0]).not.toHaveProperty("tools");
    expect(writes[1]).toEqual({ model, stream: false, keep_alive: 0 });
  });

  it("does not send a prompt to a remote alias, a small stub or a changed model", async () => {
    for (const change of [{ remote_host: "elsewhere.invalid" }, { remote_model: "remote" },
      { size: 25 }, { name: "other:4b" }, { digest: "c".repeat(64) }]) {
      await localServer((res) => json(res, { models: [{ ...local, ...change }] }), async (engine, paths) => {
        await expect(infer(engine, prompt, new AbortController().signal)).rejects.toMatchObject({ code: "AI_UNAVAILABLE" });
        expect(paths).toEqual(["/api/tags"]);
      });
    }
  });

  it("rejects redirects and oversized metadata before any generation", async () => {
    for (const reply of [
      (res: ServerResponse) => res.writeHead(302, { Location: "/moved" }).end(),
      (res: ServerResponse) => res.end("x".repeat(256 * 1024 + 1)),
    ]) {
      await localServer(reply, async (engine, paths) => {
        expect(await ready(engine)).toBe(false);
        expect(paths).toEqual(["/api/tags"]);
      });
    }
  });

  it("rejects incomplete, malformed, switched-model and tool responses", async () => {
    const message = { role: "assistant", content: "{}" };
    for (const change of [{ done: false }, { done_reason: "length" }, { model: "switched" },
      { message: { ...message, tool_calls: [{ name: "write" }] } }, { message: { ...message, content: "broken" } }]) {
      await localServer((res, path) => json(res, path === "/api/tags" ? { models: [local] } :
        { model, done: true, message, ...change }), async (engine) => {
        await expect(infer(engine, prompt, new AbortController().signal)).rejects.toMatchObject({ code: "AI_INVALID" });
      });
    }
  });

  it("aborts pending local work without sending another request", async () => {
    const controller = new AbortController();
    await localServer((res, path) => {
      if (path === "/api/tags") return json(res, { models: [local] });
      controller.abort();
    }, async (engine, paths) => {
      await expect(infer(engine, prompt, controller.signal)).rejects.toMatchObject({ code: "AI_TIMEOUT" });
      expect(paths).toEqual(["/api/tags", "/api/chat"]);
    });
  });
});
