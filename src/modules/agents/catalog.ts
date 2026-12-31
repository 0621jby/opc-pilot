export const agentCatalog = [
  { id: "ceo", name: "总协调官", role: "任务规划与成果汇总", capabilities: ["planning", "summary"] },
  { id: "product_manager", name: "产品经理", role: "需求澄清与 PRD", capabilities: ["requirements", "prd"] },
  { id: "market_researcher", name: "市场研究员", role: "市场假设与来源研究", capabilities: ["research"] },
  { id: "architect", name: "技术架构师", role: "系统、数据库与 API 设计", capabilities: ["architecture"] },
  { id: "developer", name: "开发工程师", role: "开发计划与任务拆解", capabilities: ["development_planning"] },
  { id: "tester", name: "测试工程师", role: "测试计划与需求覆盖", capabilities: ["test_planning"] },
] as const;
