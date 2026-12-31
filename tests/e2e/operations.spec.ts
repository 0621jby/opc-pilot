import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { test, expect, type APIRequestContext, type Page } from "@playwright/test";
import { extractText } from "unpdf";
import { businessDay } from "../../src/modules/operations/values";

const base = process.env.E2E_BASE_URL!;
const headers = { Origin: base };
const api = "/api/operations";
async function signup(client: APIRequestContext) {
  const res = await client.post("/api/auth/sign-up/email", { headers, data: {
    email: randomUUID() + "@opc.invalid", name: "设计工作室", password: "Local-QA-" + randomUUID(),
  } });
  expect(res.status()).toBe(200);
}
async function fits(page: Page) {
  const overflow = await page.evaluate(() => {
    const targets = [document.documentElement, ...document.querySelectorAll("dialog[open], .op-dialog-body, .op-card")];
    return targets.filter((el) => el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 1)
      .map((el) => [el.className, el.clientWidth, el.scrollWidth]);
  });
  expect(overflow).toEqual([]);
}

test("operations routes enforce owner, origin, input and replay boundaries", async ({ request, playwright }) => {
  const other = await playwright.request.newContext({ baseURL: base });
  try {
    for (const part of ["overview", "export", "history", "ledger"]) {
      expect((await request.get(api + "?part=" + part)).status()).toBe(401);
    }
    await signup(request);
    await signup(other);
    const input = { kind: "newDeal", client: { name: "机密客户", contact: "内部姓名", notes: "机密资料", channel: "" },
      title: "项目秘密", brief: "", amount: 10000, nextOn: businessDay() };
    const data = { input, requestId: randomUUID() };
    const foreign = await request.post(api, { headers: { Origin: "https://foreign.invalid" }, data });
    expect(foreign.status()).toBe(403);
    expect((await request.post(api, { headers, data: { ...data, input: { ...input, ownerId: "forged" } } })).status()).toBe(400);
    expect((await request.post(api, { headers, data: { ...data, input: { ...input, title: "X".repeat(65537) } } })).status()).toBe(413);
    const inserted = await request.post(api, { headers, data });
    expect(inserted.status()).toBe(200);
    expect(inserted.headers()["cache-control"]).toContain("no-store");
    const { dealId, clientId } = await inserted.json();
    expect(await (await request.post(api, { headers, data })).json()).toMatchObject({ replayed: true, dealId });
    expect((await other.get(api + "?part=deal&dealId=" + dealId)).status()).toBe(404);
    expect((await other.post(api, { headers, data: { requestId: randomUUID(), input: {
      kind: "follow", version: 1, dealId, note: "更新", nextOn: businessDay(),
    } } })).status()).toBe(404);
    expect(await (await other.get(api + "?part=history&clientId=" + clientId)).json()).toMatchObject({ total: 0 });
    expect(await (await other.get(api)).json()).toMatchObject({ clients: [], deals: [] });
    expect(await (await other.get("/dashboard?view=deal&id=" + dealId)).text()).not.toContain(input.client.name);
    const file = await other.get(api + "?part=export&dealId=" + dealId);
    expect(file.headers()["cache-control"]).toContain("no-store");
    expect(await file.text()).not.toContain(input.title);
  } finally { await other.dispose(); }
});

test("guest workspace is disposable, keyboard searchable and usable at mobile sizes", async ({ page }, info) => {
  test.setTimeout(90000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("request", (r) => { if (r.url().includes(api)) errors.push(r.method() + " " + api); });
  await page.goto("/login");
  await page.screenshot({ path: info.outputPath("pilot-login.png"), fullPage: true });
  await page.getByRole("link", { name: "免登录体验示例工作台" }).click();
  await expect(page.getByRole("heading", { name: "工作台", exact: true })).toBeVisible();
  await expect(page.getByText("示例数据", { exact: true })).toBeVisible();
  await fits(page);
  await page.screenshot({ path: info.outputPath("pilot-home.png"), fullPage: true });
  await page.getByRole("button", { name: "近一年" }).click();
  await expect(page.getByRole("button", { name: /查看流水/ })).toHaveCount(12);
  await page.keyboard.press("Control+k");
  const finder = page.getByRole("dialog");
  await finder.getByRole("searchbox").fill("装备租赁平台");
  await finder.getByRole("searchbox").press("Enter");
  await expect(page.getByRole("heading", { name: "装备租赁平台" })).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await fits(page);
  await page.getByRole("button", { name: "确认签单" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await fits(page);
  await page.screenshot({ path: info.outputPath("pilot-sign-mobile.png"), fullPage: true });
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "记录跟进" }).click();
  await page.getByLabel("沟通记录").fill("仅在当前标签页");
  await page.getByRole("button", { name: "保存跟进" }).click();
  await page.getByRole("button", { name: "往来记录" }).click();
  await expect(page.getByText("仅在当前标签页")).toBeVisible();
  await page.reload();
  await expect(page.getByText("仅在当前标签页")).toBeVisible();
  await page.getByRole("button", { name: "展开导航" }).click();
  await page.getByRole("button", { name: "重置示例" }).click();
  await page.getByRole("button", { name: "确认重置" }).click();
  await expect(page.getByRole("heading", { name: "工作台", exact: true })).toBeVisible();
  await fits(page);
  await page.screenshot({ path: info.outputPath("pilot-home-mobile.png"), fullPage: true });
  for (const view of ["agenda", "clients", "sales", "delivery", "money", "money&tab=entries", "report", "journal"]) {
    await page.goto("/demo?view=" + view);
    await expect(page.locator("h1")).toBeVisible();
    await fits(page);
    if (view === "journal") await expect(page.getByText("仅在当前标签页")).toHaveCount(0);
  }
  expect(errors).toEqual([]);
});

test("one business completes quote, sign, payment, correction, delivery, revision and cash reconciliation", async ({ page }, info) => {
  test.setTimeout(105000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await signup(page.request);
  await page.goto("/dashboard");
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const modal = page.getByRole("dialog");
  const save = async (name: string) => {
    await modal.getByRole("button", { name, exact: true }).click();
    await expect(modal).toHaveCount(0);
  };
  await button("新建商机").click();
  await modal.getByLabel("客户名称").fill("青松书屋");
  await modal.getByLabel("联系人", { exact: true }).fill("测试联系人");
  await modal.getByLabel("商机名称").fill("小程序改版");
  await modal.getByLabel("预计金额（元）").fill("9800.20");
  await modal.getByLabel("客户需求").fill("内部说明不可打印");
  await save("保存商机");
  await button("制作报价").click();
  await modal.getByLabel("服务项目 1").fill("小程序设计");
  await modal.getByLabel("报价条款").fill("两轮修改");
  await save("保存报价");
  await page.getByRole("button", { name: /报价 V1/ }).click();
  await expect(modal).toContainText("¥9,800.20");
  const pdf = await page.pdf({ format: "A4", path: info.outputPath("quote.pdf") });
  const parsed = await extractText(new Uint8Array(pdf), { mergePages: true });
  // Chrome on Windows may encode ideographs as their equivalent Kangxi radicals.
  const paper = parsed.text.normalize("NFKC").replace(/\s/g, "");
  expect(paper).toContain("小程序设计");
  expect(paper).toContain("9,800.20");
  expect(paper).not.toContain("内部说明不可打印");
  expect(paper).not.toContain("下载文本");
  await page.keyboard.press("Escape");
  await button("确认签单").click();
  await modal.getByLabel("客户已确认这份报价和收款计划").check();
  await modal.getByLabel("分期金额 1").fill("1");
  await modal.getByRole("button", { name: "签单并创建交付" }).click();
  await expect(modal.getByRole("alert")).toContainText("各期收款合计");
  await modal.getByLabel("分期金额 1").fill("4900.10");
  await save("签单并创建交付");
  await expect(button("提交验收")).toBeDisabled();
  await expect(page.getByRole("link", { name: "打开项目" })).toBeVisible();
  await button("收支明细").click();
  await button("登记收款").first().click();
  await modal.getByLabel("收款金额（元）").fill("1200");
  await save("确认入账");
  await button("冲正").click();
  await modal.getByLabel("冲正原因").fill("测试误录");
  await modal.getByRole("checkbox").check();
  await save("确认冲正");
  await expect(page.getByText("收款 · 首款 · 已冲正", { exact: true })).toBeVisible();
  await button("登记收款").first().click();
  await save("确认入账");
  await button("登记支出").click();
  await modal.getByLabel("支出金额（元）").fill("100.30");
  await modal.getByLabel("支出用途").fill("=SUM(A1)");
  await save("确认支出");
  await button("业务概览").click();
  await page.getByRole("checkbox", { name: "小程序设计" }).click();
  await button("提交验收").click();
  await modal.getByLabel("交付凭据").fill("版本一");
  await save("登记已提交");
  await button("登记返修").click();
  await modal.getByLabel("返修要求").fill("补充首页");
  await save("退回交付");
  await page.getByRole("checkbox", { name: "补充首页" }).click();
  await button("提交验收").click();
  await modal.getByLabel("交付凭据").fill("版本二");
  await save("登记已提交");
  await button("确认验收").click();
  await modal.getByLabel("验收依据").fill("客户确认版本二");
  await save("登记已验收");
  await expect(page.locator(".op-stage").first()).toHaveText("已验收");
  await page.reload();
  await expect(page.locator(".op-summary")).toContainText("¥4,900.10");
  await page.screenshot({ path: info.outputPath("pilot-accepted.png"), fullPage: true });
  await button("收支明细").click();
  await button("登记收款").click();
  await save("确认入账");
  await expect(page.locator(".op-stage").first()).toHaveText("已结清");
  await page.getByRole("link", { name: "收支账本", exact: true }).click();
  await button("收支流水").click();
  await expect(page.locator(".op-ledger-stats")).toContainText("¥9,699.90");
  const [download] = await Promise.all([page.waitForEvent("download"), button("导出 CSV").click()]);
  const csv = await readFile(await download.path(), "utf8");
  expect(csv).toContain("青松书屋");
  expect(csv).toContain("'=SUM(A1)");
  expect(csv).not.toContain("内部说明不可打印");
  expect(csv).toContain("测试误录");
  await page.setViewportSize({ width: 375, height: 812 });
  await fits(page);
  expect(errors).toEqual([]);
});
