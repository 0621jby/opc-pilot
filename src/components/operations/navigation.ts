export const views = {
  assistant: "AI 助手",
  home: "工作台", agenda: "待办日程", clients: "客户管理", sales: "商机报价", delivery: "项目交付",
  money: "收支账本", journal: "操作记录", client: "客户详情", deal: "业务详情", report: "经营简报",
} as const;
export type View = keyof typeof views;
export type Destination = {
  view: View; id?: string; tab?: string;
  range?: string; flow?: "receipt" | "cost"; customer?: string; project?: string; stage?: string;
};
export function route(base: string, { view, id, tab, range, flow, customer, project, stage }: Destination) {
  const query = new URLSearchParams();
  if (view !== "home") query.set("view", view);
  if (id) query.set("id", id);
  if (tab) query.set("tab", tab);
  if (range) query.set("range", range);
  if (flow) query.set("flow", flow);
  if (customer) query.set("customer", customer);
  if (project) query.set("project", project);
  if (stage) query.set("stage", stage);
  return base + (query.size ? "?" + query : "");
}
