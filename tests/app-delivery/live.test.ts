import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { chromium, expect } from "@playwright/test";
import { readLocalBindings } from "../../src/modules/software-factory/config";
import { git } from "../../src/modules/software-factory/workspace";
import { starterFiles } from "../../src/modules/app-delivery/template";

test("real local Codex creates a new Web app, previews, delivers and preserves behavior on a second change", { timeout: 28 * 60_000 }, async context => {
  const { APP_URL, APP_TEST_EMAIL, APP_TEST_PASSWORD, APP_TEST_RESULTS, TEST_DATABASE_URL, OPC_WORKBENCH_BINDINGS_FILE } = process.env;
  assert.ok(APP_URL && APP_TEST_EMAIL && APP_TEST_PASSWORD && APP_TEST_RESULTS && OPC_WORKBENCH_BINDINGS_FILE);
  assert.ok(TEST_DATABASE_URL && /^\/opc_app_test_[a-f0-9]{32}$/.test(new URL(TEST_DATABASE_URL).pathname));
  const chrome = "C:/Program Files/Google/Chrome/Application/chrome.exe";
  const browser = await chromium.launch({ headless: true, executablePath: existsSync(chrome) ? chrome : undefined, args: ["--no-proxy-server"] });
  try {
    const page = await browser.newPage({ viewport: { width: 1480, height: 1050 } });
    await page.goto(APP_URL + "/login"); await page.getByLabel("邮箱").fill(APP_TEST_EMAIL); await page.getByLabel("密码", { exact: true }).fill(APP_TEST_PASSWORD);
    await page.getByRole("button", { name: "登录工作台", exact: true }).click(); await expect(page).toHaveURL(/\/dashboard$/);
    await page.goto(APP_URL + "/projects/new");
    await page.getByLabel("你想做什么软件？").fill("创建一个给学生使用的专注任务清单 FocusFlow Local。单页简洁现代界面，支持输入任务名称、添加任务、用复选框切换完成状态、删除任务。空内容不允许添加，列表为空显示说明。任务使用浏览器 localStorage 保存，刷新后任务和完成状态仍然保留，手机可用。第一轮只做任务清单，不需要番茄钟、账号、支付、联网或 AI API。使用清晰的中文标签。目标、功能和存储方式已经明确，其他细节采用合理默认值，无需再问问题。请为添加、完成、删除、刷新持久化和空输入分别生成独立验收检查。" );
    await page.getByRole("button", { name: "开始创建应用" }).click();
    await expect(page).toHaveURL(/\/projects\/app-[a-f0-9]+\/app$/, { timeout: 20000 });
    const projectId = page.url().split("/").at(-2)!;
    const endpoint = APP_URL + "/api/projects/" + projectId + "/app";
    const detail = async () => { const response = await page.request.get(endpoint); assert.equal(response.status(), 200); return response.json(); };
    context.diagnostic("Started real read-only planning with the installed local Codex CLI.");
    await expect.poll(async () => (await detail()).app.state, { timeout: 6 * 60_000, intervals: [2000, 5000] }).toMatch(/ready|clarify|failed/);
    let draft = await detail();
    if (draft.app.state === "clarify") {
      await page.getByLabel("补充说明").fill("仅限本地单用户。任务字段 id、名称、完成状态和创建时间。刷新保留。使用简洁蓝白设计，其余采用合理默认值，现在生成规格并等待我确认。");
      await page.getByRole("button", { name: "继续整理需求" }).click();
      await expect.poll(async () => (await detail()).app.state, { timeout: 6 * 60_000, intervals: [2500, 5000] }).toMatch(/ready|failed/);
      draft = await detail();
    }
    assert.equal(draft.app.state, "ready", draft.app.errorCode || draft.app.state);
    assert.equal(draft.app.planner, "codex-cli"); assert.ok(draft.app.acceptance.length >= 4, "business checks must cover the requested flows");
    await expect(page.getByRole("button", { name: "确认规格并开始开发" })).toBeVisible({ timeout: 10000 });
    await page.screenshot({ path: join(APP_TEST_RESULTS, "01-confirm-spec.png"), fullPage: true });
    await page.getByRole("checkbox", { name: /我已确认产品规格/ }).check();
    await page.getByRole("button", { name: "确认规格并开始开发" }).click();
    context.diagnostic("Confirmed the generated specification and frozen independent business checks.");
    async function awaitCandidate(version: number) {
      await expect.poll(async () => {
        const current = await detail();
        if (current.app.state === "failed" || ["failed", "recovery_required"].includes(current.code?.task.status)) return "error " + (current.app.errorCode || current.code?.task.errorCode);
        return current.code?.candidate?.version >= version && current.code.task.status === "review_ready" && current.code.candidate.testReport?.status === "passed" ? "passed" : "waiting";
      }, { timeout: 12 * 60_000, intervals: [2500, 5000] }).toBe("passed");
      return detail();
    }
    const first = await awaitCandidate(1);
    assert.ok(first.code.candidate.testReport.businessAcceptance.length >= 5);
    assert.equal(first.code.candidate.testReport.specificationHash, first.app.specificationHash);
    const binding = readLocalBindings(OPC_WORKBENCH_BINDINGS_FILE).find(x => x.repository.projectId === projectId); assert.ok(binding);
    const repository = binding.repository;
    const base = (await git(["-C", repository.path, "rev-parse", "HEAD"])).toString().trim();
    assert.equal(base, first.code.task.baseCommit);
    await page.getByRole("button", { name: "启动预览", exact: true }).click();
    await expect(page.getByTitle("应用运行预览")).toBeVisible({ timeout: 20000 });
    const initialPreview = (await detail()).app.previewUrl; assert.equal(new URL(initialPreview).hostname, "127.0.0.2");
    await expect(page.frameLocator('iframe[title="应用运行预览"]').getByRole("textbox").first()).toBeVisible();
    await page.screenshot({ path: join(APP_TEST_RESULTS, "02-first-app-preview.png"), fullPage: true });
    await page.getByRole("button", { name: "批准当前候选" }).click();
    await expect(page.getByRole("heading", { name: "交付版本已批准" })).toBeVisible({ timeout: 12000 });
    const downloading = page.waitForEvent("download"); await page.getByText("下载源码 ZIP", { exact: true }).click();
    const download = await downloading; await download.saveAs(join(APP_TEST_RESULTS, "first-delivery.zip"));
    assert.equal((await readFile(join(APP_TEST_RESULTS, "first-delivery.zip"))).readUInt32LE(0), 0x04034b50);
    context.diagnostic("First app developed by real Codex, real browser acceptance passed, preview ran and approved source ZIP downloaded.");
    await page.getByText("生成下一版", { exact: true }).click();
    await page.getByLabel("修改要求").fill('保留全部已有功能、中文标签、data-testid 和业务验收标准。新增一个任务完成数量统计，使用 data-testid="completed-count" 的可见元素，空列表显示“已完成 0 项”，勾选或取消完成时正确更新数量。保持基础运行器和测试文件不变。');
    await page.getByRole("button", { name: "确认生成下一版" }).click();
    await expect.poll(async () => (await detail()).code?.task.status, { timeout: 15000 }).not.toBe("approved");
    const oldPatch = await page.request.get(APP_URL + `/api/projects/${projectId}/code-tasks/${first.code.task.id}?patch=${first.code.candidate.id}`);
    assert.equal(oldPatch.status(), 409, "changing the candidate must revoke its old export approval");
    const second = await awaitCandidate(first.code.candidate.version + 1);
    assert.equal(second.app.specificationHash, first.app.specificationHash);
    assert.deepEqual(second.app.acceptance, first.app.acceptance);
    assert.notEqual(second.code.candidate.tree, first.code.candidate.tree);
    await expect(page.getByTitle("应用运行预览")).toBeVisible({ timeout: 20000 });
    const frame = page.frameLocator('iframe[title="应用运行预览"]');
    await expect(frame.getByTestId("completed-count")).toContainText("已完成 0 项", { timeout: 20000 });
    await frame.getByRole("textbox").first().fill("第二次修改仍然可添加任务");
    await frame.getByRole("button", { name: /添加/ }).first().click();
    await expect(frame.getByText("第二次修改仍然可添加任务", { exact: true })).toBeVisible();
    await frame.getByRole("checkbox").first().check();
    await expect(frame.getByTestId("completed-count")).toContainText("已完成 1 项");
    await page.screenshot({ path: join(APP_TEST_RESULTS, "03-second-version.png"), fullPage: true });
    await page.getByRole("button", { name: "批准当前候选" }).click(); await expect(page.getByRole("heading", { name: "交付版本已批准" })).toBeVisible({ timeout: 15000 });
    const source = await page.request.get(endpoint + "/download"); assert.equal(source.status(), 200);
    await writeFile(join(APP_TEST_RESULTS, "second-delivery.zip"), await source.body());
    for (const [file, content] of Object.entries(starterFiles)) assert.equal(await readFile(join(repository.path, file), "utf8"), content, "source was modified " + file);
    assert.equal((await git(["-C", repository.path, "rev-parse", "HEAD"])).toString().trim(), base);
    assert.equal((await git(["-C", repository.path, "status", "--porcelain"])).toString().trim(), "");
    const finalPreview = (await detail()).app.previewUrl;
    await page.getByRole("button", { name: "停止预览" }).click();
    await expect.poll(async () => (await detail()).app.previewState, { timeout: 15000 }).toBe("stopped");
    const stopped = await fetch(initialPreview).then(() => false, () => true); assert.equal(stopped, true);
    assert.equal(await fetch(finalPreview).then(() => false, () => true), true, "the current preview must stop as well");
    await writeFile(join(APP_TEST_RESULTS, "evidence.json"), JSON.stringify({ projectId, executable: process.env.OPC_FACTORY_CODEX_EXE,
      cliVersion: process.env.OPC_FACTORY_CODEX_VERSION, baseCommit: base, first: { tree: first.code.candidate.tree, tests: first.code.candidate.testReport },
      second: { tree: second.code.candidate.tree, tests: second.code.candidate.testReport }, originalUnchanged: true, addedApiSpendUsd: 0 }, null, 2));
    context.diagnostic("Second genuine Codex change retained the frozen first-version acceptance, passed independent QA, and updated the visible count. Original source and commit untouched.");
  } finally { await browser.close(); }
});
