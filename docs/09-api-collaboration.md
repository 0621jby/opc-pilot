# 协作 API

协作路由前缀为 `/api/projects/:projectId`。接口使用认证与项目接口的会话、项目角色、请求来源、限流和错误规则。[认证与项目 API](07-api-projects.md)

| 方法与路径 | 请求与结果 |
| --- | --- |
| `GET /workflows` | 返回最近工作流、任务状态、当前账号的可用执行模式及 Worker 状态 |
| `POST /workflows` | 传入 `kind`（`venture` 或 `single`）、`mode`、唯一 UUID `requestKey`。可补充 `guidance`，独立运行需指定 `task`。返回 `202` 和工作流 ID。相同项目内重放同一请求键返回原结果。 |
| `GET /workflows/:workflowId` | 按项目读取任务、审批、输入版本、输出版本、运行及调用记录 |
| `PATCH /workflows/:workflowId` | `action` 取 `pause`、`resume`、`cancel` 或 `rerun`。重跑需指定 `taskId`、当前 `revision`，可传 `feedback`。 |
| `POST /approvals/:approvalId` | `action` 取 `approve` 或 `reject`，提交当前 `lockVersion` 及完整 `artifactVersionIds`，驳回时必填 `feedback`。相同决定的重复提交幂等。 |
| `GET /brain` | 查看按项目保存的记忆、来源和修订 |
| `POST /brain` | 创建记忆。传入 `type`、`content`，可传 `confidence`。正式决策由审批事务创建。 |
| `PATCH /brain/:memoryId` | `action: "edit"` 时传 `version`、`data`、`reason`。移除时传 `action: "delete"`、`version`。 |
| `GET /artifacts` | 最新成果列表 |
| `POST /artifacts` | 手动创建成果。传入 `title`、`type`、`document`。 |
| `GET /artifacts/:artifactId` | 读取最近版本，可用 `?v=2` 指定版本，`format=md` 下载 Markdown。 |
| `PATCH /artifacts/:artifactId` | 使用 `baseVersionId` 和 `document` 追加新版本。审批任务会生成新的待批记录。 |
| `POST /artifacts/:artifactId` | 用 `versionId` 复制为独立成果，保留来源记录。 |
| `GET /knowledge?q=关键词` | 列出资料与命中的项目内片段。 |
| `POST /knowledge` | 请求体为文件字节，`X-File-Name` 为百分号编码的文件名。支持 UTF-8 TXT、Markdown 和文本 PDF，单文件上限 2 MB，PDF 60 页。 |
| `DELETE /knowledge/:documentId` | 将资料从检索中移除。已有成果保留原始引用标签。 |

`document` 包含 `summary` 以及 `sections: [{ heading, body }]`。岗位成果包含所需的固定章节，编辑时需保留这些标题。历史版本保持只读。

正式工作流的专业任务为 `prd`、`market`、`architecture`、`development` 和 `test`，`plan` 可独立调用总协调官。演示模式的 `mode` 为 `mock`。真实模式的 `mode` 为 `live`，额外要求 `confirmExternal: true` 和以美元为单位的 `budgetUsd`。服务端授权列表控制账号是否可以创建真实工作流。

工作流暂停后停止领取新任务，已领取的调用可以正常保存。取消或输入失效会使旧租约失效，迟到结果无法提交成果。已产生的模型调用记录继续保留。活动、模型用量和外部错误记录使用服务端的稳定标识与错误码。
