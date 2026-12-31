# Codex 集成决策

建议 V1.1 首选 **Codex CLI `exec --json`**。采用独立本机进程执行一次有边界的代码任务。人工授权发生在运行前，人工审查发生在候选测试后。这个流程只依赖启动、事件、停止和会话续接，适合现有项目的 PostgreSQL Worker。

官方文档核对于 2026-11-16（Asia/Shanghai）。本机 `codex.exe --version` 显示 `0.169.0-alpha.11.1`，来自已安装的 Codex 桌面程序。帮助输出确认 `exec`、`exec resume`、JSONL 选项、工作目录选项以及 `app-server`。帮助命令在本次受限环境出现临时 PATH 别名权限提示，仍返回帮助和版本。这里验证的是本机存在命令入口，实际模型调用、原生隔离及可分发稳定版本留待受控试跑。未发现 Docker 命令，也未发现可用的 WSL Linux 环境。

## 三种方式

| 方式 | 官方提供的能力 | 当前项目判断 |
| --- | --- | --- |
| Codex CLI `exec` | 非交互任务，`--json` 把线程、轮次和条目事件写到 stdout，`exec resume <SESSION_ID>` 可继续指定会话。可配合外部进程监管做停止、超时与日志归档。 [非交互模式](https://learn.chatgpt.com/docs/non-interactive-mode) | 现有 Worker 能接入受控进程，应用已有状态和审批。解析 JSONL 及监管进程树是所需额外工作。首版无需实时处理 Codex 的权限升级。 |
| Codex SDK | `@openai/codex-sdk` 面向 Node.js 调用，提供创建、继续或恢复线程，并支持程序化接收运行事件。 [Codex SDK](https://learn.chatgpt.com/docs/codex-sdk) · [OpenAI 集成指南](https://developers.openai.com/blog/codex-as-a-platform) | TypeScript 技术栈匹配，可减少程序化调用和会话管理的样板代码。主要工作仍是 Windows 进程回收、隔离和 Git/测试证据。首版直接使用本机已找到的 CLI 能力，固定版本、掌握进程与退出状态，减少一个依赖。 |
| Codex App Server | 本机 stdio 使用换行分隔的 JSON-RPC 消息。`initialize` 后发送 `initialized`，用 `thread/start`、`thread/resume`、`turn/start`、`turn/interrupt` 维持会话，接收轮次和条目通知以及审批请求。文档提供按当前二进制生成协议绑定的工具。 [App Server](https://learn.chatgpt.com/docs/app-server) | 适合工作期间的多轮交互、持久在线程和逐工具审批。OPC Pilot 当前已有会话、工单和产物审批，首版引入双向 RPC 会额外增加请求分派、审批答复、协议版本与重连对账。出现要求不停掉任务即可追加指令，或必须批准单次工具调用时，再切换。 |

## CLI 接入约定

- 固定明确的稳定 Codex 版本及可执行文件来源。在启动与恢复时使用相同可验证的工作目录、权限策略及任务会话范围，通过参数数组与受控标准输入传递命令和任务文本。解析 `thread.started` 保存确切会话 ID。`turn.completed` 与退出码进入运行证据，Git 和测试服务再生成候选。遇到未知事件保留有限诊断，超限或不完整输出进入明确错误状态。 [CLI JSONL 事件与会话恢复](https://learn.chatgpt.com/docs/non-interactive-mode)
- 续跑仅使用当前项目和任务自己的会话 ID。停止先持久化请求，再由受控执行宿主终止并核验整个进程树。`exec resume` 在已停止的任务上下文开启下一次尝试。异常断开后由 OPC Pilot 用持久化事件和进程状态对账，已丢失的流式输出标为缺失。 [CLI 会话恢复](https://learn.chatgpt.com/docs/non-interactive-mode#resume-a-non-interactive-session)
- Windows 优先验证官方推荐的原生 MXC 和以 `:minimal` 开始的命名权限策略。策略明确授予必要的系统运行时、当前任务目录和专用临时目录，禁用任意命令出网，运行时提升审批设为 `never`。命名权限策略需独立配置，旧 `--sandbox` 选项或 `sandbox_mode` 可覆盖它。用准备好的文件、网络和进程夹具实测启动、续跑以及测试子进程均服从同一边界。若无法证明，继续只开放模拟执行。 [Windows 隔离](https://learn.chatgpt.com/docs/windows/windows-sandbox) · [权限配置](https://learn.chatgpt.com/docs/permissions) · [审批与安全](https://learn.chatgpt.com/docs/agent-approvals-security)
- 运行器凭证与 V1 Responses Key 分开。模型访问使用经用户授权的身份和预算，托管运行目录和日志禁止访问个人的 Codex 配置或保存的会话。首版产品审批绑定候选代码，产品内的批准不会扩大 Codex 进程权限。 [非交互认证与凭证管理](https://learn.chatgpt.com/docs/non-interactive-mode#authenticate-in-automation)

## 统一接口草图

项目 API 先校验会话和项目权限，传入受信任的项目、任务和运行标识。下列为 OPC Pilot 可替换接口的草图，类型随下一阶段落地。持久化查询和代码证据可由各引擎共用。

```ts
interface CodeExecutionProvider {
  createTask(input: AuthorizedCodeTaskInput): Promise<CodeTask>
  start(task: TaskRef, idempotencyKey: string): Promise<CodeRun>
  getEvents(run: RunRef, after?: EventCursor): Promise<CodeEventPage>
  interrupt(run: RunRef, idempotencyKey: string): Promise<CodeRun>
  resume(run: RunRef, idempotencyKey: string): Promise<CodeRun>
  getModifiedFiles(candidate: CandidateRef): Promise<ChangedFile[]>
  getDiff(candidate: CandidateRef): Promise<DiffEvidence>
  getTestResults(candidate: CandidateRef): Promise<TestEvidence>
  saveLogs(run: RunRef, entries: readonly SanitizedLogEntry[]): Promise<EventCursor>
}
```

- `TaskRef`、`RunRef`、`CandidateRef` 均带 `projectId`。`start` 和 `resume` 返回已登记的新尝试，执行由 Worker 领取。`interrupt` 可以返回已登记停止请求的状态，停止完成由终态事件确认。
- `getEvents` 以 OPC Pilot 持久化的单调序号分页，支持页面刷新。`saveLogs` 由可信采集器调用，执行脱敏、大小限制及去重。适配器可有不同的原始事件，上层仅读取规范化事件和可信证据。
- SDK 或 App Server 后续替换时保留任务、审查、测试和历史数据，按引擎版本存会话 ID。App Server 可查询线程状态和历史，事件持久化及重连对账责任仍在应用。 [App Server 线程生命周期](https://learn.chatgpt.com/docs/app-server)
