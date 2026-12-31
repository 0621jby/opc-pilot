import { mkdir } from "node:fs/promises";
import { existsSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { chromium, expect } from "@playwright/test";
import type { Database } from "../../lib/database";
import type { FactoryConfig } from "../software-factory/config";
import { runIsolatedCommand } from "../software-factory/cli";
import { cleanEnvironment, safeLog } from "../software-factory/process";
import type { CodeContext, TestReport } from "../software-factory/provider";
import { acceptanceSchema, specificationHash } from "./contracts";
import { staticBundle, startStaticPreview } from "./static-site";

export async function verifyWebCandidate(db: Database, config: FactoryConfig, context: CodeContext, snapshot: string, report: TestReport): Promise<TestReport> {
  const app = await db.appDelivery.findUnique({ where: { projectId: context.task.projectId } });
  if (!app || app.planVersionId !== context.task.planVersionId) return report;
  const results: { id?: string; title: string; status: string; message?: string }[] = [];
  const started = Date.now();
  try {
    if (!app.confirmedAt || specificationHash(app.specification, app.acceptance) !== app.specificationHash) throw Error("已确认的产品规格校验失败");
    const files = await staticBundle(snapshot);
    const cli = config.cli;
    if (!cli) throw Error("本地执行环境未就绪");
    const probe = join(context.workspace.control, "build-" + randomUUID());
    await mkdir(probe);
    // The existing test phase already verified the same sandbox/version. Syntax checks execute no app code.
    for (const [name] of files) {
      if (!name.endsWith(".js") || name.startsWith("test/")) continue;
      const output: Buffer[] = [];
      const run = await runIsolatedCommand(cli.executable, context.workspace, snapshot, true, probe,
        [process.execPath, "--preserve-symlinks", "--preserve-symlinks-main", "--check", "./" + name], {
          signal: context.signal, timeout: 20000, output: (_stream, data) => { if (output.length < 30) output.push(data); },
        });
      const passed = run.verified && run.reason === "exit" && run.code === 0 && !run.limited;
      results.push({ title: "构建语法检查 · " + name, status: passed ? "passed" : "failed", ...(!passed ? { message: safeLog(Buffer.concat(output).toString()) } : {}) });
      if (!passed) throw Error("JavaScript 构建检查未通过");
    }
    const preview = await startStaticPreview(files);
    const profile = join(context.workspace.control, "browser-" + randomUUID());
    await mkdir(profile);
    const chrome = "C:/Program Files/Google/Chrome/Application/chrome.exe";
    const browser = await chromium.launch({ headless: true, env: cleanEnvironment(profile), args: ["--no-proxy-server"],
      executablePath: process.env.PLAYWRIGHT_CHROME_PATH || (existsSync(chrome) ? chrome : undefined),
    }).catch(async error => { await preview.close(); throw error; });
    const stop = () => { void browser.close(); };
    context.signal.addEventListener("abort", stop, { once: true });
    try {
      if (context.signal.aborted) throw Error("业务验收已中断");
      for (const check of acceptanceSchema.parse(app.acceptance)) {
        await context.emit({ kind: "stage", message: "独立业务验收 · " + check.title });
        const browserContext = await browser.newContext({ viewport: { width: 1280, height: 820 }, serviceWorkers: "block" });
        const errors: string[] = [];
        try {
          // Defense in depth: even if a candidate supplies its own HTML CSP, off-origin requests stay blocked.
          await browserContext.route("**/*", route => route.request().url().startsWith(preview.url) ? route.continue() : route.abort());
          const page = await browserContext.newPage();
          page.setDefaultTimeout(4000);
          page.on("pageerror", err => errors.push(safeLog(err.message)));
          await page.goto(preview.url, { waitUntil: "load", timeout: 12000 });
          for (const step of check.steps) {
            if (step.action === "reload") { await page.reload({ waitUntil: "load" }); continue; }
            const locator = page.getByTestId(step.target);
            if (step.action === "fill") await locator.fill(step.value);
            else if (step.action === "click") await locator.click();
            else if (step.action === "text") await expect(locator).toContainText(step.value, { timeout: 4000 });
            else await expect(locator).toHaveCount(step.value, { timeout: 4000 });
          }
          if (errors.length) throw Error(errors.join("\n"));
          results.push({ id: check.id, title: check.title, status: "passed" });
        } catch (error) {
          results.push({ id: check.id, title: check.title, status: "failed", message: safeLog(error instanceof Error ? error.message : "业务操作未通过") });
        } finally { await browserContext.close(); }
      }
      // One actual small-screen render, in addition to the business interaction checks.
      const mobile = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: "block" });
      try {
        await mobile.route("**/*", route => route.request().url().startsWith(preview.url) ? route.continue() : route.abort());
        const page = await mobile.newPage(); await page.goto(preview.url, { waitUntil: "load" });
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 2);
        results.push({ title: "移动端页面没有横向溢出", status: overflow ? "failed" : "passed" });
      } finally { await mobile.close(); }
    } finally {
      context.signal.removeEventListener("abort", stop); await browser.close(); await preview.close();
    }
  } catch (error) { results.push({ title: "独立构建与验收", status: "failed", message: safeLog(error instanceof Error ? error.message : "无法完成验收") }); }
  const passed = results.filter(r => r.status === "passed").length;
  const failed = results.length - passed;
  return { ...report, profile: report.profile + " + 独立构建和浏览器业务验收",
    status: report.status === "passed" && !failed ? "passed" : "failed", exitCode: report.status === "passed" && !failed ? 0 : 1,
    durationMs: report.durationMs + Date.now() - started, executed: report.executed + results.length,
    passed: report.passed + passed, failed: report.failed + failed,
    output: report.output + "\n\n" + results.map(r => (r.status === "passed" ? "✓ " : "✗ ") + r.title + (r.message ? "\n" + r.message : "")).join("\n"),
    ...{ businessAcceptance: results, specificationHash: app.specificationHash },
  };
}
