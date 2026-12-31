import { AppError } from "../../lib/errors";
import { decide } from "./decide";
import { operationSchema, type Change, type Operation, type Snapshot } from "./model";
import { clientKey, monthAt, offset } from "./values";

export function applySample(state: Snapshot, raw: Operation, now: string, id = () => crypto.randomUUID() as string): { next: Snapshot; change: Change } {
  const input = operationSchema.parse(raw);
  const previous = "dealId" in input ? state.deals.find((d) => d.id === input.dealId) : undefined;
  const clientId = input.kind === "editClient" ? input.clientId : input.kind === "newDeal" ? input.client : previous?.clientId;
  const client = state.clients.find((c) => c.id === clientId);
  const change = decide(input, { client, deal: previous }, now, id);
  if (state.clients.some((c) => c.id !== change.client.id && clientKey(c.name) === clientKey(change.client.name))) {
    throw new AppError(409, "DUPLICATE_CLIENT", "已有同名客户，请直接选择或修改名称。");
  }
  const { event, deal } = change;
  return {
    next: {
      clients: change.client === client ? state.clients : [change.client, ...state.clients.filter((c) => c.id !== change.client.id)],
      deals: deal ? [deal, ...state.deals.filter((d) => d.id !== deal.id)] : state.deals,
      events: [event, ...state.events],
    }, change,
  };
}

// The public sample never calls a mutation endpoint. Build examples through the
// same state transitions as a real company so all charts reconcile to the cent.
export function createSample(today: string): Snapshot {
  let state: Snapshot = { clients: [], deals: [], events: [] };
  let serial = 0;
  const id = () => "00000000-0000-4000-8000-" + String(++serial).padStart(12, "0");
  const clients = [
    ["山隅咖啡", "陈女士"], ["屿见文旅", "林先生"], ["青禾科技", "周女士"], ["拾光影像", "王先生"],
    ["北岸书店", "杨女士"], ["原野户外", "许先生"], ["微澜空间", "赵女士"], ["折页文化", "吴先生"],
  ];
  let time = 0;
  const tx = (input: Operation, day: string) => {
    const result = applySample(state, input, day + "T05:" + String(Math.floor(time++ / 60) % 60).padStart(2, "0") + ":" +
      String(time % 60).padStart(2, "0") + ".000Z", id);
    state = result.next;
    return result.change;
  };
  const accounts = clients.map(([name, contact]) => tx({ kind: "newClient", client: { name, contact, channel: "微信", notes: "" } }, offset(today, -385)).client.id);
  function example(
    index: number, title: string, target: "lead" | "quoted" | "active" | "review" | "accepted",
    amount: number, started: string, due: string, collected: number, cost: number,
    scope: string[], done = 0, payOn = started,
  ) {
    const customer = accounts[index];
    const open = target === "lead" || target === "quoted";
    let d = tx({
      kind: "newDeal", client: customer, title, amount: amount * 100,
      brief: "交付范围包括" + scope.join("、") + "。", nextOn: open ? due : started,
    }, offset(started, -2)).deal!;
    const dealId = d.id;
    if (target === "lead") return;
    d = tx({
      kind: "quote", dealId, version: d.version, clientVersion: 1, seller: "一隅工作室",
      validUntil: offset(started, 18), nextOn: open ? due : started,
      lines: scope.map((name, i) => ({ name, quantity: 1,
        unit: Math.floor(amount * 100 / scope.length) + (i === 0 ? amount * 100 % scope.length : 0) })),
      terms: "含两轮细节调整，交付可编辑源文件。新增需求另行报价。",
    }, offset(started, -1)).deal!;
    if (target === "quoted") return;
    const full = collected === amount;
    const completed = target === "accepted" || target === "review";
    const first = collected > 0 && !full ? collected : Math.round(amount * 0.4);
    d = tx({
      kind: "sign", dealId, version: d.version, revision: 1, signedOn: started, note: "客户确认范围与报价。",
      deliverOn: due, installments: [
        { title: "项目首款", amount: first * 100, dueOn: started },
        { title: "项目尾款", amount: (amount - first) * 100, dueOn: offset(due, 3) },
      ],
      milestones: scope.map((name, position) => ({
        title: name, dueOn: position === done && !completed ? offset(due, -2) : due,
      })),
    }, started).deal!;
    for (const [index, term] of d.installments.entries()) {
      if (!collected || (index === 1 && !full)) continue;
      d = tx({ kind: "receipt", amount: term.amount, installmentId: term.id, dealId, version: d.version, bookedOn: payOn, note: "银行转账" }, payOn).deal!;
    }
    if (cost) d = tx({ kind: "cost", amount: cost * 100, dealId, version: d.version, bookedOn: payOn, note: "设计协作与素材" }, payOn).deal!;
    for (const item of d.milestones.slice(0, completed ? scope.length : done)) {
      d = tx({ kind: "check", done: true, milestoneId: item.id, dealId, version: d.version }, completed ? due : started).deal!;
    }
    if (completed) {
      d = tx({ kind: "submit", dealId, version: d.version, note: "完整文件已交付，待确认。", nextOn: offset(due, 2) }, due).deal!;
      if (target === "accepted") tx({ kind: "accept", dealId, version: d.version, note: "客户已确认。", acceptedOn: due }, due);
    }
  }
  const archive = ["会员中心改版", "夏季活动视觉", "预约平台原型", "品牌故事短片", "线上选书工具", "产品画册", "展厅导览", "内容订阅网站", "活动报名系统", "旅行手册", "数据看板"];
  const amounts = [15600, 22300, 17800, 32100, 26400, 29100, 22600, 38500, 28700, 45900, 36100];
  const costs = [4200, 7600, 5200, 7200, 5900, 9300, 6400, 11600, 7200, 13500, 8700];
  for (let m = -11; m < 0; m++) {
    const i = m + 11, month = monthAt(today, m);
    example(i % 8, archive[i], "accepted", amounts[i], month + "-01", month + "-20", amounts[i], costs[i], ["方案设计", "成品交付"], 2, month + "-20");
  }
  const day = (n: number) => offset(today, n);
  const start = [today.slice(0, 7) + "-01", day(-7)].sort()[1];
  example(3, "摄影作品集网站", "accepted", 22800, day(-23), day(-7), 13800, 3200, ["页面设计", "前端开发", "域名配置"], 3, start);
  example(2, "数据中台界面升级", "review", 32000, day(-21), day(-2), 16000, 2400, ["交互原型", "组件库", "看板与报表", "交接文档"], 4, today);
  example(1, "海岛旅行小程序", "active", 24000, day(-12), day(8), 12000, 2850, ["需求访谈", "路线预订", "地图与定位", "实机测试", "交付培训"], 3, today);
  example(4, "会员积分系统", "active", 16800, day(-5), day(13), 8400, 1800, ["用户研究", "会员管理", "积分兑换", "上线清单"], 1, today);
  example(0, "咖啡订阅商城", "active", 18000, day(-9), day(2), 9000, 2100, ["商品目录", "品牌首页", "订单模块", "订阅流程验收"], 3, today);
  example(5, "装备租赁平台", "quoted", 28000, day(-5), today, 0, 0, ["产品原型", "前端开发", "小程序适配"]);
  example(6, "空间预约工具", "lead", 12000, day(-1), day(1), 0, 0, ["预约排期", "到店核销"]);
  example(7, "线上展览专题", "quoted", 19600, day(-2), day(3), 0, 0, ["展览视觉", "沉浸式网页"]);
  example(1, "岛屿品牌手册", "lead", 8600, today, day(5), 0, 0, ["品牌调研", "设计规范"]);
  state.events.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  state.deals.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  return state;
}
