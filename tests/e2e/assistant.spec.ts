import { randomUUID } from "node:crypto";
import { test, expect, type APIRequestContext, type Page } from "@playwright/test";
import { businessDay } from "../../src/modules/operations/values";
import type { Answer } from "../../src/modules/assistant/contracts";

const endpoint = "/api/assistant";
const baseURL = process.env.E2E_BASE_URL!;
const headers = { Origin: baseURL };
const question = { role: "chief", job: "advice", question: "今天先处理哪三件事？" };
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const askBox = (page: Page) => page.getByLabel("经营问题");
const note = "仅用于验证隔离的内部记录";
async function signup(request: APIRequestContext) {
  const res = await request.post("/api/auth/sign-up/email", { headers, data: {
    email: randomUUID() + "@opc.invalid", name: "QA 工作室", password: "Local-QA-" + randomUUID(),
  } });
  expect(res.status()).toBe(200);
}
async function createLead(request: APIRequestContext) {
  const input = { kind: "newDeal", client: { name: "核对客户", contact: "不应出现在答复中", notes: note, channel: "私密渠道" },
    title: "工作台复核", brief: "只在明确勾选时使用的需求内容", amount: 183099, nextOn: businessDay() };
  const response = await request.post("/api/operations", { headers, data: { requestId: randomUUID(), input } });
  expect(response.status()).toBe(200);
  return (await response.json()).dealId as string;
}
const overview = async (page: Page) => (await page.request.get("/api/operations")).json();
async function fits(page: Page) {
  expect(await page.evaluate(() => [document.documentElement,
    ...document.querySelectorAll("dialog[open], .op-dialog-body, .op-card, .ai-layout, .ai-context, .ai-input, .ai-feed, .ai-roles")
  ].filter((el) => el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 1)
    .map((el) => [el.className, el.clientWidth, el.scrollWidth]))).toEqual([]);
}

test("assistant isolates owners, validates origin, request size, model fields and quota", async ({ request, playwright }) => {
  const other = await playwright.request.newContext({ baseURL });
  try {
    expect((await request.get(endpoint)).status()).toBe(401);
    expect((await request.post(endpoint, { headers, data: question })).status()).toBe(401);
    await signup(request);
    await signup(other);
    const status = await request.get(endpoint);
    expect(status.headers()["cache-control"]).toContain("no-store");
    expect(await status.json()).toEqual({ connected: false });
    const dealId = await createLead(request);
    const data = { ...question, dealId, includeBrief: true };
    expect((await request.post(endpoint, { headers: { Origin: "https://untrusted.invalid" }, data })).status()).toBe(403);
    const foreign = await other.post(endpoint, { headers, data });
    expect(foreign.status()).toBe(404);
    expect(await foreign.text()).not.toContain("核对客户");
    for (const patch of [{ userId: "x" }, { port: 8000 }, { endpoint: "https://untrusted.invalid" }, { model: "other" },
      { question: "x".repeat(601) }, { job: "receipt" }, { tools: [] }, { role: "unknown" }]) {
      expect((await request.post(endpoint, { headers, data: { ...data, ...patch } })).status()).toBe(400);
    }
    expect((await request.post(endpoint, { headers, data: { ...data, question: "x".repeat(8193) } })).status()).toBe(413);
    expect((await request.post(endpoint, { headers, data: { ...data, job: "steps", role: "project" } })).status()).toBe(409);
    const unavailable = await request.post(endpoint, { headers, data });
    expect(unavailable.status()).toBe(503);
    expect((await unavailable.json()).error.code).toBe("AI_UNAVAILABLE");
    for (let i = 0; i < 10; i++) {
      expect((await request.post(endpoint, { headers, data: question })).status()).toBe(503);
    }
    expect((await request.post(endpoint, { headers, data: question })).status()).toBe(429);
    expect((await other.post(endpoint, { headers, data: question })).status()).toBe(503);
  } finally { await other.dispose(); }
});

test("assistant runs without model, scopes business facts and never calls AI on public sample", async ({ page }) => {
  const requests: string[] = [];
  page.on("request", (req) => { if (req.url().endsWith(endpoint)) requests.push(req.method()); });
  await page.goto("/demo?view=assistant");
  await button(page, "财务助理").click();
  await button(page, "上个月的净流入是多少？").click();
  await expect(page.locator(".ai-response")).toContainText("¥27,400.00");
  await page.locator(".ai-metrics a").first().click();
  await expect(page.getByLabel("流水类型")).toHaveValue("receipt");
  expect(requests).toEqual([]);
  await signup(page.request);
  const dealId = await createLead(page.request);
  await page.goto("/dashboard?view=deal&id=" + dealId);
  await page.getByRole("link", { name: "问 AI" }).click();
  await expect(page.getByLabel("分析范围")).toHaveValue(dealId);
  await expect(page.locator(".ai-mode")).toContainText("模型未连接");
  await expect(button(page, "销售顾问")).toHaveAttribute("aria-pressed", "true");
  await askBox(page).fill("这单下一步做什么");
  await askBox(page).press("Enter");
  await expect(page.locator(".ai-response")).toContainText("数据分析");
  await expect(page.locator(".ai-metrics")).toContainText("¥1,830.99");
  await button(page, "记录跟进").click();
  await expect(page.getByRole("dialog").getByLabel("沟通记录")).toHaveValue("");
  await page.getByRole("dialog").getByRole("button", { name: "取消" }).click();
  expect((await overview(page)).deals[0].version).toBe(1);
  await expect(page.locator(".ai-layout")).not.toContainText(note);
  expect(page.url()).not.toContain(encodeURIComponent("这单下一步做什么"));
  await page.setViewportSize({ width: 360, height: 800 });
  await fits(page);
  await button(page, "新对话").click();
  await expect(page.locator(".ai-turn")).toHaveCount(0);
  await page.getByLabel("分析范围").selectOption("");
  await expect(page.getByLabel("分析范围")).toHaveValue("");
  expect(requests).toEqual(["GET"]);
});

test("assistant cancels outstanding generation, rejects stale handoff and clears context", async ({ page }) => {
  await signup(page.request);
  const dealId = await createLead(page.request);
  const original = await overview(page);
  const deal = original.deals[0];
  const client = original.clients[0];
  let calls = 0;
  let finish!: () => void;
  const delayed = new Promise<void>((done) => { finish = done; });
  await page.route("**/api/assistant", async (route) => {
    if (route.request().method() === "GET") return route.fulfill({ json: { connected: true, model: "test-model" } });
    ++calls;
    if (calls === 1) await delayed;
    if (calls === 2) return route.fulfill({ status: 502, json: { error: { message: "输出校验失败" } } });
    const row = { dealId, clientId: client.id, client: client.name, title: deal.title, note: "", version: 1, clientVersion: 1 };
    const reply: Answer = { engine: "model", model: "test-model",
      evidence: { scope: deal.title, day: original.today, sources: [row], focus: row, facts: [], summary: "", recommendations: [] },
      result: { answer: "核对报价范围", items: ["设计", "校对"] } };
    await route.fulfill({ json: reply }).catch(() => {});
  });
  await page.goto("/dashboard?view=assistant&tab=sales&id=" + dealId);
  await button(page, "拆报价").click();
  await button(page, "生成草稿").click();
  await expect.poll(() => calls).toBe(1);
  await button(page, "停止").click();
  finish();
  await expect(page.locator(".ai-turn")).toHaveCount(0);
  await button(page, "生成草稿").click();
  await expect(page.getByRole("log", { name: "对话记录" }).getByRole("alert")).toContainText("输出校验失败");
  await button(page, "重试").click();
  await expect(button(page, "带入报价单")).toBeVisible();
  expect(await overview(page)).toEqual(original);
  const updated = await page.request.post("/api/operations", { headers, data: { requestId: randomUUID(), input: {
    kind: "follow", version: 1, dealId, note: "另一个窗口已更新", nextOn: businessDay(),
  } } });
  expect(updated.status()).toBe(200);
  await button(page, "带入报价单").click();
  await expect(page.getByRole("dialog")).toContainText("业务已经更新");
  await button(page, "刷新工作台").click();
  await expect(button(page, "带入报价单")).toHaveCount(0);
  await button(page, "总经理").click();
  await expect(page.locator(".ai-turn")).toHaveCount(0);
  expect((await overview(page)).deals[0].stage).toBe("lead");
});

if (process.env.OPC_ASSISTANT_TEST === "1") test("本机推理覆盖四个岗位和人工确认表单", async ({ page }) => {
  test.setTimeout(420_000);
  const dialog = page.getByRole("dialog");
  const outputs: string[] = [];
  const capture = async (name: string) => page.screenshot({ path: ".local/assistant-qa/" + name + ".png", fullPage: true });
  const ask = async (label: string, text?: string) => {
    if (text) await askBox(page).fill(text);
    const before = await overview(page);
    const received = page.waitForResponse((r) => r.url().endsWith(endpoint) && r.request().method() === "POST", { timeout: 155000 });
    await button(page, label).click();
    const response = await received;
    const reply = await response.json();
    expect(response.status(), JSON.stringify(reply.error)).toBe(200);
    expect(reply.engine).toBe("model");
    expect(reply.model).toBe(process.env.OPC_ASSISTANT_MODEL);
    expect(reply.result.answer.length).toBeGreaterThan(1);
    await expect(page.locator(".ai-response").last()).toContainText(reply.result.answer);
    expect(await overview(page)).toEqual(before);
    await fits(page);
    const prompt = response.request().postDataJSON();
    outputs.push(prompt.role + "/" + prompt.job);
    return { reply: reply as Answer, prompt };
  };
  await signup(page.request);
  await page.goto("/dashboard?view=assistant");
  await expect(page.getByLabel("回答方式")).toHaveValue("model");
  await capture("start");
  await button(page, "销售顾问").click();
  await expect(button(page, "整理商机")).toHaveAttribute("aria-pressed", "true");
  const { reply: lead } = await ask("生成草稿", "长宁书店想做商城首页，移动端优先，客户提供图片和文字，还没确认预算。");
  expect(lead.result.lead?.customer).toBe("长宁书店");
  expect(lead.evidence.sources).toHaveLength(0);
  await button(page, "带入新建商机").click();
  await expect(dialog.getByLabel("客户名称")).toHaveValue("长宁书店");
  await expect(dialog.getByLabel("商机名称")).toHaveValue(lead.result.lead!.title);
  await expect(dialog.getByLabel("客户需求")).toHaveValue(lead.result.lead!.brief);
  await expect(dialog.getByLabel("预计金额（元）")).toHaveValue("");
  await dialog.getByLabel("预计金额（元）").fill("9800.13");
  await dialog.getByRole("button", { name: "保存商机" }).click();
  await page.getByRole("link", { name: "问 AI" }).click();
  await expect(button(page, "销售顾问")).toHaveAttribute("aria-pressed", "true");
  await page.getByLabel("附上客户需求").check();
  await button(page, "拆报价").click();
  const { reply: quote, prompt } = await ask("生成草稿");
  expect(prompt.includeBrief).toBe(true);
  expect(quote.result.items.length).toBeGreaterThanOrEqual(2);
  await capture("quote");
  await button(page, "带入报价单").click();
  await expect(dialog.getByLabel("服务项目 1", { exact: true })).toHaveValue(quote.result.items[0]);
  await expect(dialog.getByLabel("单价（元） 1", { exact: true })).toHaveValue("");
  await dialog.getByRole("button", { name: /均分预计金额/ }).click();
  await expect(dialog).toContainText("¥9,800.13");
  await capture("review");
  await dialog.getByRole("button", { name: "保存报价" }).click();
  await expect(dialog).toHaveCount(0);
  const snapshot = await overview(page);
  const signedId = snapshot.deals[0].id;
  expect(snapshot.deals[0]).toMatchObject({ stage: "quoted", amount: 980013, revision: 1 });
  await page.goto("/dashboard?view=deal&id=" + signedId);
  await button(page, "确认签单").click();
  await dialog.getByRole("checkbox").check();
  await dialog.getByRole("button", { name: "签单并创建交付" }).click();
  await expect(dialog).toHaveCount(0);
  await page.getByRole("link", { name: "问 AI" }).click();
  await expect(button(page, "项目经理")).toHaveAttribute("aria-pressed", "true");
  await button(page, "拆里程碑").click();
  const { reply: steps } = await ask("生成草稿", "补充移动端兼容性和交付质量验收相关里程碑。");
  await capture("milestones");
  await button(page, "带入里程碑").first().click();
  await expect(dialog.getByLabel("里程碑名称")).toHaveValue(steps.result.items[0]);
  await dialog.getByRole("button", { name: "添加里程碑" }).click();
  await expect(dialog).toHaveCount(0);
  expect((await overview(page)).deals[0].pending.some((m: {title:string}) => m.title === steps.result.items[0])).toBe(true);
  await expect(button(page, "带入里程碑")).toHaveCount(steps.result.items.length - 1);
  await button(page, "带入里程碑").first().click();
  await expect(dialog.getByLabel("里程碑名称")).toHaveValue(steps.result.items[1]);
  await dialog.getByLabel("里程碑名称").fill("人工确认后的验收项");
  await dialog.getByRole("button", { name: "添加里程碑" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.locator(".ai-saved")).toHaveCount(2);
  await expect(page.locator(".ai-proposal")).toContainText("人工确认后的验收项");
  expect((await overview(page)).deals[0].pending.some((m: {title:string}) => m.title === "人工确认后的验收项")).toBe(true);
  await capture("saved");
  await button(page, "财务助理").click();
  await button(page, "拟消息").click();
  const { reply: message } = await ask("生成草稿", "请拟一条温和的付款安排确认消息，不重复金额。");
  expect(message.result.message).toBeTruthy();
  await expect(page.getByLabel("沟通草稿")).toHaveValue(message.result.message!);
  await page.evaluate(() => {
    Object.defineProperty(navigator, "clipboard", { configurable: true,
      value: { writeText: async (value: string) => { document.body.dataset.copied = value; } } });
  });
  await page.getByLabel("沟通草稿").fill("可编辑且不自动发送");
  await button(page, "复制草稿").click();
  await expect(page.locator("body")).toHaveAttribute("data-copied", "可编辑且不自动发送");
  await page.setViewportSize({ width: 360, height: 800 });
  await fits(page);
  await expect(page.locator(".ai-draft")).toBeVisible();
  expect(await page.locator(".ai-draft").evaluate((el) => el.getBoundingClientRect().bottom <=
    el.closest(".ai-dialogue")!.querySelector(".ai-footer")!.getBoundingClientRect().top)).toBe(true);
  await capture("finance-mobile");
  await page.setViewportSize({ width: 1366, height: 850 });
  const scoped = await ask("提问", "这笔业务本月实际收支是多少？");
  expect(scoped.reply.evidence.facts[0]).toMatchObject({ project: signedId, flow: "receipt", month: businessDay().slice(0, 7), value: "¥0.00" });
  expect(scoped.prompt.previous).toBeUndefined();
  await page.getByLabel("分析范围").selectOption("");
  const forecast = await ask("未来 30 天的回款怎么安排？");
  expect(forecast.reply.evidence.periods?.reduce((n, r) => n + r.cents, 0)).toBe(980013);
  await expect(page.locator(".ai-schedule")).toBeVisible();
  await capture("forecast");
  await button(page, "总经理").click();
  await ask("今天先处理哪三件事？");
  const follow = await ask("提问", "先找谁确认？");
  expect(follow.prompt.previous.question).toBe(question.question);
  await capture("follow-up");
  await page.getByLabel("回答方式").selectOption("analysis");
  await expect(page.locator(".ai-response")).toHaveCount(0);
  expect((await overview(page)).deals[0]).toMatchObject({ paid: 0, cost: 0, remaining: 980013 });
  expect(outputs).toEqual(["sales/lead", "sales/quote", "project/steps", "finance/message", "finance/advice", "finance/advice", "chief/advice", "chief/advice"]);
  console.info("PASS · " + process.env.OPC_ASSISTANT_MODEL + " · " + outputs.join(", "));
});
