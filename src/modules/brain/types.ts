export const memoryTypes = ["project_fact", "user_preference", "constraint", "assumption", "open_question", "milestone", "historical_summary"] as const;
export const memoryLabels = {
  project_fact: "项目事实", user_preference: "偏好", constraint: "约束", assumption: "假设",
  open_question: "待解决问题", milestone: "里程碑", historical_summary: "历史摘要", approved_decision: "批准决策",
};
