import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { acceptanceSchema, specificationHash } from "../../src/modules/app-delivery/contracts";
import { starterFiles } from "../../src/modules/app-delivery/template";
import { staticBundle, startStaticPreview, sourceZip } from "../../src/modules/app-delivery/static-site";
import { hasBusinessAcceptance } from "../../src/modules/software-factory/service";
import { appPreviewSandbox } from "../../src/modules/app-delivery/preview-policy";
import { createServer } from "node:http";
import { chromium, expect } from "@playwright/test";
import { existsSync } from "node:fs";
import { cleanEnvironment } from "../../src/modules/software-factory/process";

test("independent acceptance rejects executable steps, selector injection and duplicate ids", () => {
  assert.equal(acceptanceSchema.safeParse([{ id: "a", title: "valid", steps: [{ action: "eval", code: "process.exit()" }] }]).success, false);
  const valid = { id: "a", title: "criterion", steps: [{ action: "text", target: "title", value: "Hello" }] };
  assert.equal(acceptanceSchema.safeParse([valid, valid]).success, false);
  assert.equal(acceptanceSchema.safeParse([valid, { ...valid, id: "b", steps: [{ action: "click", target: "a[href]" }] }]).success, false);
  assert.notEqual(specificationHash({ name: "old" }, [valid]), specificationHash({ name: "new" }, [valid]));
});
test("static build protects the trusted runtime and test entry", async () => {
  const base = resolve(".local/app-contract-tests"); await mkdir(base, { recursive: true });
  const dir = await mkdtemp(join(base, "app-"));
  for (const [name, text] of Object.entries(starterFiles)) { const file = join(dir, name); await mkdir(join(file, ".."), { recursive: true }); await writeFile(file, text); }
  const bundle = await staticBundle(dir); assert.equal(bundle.size, 7);
  await writeFile(join(dir, "test/smoke.test.mjs"), "// removed assertions");
  await assert.rejects(staticBundle(dir), { code: "PROTECTED_FILE_CHANGED" });
});
test("preview only serves frozen files on a separate loopback origin and blocks credentials/network", async () => {
  const server = await startStaticPreview(new Map([["index.html", Buffer.from("<h1>real page</h1>")], ["app.js", Buffer.from("document.title='app'")]]));
  try {
    assert.equal(new URL(server.url).hostname, "127.0.0.2");
    const response = await fetch(server.url);
    assert.equal(response.status, 200); assert.match(await response.text(), /real page/);
    assert.match(response.headers.get("Content-Security-Policy")!, /connect-src 'none'/);
    assert.equal((await fetch(new URL("/.env", server.url))).status, 404);
    assert.equal((await fetch(new URL("/", server.url))).status, 404);
    assert.equal((await fetch(server.url, { method: "POST" })).status, 404);
  } finally { await server.close(); }
});
test("source ZIP contains actual files and a complete central directory", () => {
  const zip = sourceZip(new Map([["app.js", Buffer.from("real source")], ["说明.md", Buffer.from("运行说明")]]));
  assert.equal(zip.readUInt32LE(0), 0x04034b50); assert.equal(zip.readUInt32LE(zip.length - 22), 0x06054b50);
  assert.equal(zip.readUInt16LE(zip.length - 12), 2); assert.ok(zip.includes(Buffer.from("real source")));
  assert.throws(() => sourceZip(new Map([["../escape", Buffer.from("no")]])));
});
test("app approval requires every frozen criterion exactly once and the same specification fingerprint", () => {
  const valid = { specificationHash: "confirmed", businessAcceptance: [
    { title: "build", status: "passed" }, { id: "add", status: "passed" }, { id: "persist", status: "passed" },
  ] };
  assert.equal(hasBusinessAcceptance(valid, "confirmed", ["add", "persist"]), true);
  assert.equal(hasBusinessAcceptance(valid, "changed", ["add", "persist"]), false);
  assert.equal(hasBusinessAcceptance(valid, "confirmed", ["add", "persist", "delete"]), false);
  assert.equal(hasBusinessAcceptance({ ...valid, businessAcceptance: [...valid.businessAcceptance, { id: "add", status: "passed" }] }, "confirmed", ["add", "persist"]), false);
  assert.equal(hasBusinessAcceptance({ ...valid, businessAcceptance: [...valid.businessAcceptance, { id: "layout", status: "failed" }] }, "confirmed", ["add", "persist"]), false);
});
test("embedded preview permits real form interactions while blocking outbound form submissions", { timeout: 20000 }, async () => {
  const base = resolve(".local/app-contract-tests"); await mkdir(base, { recursive: true });
  const profile = await mkdtemp(join(base, "browser-"));
  let outbound = 0;
  let appUrl = "";
  const parent = createServer((req, res) => {
    if (req.url === "/escape") outbound++;
    res.setHeader("Content-Type", "text/html"); res.end(`<iframe title="preview" sandbox="${appPreviewSandbox}" src="${appUrl}"></iframe>`);
  });
  await new Promise<void>(done => parent.listen(0, "127.0.0.1", done));
  const parentUrl = "http://127.0.0.1:" + (parent.address() as { port: number }).port;
  const app = await startStaticPreview(new Map([
    ["index.html", Buffer.from(`<form id="tasks"><label>任务<input name="task"></label><button>添加</button></form><p id="result"></p><form action="${parentUrl}/escape" method="post"><button>外部提交</button></form><script src="./app.js"></script>`)],
    ["app.js", Buffer.from("document.querySelector('#tasks').addEventListener('submit',e=>{e.preventDefault();document.querySelector('#result').textContent=new FormData(e.currentTarget).get('task');});")],
  ]));
  appUrl = app.url;
  const chrome = "C:/Program Files/Google/Chrome/Application/chrome.exe";
  const browser = await chromium.launch({ headless: true, env: cleanEnvironment(profile), executablePath: process.env.PLAYWRIGHT_CHROME_PATH || (existsSync(chrome) ? chrome : undefined), args: ["--no-proxy-server"] });
  try {
    const page = await browser.newPage(); const messages: string[] = [];
    page.on("console", msg => messages.push(msg.text()));
    await page.goto(parentUrl);
    const frame = page.frameLocator("iframe");
    await frame.getByLabel("任务").fill("真实预览表单"); await frame.getByRole("button", { name: "添加", exact: true }).click();
    await expect(frame.locator("#result")).toHaveText("真实预览表单");
    await frame.getByRole("button", { name: "外部提交" }).click();
    await expect.poll(() => messages.some(m => /form-action/.test(m)), { timeout: 3000 }).toBe(true);
    assert.equal(outbound, 0, "allowing submit events must not allow a request to the OPC origin");
  } finally { await browser.close(); await app.close(); await new Promise<void>(done => parent.close(() => done())); }
});
