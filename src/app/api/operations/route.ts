import { AppError } from "@/lib/errors";
import { handleApi, json, readJson } from "@/lib/http";
import { apiContext } from "@/modules/auth/api-context.server";
import { querySchema, readDeal, readHistory, readLedger, readPortfolio } from "@/modules/operations/queries";
import { ledgerCsv } from "@/modules/operations/report";
import { executeOperation } from "@/modules/operations/storage";

export async function GET(request: Request) {
  return handleApi(async () => {
    const { db, user } = await apiContext(request);
    const query = querySchema.parse(Object.fromEntries(new URL(request.url).searchParams));
    switch (query.part) {
      case "deal":
        if (!query.dealId) throw new AppError(400, "DEAL_REQUIRED", "请指定业务。");
        return json(await readDeal(db, user.id, query.dealId));
      case "ledger": return json(await readLedger(db, user.id, query));
      case "history": return json(await readHistory(db, user.id, query));
      case "export": {
        const data = await readLedger(db, user.id, query, true);
        return new Response(ledgerCsv(data.rows), { headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": 'attachment; filename="opc-ledger-' + (query.month ?? "all") + '.csv"',
          "Cache-Control": "private, no-store",
        } });
      }
      default: return json(await readPortfolio(db, user.id));
    }
  });
}

export async function POST(request: Request) {
  return handleApi(async () => {
    const { db, user } = await apiContext(request, true);
    return json(await executeOperation(db, user.id, await readJson(request, 65536)));
  });
}
