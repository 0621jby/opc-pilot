import { test, expect } from "@playwright/test";
import { randomUUID } from "node:crypto";

test("a project owner reviews, revises and exports the full venture workflow", async ({ page }, info) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const email = randomUUID() + "@opc.invalid";
  await page.goto("/register");
  await page.getByLabel("你的称呼").fill("创业验收用户");
  await page.getByLabel("邮箱").fill(email);
  await page.getByLabel("密码", { exact: true }).fill("Local-QA-" + randomUUID());
  await page.getByRole("button", { name: "创建账号" }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
  await page.getByRole("link", { name: "新建项目" }).click();
  await page.getByLabel("项目名称").fill("客户反馈检索助手");
  await page.getByLabel("项目目标").fill("收集和检索客户反馈，供产品团队判断优先级");
  await page.getByLabel("目标用户").fill("独立产品开发者");
  await page.getByRole("button", { name: "创建项目" }).click();
  await expect(page.getByRole("heading", { name: "客户反馈检索助手" })).toBeVisible();

  await page.getByRole("link", { name: "知识库", exact: true }).click();
  await page.getByLabel("选择文件").setInputFiles({
    name: "反馈访谈.md", mimeType: "text/markdown",
    buffer: Buffer.from("# 访谈\n客户反馈检索需要支持历史标签和复查。", "utf8"),
  });
  await page.getByRole("button", { name: "上传并索引" }).click();
  await expect(page.getByText("资料已提取并加入知识库。")).toBeVisible();
  await page.getByRole("link", { name: "项目大脑", exact: true }).click();
  await page.getByText("添加项目记忆", { exact: true }).click();
  await page.getByLabel("类型", { exact: true }).selectOption("constraint");
  await page.getByLabel("记忆内容").fill("反馈内容按项目隔离。");
  await page.getByRole("button", { name: "添加记忆", exact: true }).click();
  await expect(page.getByText("反馈内容按项目隔离。", { exact: true }).first()).toBeVisible();
  await page.getByRole("link", { name: "工作流", exact: true }).click();
  await page.getByRole("button", { name: "启动工作流" }).click();
  await expect(page).toHaveURL(/\/workflows\/[^/]+$/);
  const runUrl = page.url();
  const prd = page.getByTestId("task-prd");
  await expect(prd.getByRole("button", { name: "批准当前版本" })).toBeVisible();
  await page.reload();
  await expect(prd.getByRole("button", { name: "批准当前版本" })).toBeVisible();
  await expect(page.getByTestId("task-market").getByRole("button", { name: "批准当前版本" })).toHaveCount(0);
  await prd.getByRole("list", { name: "当前成果" }).getByRole("link").click();
  await expect(page.getByRole("heading", { name: "MVP 与验收标准" })).toBeVisible();
  await expect(page.getByText(/反馈访谈.md · 片段/)).toBeVisible();
  await page.goto(runUrl);
  await prd.getByRole("button", { name: "批准当前版本" }).click();
  const market = page.getByTestId("task-market");
  await market.getByRole("button", { name: "批准当前版本" }).click();
  const design = page.getByTestId("task-architecture");
  await design.getByLabel("审批意见").fill("补充备份恢复验收");
  await design.getByRole("button", { name: "驳回并填写意见" }).click();
  await expect(design.getByText("已驳回", { exact: true })).toBeVisible();
  await design.getByText("重新生成此任务", { exact: true }).click();
  await design.getByRole("button", { name: "确认重新生成" }).click();
  await expect(design.getByText("审核修订 2")).toBeVisible();
  await design.getByRole("button", { name: "批准当前版本" }).click();
  await expect(page.getByTestId("workflow-status")).toHaveText("已完成");
  await page.screenshot({ path: info.outputPath("venture-workflow.png"), fullPage: true });
  await page.getByTestId("task-roadmap").getByRole("list", { name: "当前成果" }).getByRole("link").click();
  await expect(page.getByRole("heading", { name: "里程碑与下一步" })).toBeVisible();
  const download = await page.request.get((await page.getByRole("link", { name: "导出 Markdown" }).getAttribute("href"))!);
  expect(download.status()).toBe(200);
  expect(download.headers()["content-type"]).toContain("text/markdown");
  expect(await download.text()).toContain("演示生成");
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.screenshot({ path: info.outputPath("artifact-mobile.png"), fullPage: true });
  expect(errors).toEqual([]);
});

function textPdf() {
  const stream = "BT /F1 14 Tf 72 720 Td (Customer feedback research) Tj ET";
  const bodies = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    "<< /Length " + stream.length + " >>\nstream\n" + stream + "\nendstream",
  ];
  let pdf = "%PDF-1.4\n";
  const offsets = [0];
  for (const [index, body] of bodies.entries()) {
    offsets.push(Buffer.byteLength(pdf));
    pdf += (index + 1) + " 0 obj\n" + body + "\nendobj\n";
  }
  const xref = Buffer.byteLength(pdf);
  pdf += "xref\n0 6\n0000000000 65535 f \n" + offsets.slice(1).map((n) => String(n).padStart(10, "0") + " 00000 n \n").join("") +
    "trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n" + xref + "\n%%EOF\n";
  return Buffer.from(pdf, "ascii");
}

test("standalone deployment extracts PDF with page references and guards document access", async ({ request, playwright }) => {
  const origin = process.env.E2E_BASE_URL!;
  const headers = { Origin: origin };
  expect((await request.post("/api/auth/sign-up/email", { headers, data: { name: "PDF QA", email: randomUUID() + "@opc.invalid", password: "Local-QA-" + randomUUID() } })).status()).toBe(200);
  const created = await request.post("/api/projects", { headers, data: { name: "PDF QA", goal: "Search customer feedback" } });
  expect(created.status()).toBe(201);
  const { id } = await created.json();
  const path = "/api/projects/" + id + "/knowledge";
  const uploadHeaders = { ...headers, "Content-Type": "application/pdf", "X-File-Name": "feedback.pdf" };
  expect((await request.post(path, { headers: uploadHeaders, data: Buffer.from("%PDF- malformed") })).status()).toBe(422);
  const result = await request.post(path, { headers: uploadHeaders, data: textPdf() });
  expect(result.status(), await result.text()).toBe(201);
  const saved = await result.json();
  const readPath = path + "?q=feedback";
  expect(await (await request.get(readPath)).json()).toMatchObject({ matches: [{ location: "第 1 页 · 片段 1", content: "Customer feedback research" }] });
  const stranger = await playwright.request.newContext({ baseURL: origin });
  try {
    await stranger.post("/api/auth/sign-up/email", { headers, data: { name: "PDF stranger", email: randomUUID() + "@opc.invalid", password: "Local-QA-" + randomUUID() } });
    expect((await stranger.get(readPath)).status()).toBe(404);
    expect((await stranger.delete(path + "/" + saved.id, { headers })).status()).toBe(404);
  } finally { await stranger.dispose(); }
  expect((await request.delete(path + "/" + saved.id, { headers })).status()).toBe(200);
  expect(await (await request.get(readPath)).json()).toMatchObject({ documents: [], matches: [] });
});
