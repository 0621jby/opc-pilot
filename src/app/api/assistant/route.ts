import { AppError } from "@/lib/errors";
import { handleApi, json, readJson } from "@/lib/http";
import { apiContext } from "@/modules/auth/api-context.server";
import { consumeQuota } from "@/modules/auth/rate-limit";
import { readLedger, readPortfolio } from "@/modules/operations/queries";
import { businessDay } from "@/modules/operations/values";
import { emptyProjects } from "@/modules/operations/model";
import { questionSchema, type Answer } from "@/modules/assistant/contracts";
import { evidenceWithLedger } from "@/modules/assistant/insights";
import { infer, readEngine, ready } from "@/modules/assistant/ollama";
import { promptFor, validateSuggestion } from "@/modules/assistant/advisor";

export async function GET(request: Request) {
  return handleApi(async () => {
    await apiContext(request);
    const engine = readEngine(process.env);
    return json(engine && await ready(engine) ? { connected: true, model: engine.model } : { connected: false });
  });
}

let busy = false;

export async function POST(request: Request) {
  return handleApi(async () => {
    const { db, user } = await apiContext(request, true);
    const question = questionSchema.parse(await readJson(request, 8192));
    await consumeQuota(db, "assistant", user.id, 12, 60);
    const book = question.job === "lead"
      ? { today: businessDay(), clients: [], deals: [], months: [], work: emptyProjects }
      : await readPortfolio(db, user.id);
    const evidence = await evidenceWithLedger(book, question, (dealId, month) =>
      readLedger(db, user.id, { page: 1, dealId, month }));
    if (evidence.needsSelection) {
      return json({ evidence, result: { answer: evidence.summary, items: [] }, engine: "analysis" } satisfies Answer);
    }
    const engine = readEngine(process.env);
    if (!engine) throw new AppError(503, "AI_UNAVAILABLE", "本机模型未连接，请切换到数据分析。");
    if (busy) throw new AppError(429, "AI_BUSY", "本机正在处理另一条请求，请稍后再试。");
    busy = true;
    try {
      let brief: string | undefined;
      if (question.includeBrief && evidence.focus) {
        const deal = await db.opsDeal.findFirst({
          where: { id: evidence.focus.dealId, ownerId: user.id, version: evidence.focus.version },
          select: { brief: true },
        });
        if (!deal) throw new AppError(409, "STALE", "业务已变化，请刷新后重试。");
        brief = deal.brief;
      }
      const prompt = promptFor(question, evidence, brief);
      const read = async () => validateSuggestion(await infer(engine, prompt, request.signal), question, prompt);
      const result = await read().catch(async (error: unknown) => {
        if (!(error instanceof AppError) || error.code !== "AI_INVALID" || request.signal.aborted) throw error;
        prompt.system += "\n仅用简洁的文字建议。请省去所有金额、数字、编号、日期、链接和执行声明。每项仅写一句，不列重复内容。";
        return read();
      });
      return json({ evidence, result, engine: "model", model: engine.model } satisfies Answer);
    } finally { busy = false; }
  });
}
