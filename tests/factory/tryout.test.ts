import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { chromium, expect } from "@playwright/test";
import { readLocalBindings } from "../../src/modules/software-factory/config";
import { sampleTask } from "../../src/modules/software-factory/sample";
import { git } from "../../src/modules/software-factory/workspace";

test("local browser to Worker to Codex to tested and approved patch", { timeout: 14 * 60_000 }, async (context) => {
  const { APP_URL, FACTORY_TEST_USER, FACTORY_TEST_EMAIL, FACTORY_TEST_PASSWORD, FACTORY_TEST_RESULTS,
    OPC_WORKBENCH_BINDINGS_FILE, TEST_DATABASE_URL } = process.env;
  assert.ok(APP_URL && FACTORY_TEST_USER && FACTORY_TEST_EMAIL && FACTORY_TEST_PASSWORD && FACTORY_TEST_RESULTS && OPC_WORKBENCH_BINDINGS_FILE);
  assert.ok(TEST_DATABASE_URL && /^\/opc_factory_test_[a-f0-9]{32}$/.test(new URL(TEST_DATABASE_URL).pathname));
  const chrome = "C:/Program Files/Google/Chrome/Application/chrome.exe";
  const browser = await chromium.launch({ headless: true, executablePath: process.env.PLAYWRIGHT_CHROME_PATH ?? (existsSync(chrome) ? chrome : undefined) });

  try {
    const page = await browser.newPage({ baseURL: APP_URL, viewport: { width: 1440, height: 1000 } });
    await page.goto("/login");
    await page.getByLabel("邮箱").fill(FACTORY_TEST_EMAIL);
    await page.getByLabel("密码", { exact: true }).fill(FACTORY_TEST_PASSWORD);
    await page.getByRole("button", { name: "登录" }).click();
    await expect(page).toHaveURL(/\/dashboard$/);
    await page.getByRole("link", { name: "AI 软件工厂" }).click();
    await expect(page.getByRole("heading", { name: "AI 软件工厂" })).toBeVisible();
    await expect(page.getByRole("button", { name: "复制样例命令" })).toBeVisible();
    await expect(page.getByText("专用登录已保存", { exact: true })).toBeVisible();
    await page.getByRole("link", { name: "检查环境" }).click();
    await expect(page.getByText("连接正常", { exact: true })).toHaveCount(4);

    const seeded = spawnSync(process.execPath, ["--import", "tsx", "scripts/workbench.ts", "sample", FACTORY_TEST_USER], { encoding: "utf8", windowsHide: true });
    assert.equal(seeded.status, 0, seeded.stderr || seeded.stdout);
    const bound = readLocalBindings(OPC_WORKBENCH_BINDINGS_FILE);
    assert.equal(bound.length, 1);
    assert.equal(bound[0]?.ownerId, FACTORY_TEST_USER);
    const { repository } = bound[0]!;
    const sourceFile = join(repository.path, "src/order-total.mjs");
    const original = await readFile(sourceFile, "utf8");
    const dirty = original + "\n// 本地未提交的试用标记\n";
    await writeFile(sourceFile, dirty);
    const head = (await git(["-C", repository.path, "rev-parse", "HEAD"])).toString("utf8").trim();
    const status = (await git(["-C", repository.path, "status", "--porcelain=v1", "--untracked-files=all"])).toString("utf8");

    await page.getByRole("link", { name: "AI 软件工厂" }).click();
    await page.getByRole("link", { name: /订单优惠助手.*打开工作台/ }).click();
    await expect(page.getByRole("heading", { name: "代码工作台" })).toBeVisible();
    await expect(page.getByRole("link", { name: "架构 v1 已批准" })).toBeVisible();
    await expect(page.getByText(/基础提交 [0-9a-f]{12}/)).toContainText(head.slice(0, 12));
    await expect(page.getByText(/未提交内容会原样保留/)).toBeVisible();
    await page.getByRole("button", { name: "填入示范任务" }).click();
    await expect(page.getByLabel("任务名称")).toHaveValue(sampleTask.title);
    await expect(page.getByLabel("授权仓库")).toHaveValue(repository.id);
    await page.getByRole("checkbox", { name: /授权本机 Codex/ }).check();
    await page.screenshot({ path: join(FACTORY_TEST_RESULTS, "01-create-task.png"), fullPage: true });
    await page.getByRole("button", { name: "开始代码任务" }).click();
    await expect(page.getByRole("heading", { name: sampleTask.title })).toBeVisible();
    context.diagnostic("Browser started the authorized task in the local Worker.");
    await expect.poll(async () => page.getByTestId("code-status").textContent(), {
      timeout: 9 * 60_000, intervals: [1000, 2500, 5000, 10000],
    }).toMatch(/等待审查|执行失败|需要检查执行状态/);
    await expect(page.getByTestId("code-status")).toHaveText("等待审查");
    await expect(page.getByText("测试通过", { exact: true })).toBeVisible();
    const diff = await page.getByTestId("code-diff").textContent();
    assert.ok(diff?.includes("src/order-total.mjs") && diff.includes("test/order-total.test.mjs"));
    assert.doesNotMatch(diff!, /未提交的试用标记/);

    const api = "/api" + new URL(page.url()).pathname.replace("/code/", "/code-tasks/");
    const report = await (await page.request.get(api)).json();
    const candidate = report.candidate;
    assert.equal(report.task.mode, "codex");
    assert.equal(report.task.runs.some((run: { phase: string; engine?: string }) => run.phase === "code" && run.engine === process.env.OPC_FACTORY_CODEX_VERSION), true);
    assert.equal(candidate.testReport.status, "passed");
    assert.ok(candidate.testReport.executed >= 5, "real tests must cover the original and new behavior");
    assert.deepEqual(candidate.files.map(({ path }: { path: string }) => path).sort(), ["src/order-total.mjs", "test/order-total.test.mjs"]);
    const patchEndpoint = `${api}?patch=${candidate.id}`;
    assert.equal((await page.request.get(patchEndpoint)).status(), 409);
    await expect(page.getByRole("link", { name: "下载已批准补丁" })).toHaveCount(0);

    await page.getByRole("button", { name: "批准当前候选" }).click();
    await expect(page.getByTestId("code-status")).toHaveText("已批准");
    const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("link", { name: "下载已批准补丁" }).click()]);
    const patchPath = join(FACTORY_TEST_RESULTS, "order-discounts-approved.patch");
    await download.saveAs(patchPath);
    assert.equal(await readFile(patchPath, "utf8"), diff);
    const exported = await page.request.get(patchEndpoint);
    assert.equal(exported.status(), 200);
    assert.equal(exported.headers()["x-opc-base-commit"], head);
    await expect(page.getByText(/已交给浏览器下载/)).toBeVisible();
    await page.screenshot({ path: join(FACTORY_TEST_RESULTS, "02-approved-patch.png"), fullPage: true });
    assert.equal(await readFile(sourceFile, "utf8"), dirty);
    assert.equal((await git(["-C", repository.path, "rev-parse", "HEAD"])).toString("utf8").trim(), head);
    assert.equal((await git(["-C", repository.path, "status", "--porcelain=v1", "--untracked-files=all"])).toString("utf8"), status);
    context.diagnostic(`${candidate.testReport.passed}/${candidate.testReport.executed} tests passed on candidate ${candidate.tree.slice(0, 12)}. Downloaded ${patchPath}`);
  } finally { await browser.close(); }
});
