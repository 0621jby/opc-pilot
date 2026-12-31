import { taskKeys, type PlanNode, type TaskKey } from "../agents/contracts";

const required: Omit<Record<TaskKey, readonly TaskKey[]>, "plan"> = {
  prd: [], market: ["prd"], architecture: ["market"],
  development: ["architecture"], test: ["architecture"], roadmap: ["development", "test"],
};
export const standardPlan: PlanNode[] = taskKeys.filter((key) => key !== "plan").map((key) => ({
  key,
  instruction: {
    prd: "明确项目目标、核心用户流程、MVP 优先级与验收标准。",
    market: "依据获批需求和项目资料，提出需求假设与验证计划。",
    architecture: "依据已批准的需求与市场报告设计架构、数据模型和接口。",
    development: "把获批设计拆解为可实施任务并明确依赖和完成条件。",
    test: "设计覆盖需求、访问隔离及失败恢复的测试用例。",
    roadmap: "汇总已生成成果、未验证事项和交付里程碑。",
  }[key],
  depends_on: [...required[key]],
}));

export function validatePlan(nodes: PlanNode[]): PlanNode[] {
  const map = new Map(nodes.map((node) => [node.key, node]));
  if (nodes.length !== 6 || map.has("plan") || map.size !== 6) throw new Error("任务计划必须包含六个不同的标准节点。");
  for (const key of Object.keys(required) as (keyof typeof required)[]) {
    const node = map.get(key);
    if (!node || !node.instruction.trim() || !required[key].every((dep) => node.depends_on.includes(dep))) {
      throw new Error("任务计划缺少必需节点或审批前置依赖。");
    }
    if (new Set(node.depends_on).size !== node.depends_on.length || node.depends_on.some((dep) => !map.has(dep))) {
      throw new Error("任务计划的依赖重复或不存在。");
    }
    if (key === "prd" && node.depends_on.length) throw new Error("PRD 必须是首个专业任务。");
  }
  const visited = new Set<TaskKey>();
  const visiting = new Set<TaskKey>();
  const sorted: PlanNode[] = [];
  function visit(key: TaskKey) {
    if (visiting.has(key)) throw new Error("任务计划包含循环依赖。");
    if (visited.has(key)) return;
    visiting.add(key);
    const node = map.get(key)!;
    for (const upstream of node.depends_on) visit(upstream);
    visiting.delete(key);
    visited.add(key);
    sorted.push(node);
  }
  for (const { key } of nodes) visit(key);
  return sorted;
}
