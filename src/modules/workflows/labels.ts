export const workflowStatusLabels: Record<string, string> = {
  pending: "排队中", running: "执行中", waiting_approval: "待人工处理", paused: "已暂停", completed: "已完成",
  failed: "需要处理", cancelled: "已取消",
};
export const taskStatusLabels: Record<string, string> = {
  pending: "排队中", running: "执行中", waiting_approval: "待审批", approved: "已批准", rejected: "已驳回", completed: "已完成",
  failed: "执行失败", cancelled: "已取消", succeeded: "成功", interrupted: "已中断", superseded: "已失效",
};
export const approvalStatusLabels: Record<string, string> = {
  pending: "待审批", approved: "已批准", rejected: "已驳回", superseded: "已失效",
};
export const taskErrors: Record<string, string> = {
  BUDGET_EXCEEDED: "剩余额度不足以预留下一次调用。请评估额度后创建新的工作流。",
  PROVIDER_CONFIG_CHANGED: "当前模型或计价参数与工作流不同。请恢复原配置后重跑。",
  PROVIDER_TIMEOUT: "模型响应超时。", PROVIDER_NETWORK: "无法连接模型服务。",
  PROVIDER_UNAVAILABLE: "模型服务暂不可用。", PROVIDER_RATE_LIMIT: "模型服务暂时限流。",
  PROVIDER_AUTH: "模型密钥无效或没有访问权限。", PROVIDER_REQUEST: "模型不接受请求，请核对模型配置。",
  LIVE_PERMISSION_REVOKED: "启动此工作流的账号已失去真实模型调用权限。",
  CALL_LIMIT: "此工作流达到 42 次真实模型调用上限。",
  PROVIDER_RESPONSE: "无法读取模型响应。", PROVIDER_REFUSAL: "模型拒绝执行此请求。",
  PROVIDER_INCOMPLETE: "模型响应未完成。", PROMPT_UNAVAILABLE: "缺少此岗位的提示词版本。",
  OUTPUT_INVALID: "模型输出未通过结构、来源或章节校验。",
  LEASE_EXPIRED: "后台执行中断，旧执行的结果已隔离。", INTERRUPTED: "后台执行中断。",
  TASK_INVALIDATED: "任务被取消或输入已变化。", INPUTS_STALE: "上游成果或项目记忆已变化，查看最新输入后重跑。",
  RETRY_LIMIT: "达到自动重试上限。", INPUT_TOO_LARGE: "项目上下文超出输入上限。",
  EXECUTION_ERROR: "后台执行遇到临时错误。",
};
export const taskErrorMessage = (code: string) => taskErrors[code] ?? "任务未完成，请查看运行记录后重试。";
