export const views = {
  home: "工作台", agenda: "待办日程", clients: "客户管理", sales: "商机报价", delivery: "项目交付",
  money: "收支账本", journal: "操作记录", client: "客户详情", deal: "业务详情", report: "经营简报",
} as const;
export type View = keyof typeof views;
export type Destination = { view: View; id?: string; tab?: string };
export function route(base: string, { view, id, tab }: Destination) {
  const query = new URLSearchParams();
  if (view !== "home") query.set("view", view);
  if (id) query.set("id", id);
  if (tab) query.set("tab", tab);
  return base + (query.size ? "?" + query : "");
}
