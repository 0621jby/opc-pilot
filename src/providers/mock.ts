import { requiredSections, definitions } from "../modules/agents/registry";
import type { AgentInput, AgentOutput, DeliverableType } from "../modules/agents/contracts";
import { standardPlan } from "../modules/workflows/plan";
import type { Provider } from "./types";

function content(input: AgentInput, type: DeliverableType): string[] {
  const goal = input.goal.slice(0, 650);
  const brief = (input.sources.find((source) => source.id === "brief")?.excerpt ?? "").split("\n").slice(0, 6).join("\n").slice(0, 1400);
  switch (type) {
    case "workflow_plan": return [
      "围绕「" + input.projectName + "」制定工作计划：\n" + goal + "\n交付以产品、市场、架构、开发和测试文档为主。",
      "PRD → 市场研究 → 技术设计，三个阶段等待人工审批。架构获批后并行编写开发和测试计划，最后汇总路线图。",
    ];
    case "prd": return [
      "项目目标：" + goal + "\n" + brief + "\n以项目简报中描述的用户为首轮访谈对象。",
      "P0：用户明确目标并提交主要输入 → 系统保存并校验 → 用户查看可复查结果。需求应围绕「" + input.projectName + "」的主场景，并覆盖首次进入和失败后的继续操作。\nP1：批量处理、外部集成和定制选项。",
      "MVP 交付一个可以从创建到结果查看的完整主流程。验收：刷新后结果一致；无权用户不能读取；失败时保留输入并展示重试入口。延期到下一版：高级自动化、计费和扩展市场。",
    ];
    case "market_report": return [
      "围绕「" + input.projectName + "」验证用户解决问题的频率、已有替代方案以及切换成本。优先验证用户是否愿意为可重复的结果投入时间。",
      "当前证据来自项目简报与本次任务提供的项目材料。对外市场规模、定价、竞品与用户数量仍需验证，本次岗位没有外部检索。",
      "假设：至少一类目标用户会每周遇到该问题。访谈 5 位潜在用户，记录现有流程、耗时和放弃原因；邀请其中 2 位试用原型，观察是否独立完成主流程。基于记录再定价或缩小范围。",
    ];
    case "architecture": return [
      "为「" + input.projectName + "」先部署模块化 Web 服务和 PostgreSQL。按用户界面、领域逻辑、持久化分层；长任务以 Worker 处理。按简报的技术偏好复核选型。",
      "所有写入校验用户权限和输入。项目资料按 project_id 隔离，外部密钥位于服务端。核心写入事务化，事件和成果保留状态及版本。",
      "先验证项目主流程，再扩展异步任务和管理界面。为数据库、API 和 Worker 各制定可验证接口及回滚策略。",
    ];
    case "database_design": return [
      "核心实体：用户、项目、业务条目、版本和活动事件。项目拥有多个业务条目，每条目保留版本关联与更新时间。",
      "外键和项目范围键约束关联。为项目状态和更新时间建立组合索引。删除先取消未完成任务并保留审计记录。",
    ];
    case "api_specification": return [
      "GET /projects/:id 获取已授权项目；POST /projects/:id/items 创建输入条目；GET /projects/:id/items/:itemId 查看状态和结果。请求字段按获批 PRD 细化。",
      "统一服务端认证，校验项目归属。错误使用稳定的 400/401/404/409/429/503 状态码和可读提示。敏感写入要求明确确认。",
    ];
    case "development_plan": return [
      "先完成数据库迁移和鉴权，再按「" + input.projectName + "」主路径交付 API、页面和持久化。每阶段先通过测试再扩展。",
      "阶段 1：项目与数据操作；阶段 2：任务、结果和状态；阶段 3：安全、失败恢复与发布准备。入口处提供加载、错误和空状态。",
    ];
    case "task_breakdown": return [
      "DEV-1 数据模型与隔离测试。DEV-2 主流程接口（依赖 DEV-1）。DEV-3 项目详情和提交表单（依赖 DEV-2）。DEV-4 端到端和发布脚本（依赖 DEV-3）。",
      "任务完成须有改动说明、自动化验证和复现步骤；不可用的集成单独记录。",
    ];
    case "test_plan": return [
      "覆盖首轮主路径、保存后刷新、未授权访问、错误提示、非法输入与重试。按已获批需求补充具体数据边界。",
      "CASE-01：合法提交后刷新，结果与保存版本一致。CASE-02：使用其他项目账号访问，返回 404 且无数据。CASE-03：故意触发生产任务失败，保留已完成成果并可重试。这些用例待执行。",
    ];
    case "roadmap": return [
      "已整理产品需求、市场验证、架构与接口、开发分解和测试计划。市场假设和测试用例需要实践验证。",
      "里程碑 1：用户访谈及主流程原型。里程碑 2：按开发分解完成核心实现。里程碑 3：运行测试并准备发布。负责人核对约束及验收后安排优先级。",
    ];
    case "marketing_plan": return ["访谈目标用户并验证主要使用场景。", "选两个低成本渠道测试触达和转化。"];
  }
}

export const mockProvider: Provider = {
  name: "mock", model: "opc-demo-v1",
  async generate({ input, signal }) {
    signal.throwIfAborted();
    const role = definitions[input.key];
    const sourceIds = input.sources.slice(0, 8).map((source) => source.id);
    const data: AgentOutput = {
      agent_id: input.agentId, task_id: input.taskId, status: "completed",
      summary: "演示生成 · " + input.projectName + " · " + role.title + (input.feedback ? "（已纳入修改意见）" : ""),
      deliverables: role.outputs.map((type) => {
        const bodies = content(input, type);
        return {
          type,
          title: input.projectName + " · " + role.title + (role.outputs.length > 1 ? " / " + requiredSections[type][0] : ""),
          sections: requiredSections[type].map((heading, index) => ({
            heading,
            body: bodies[index] + (index === 0 && input.feedback ? "\n本次修改意见：" + input.feedback.slice(0, 600) : ""),
          })),
          source_ids: sourceIds,
        };
      }),
      facts: input.sources.some((source) => source.id === "brief" && source.excerpt.includes(input.goal.slice(0, 450))) ? [{ claim: input.goal.slice(0, 450), source_id: "brief" }] : [],
      assumptions: ["演示内容用于验证协作流程，具体需求与实施选择待项目负责人确认。"],
      open_questions: ["目标用户最常遇到的场景是否已验证？"],
      risks: ["早期假设可能改变交付范围。"],
      requires_approval: role.approval,
      plan: input.key === "plan" ? standardPlan.map((node) => ({ ...node, instruction: "为「" + input.projectName + "」" + node.instruction })) : [],
    };
    return { text: JSON.stringify(data), requestId: null, usage: { inputTokens: null, outputTokens: null } };
  },
};
