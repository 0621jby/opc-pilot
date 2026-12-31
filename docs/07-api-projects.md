# 认证与项目 API

认证基于 Better Auth 与 PostgreSQL 会话。Web 使用签名的 HttpOnly、SameSite=Lax Cookie，HTTPS 开启 Secure，固定有效期七天；退出撤销当前数据库会话。成功响应不暴露会话令牌。

写请求需携带匹配 `APP_URL` 的 `Origin` 并使用 `Content-Type: application/json`（无请求体的退出允许直接提交）。本地 `localhost` 与 `127.0.0.1` 的同端口均受信任。接口返回 `Cache-Control: private, no-store`。

| 方法与路径 | 请求字段 | 成功返回 |
| --- | --- | --- |
| `POST /api/auth/sign-up/email` | `name`, `email`, `password`（12–128 字符） | `200`，用户信息与会话 Cookie |
| `POST /api/auth/sign-in/email` | `email`, `password`，可选 `rememberMe` | `200`，用户信息与会话 Cookie |
| `GET /api/auth/get-session` | 会话 Cookie | `200`，用户和到期时间；无会话时为 `null` |
| `POST /api/auth/sign-out` | `{}` 或无请求体 | `200`，撤销当前会话并清除 Cookie |
| `GET /api/projects` | 可选 `status=all/active/archived`, `q`, `page` | `200`，可访问项目、总量与分页，每页 12 项 |
| `POST /api/projects` | 项目字段 | `201`，项目及初始版本 |
| `GET /api/projects/:projectId` | 会话 Cookie | `200`，项目详情及当前账号的项目角色、版本号 |
| `PATCH /api/projects/:projectId` | `{action:"update",version,data}`、`{action:"archive",version}` 或 `{action:"restore",version}` | `200`，更新后的项目 |
| `DELETE /api/projects/:projectId` | `{confirmation,version}`，`confirmation` 必须精确等于当前项目名称 | `200`，`{"deleted":true}` |
| `GET /api/dashboard` | 会话 Cookie | `200`，可访问项目范围内的计数、进度与最新活动 |

项目字段：`name` 和 `goal` 必填；支持 `description`、`targetUsers`、`techPreferences`、`budgetConstraint`、`timeConstraint`。禁止提交工作区归属、用户身份、演示标识或状态作为普通项目字段。

项目所有者可读写和删除，编辑者可修改及归档/恢复，只读成员仅可查看。没有项目成员授权的账号返回 `404`；只拥有工作区角色不能访问该工作区的任意项目。删除保留历史，取消未结束的工作并使待处理审批失效。

业务错误返回 `{ "error": { "code": "...", "message": "..." } }`。常见状态：`400` 输入或确认错误，`401` 会话无效，`403` 权限/来源错误，`404` 项目不存在或无权查看，`409` 版本冲突或状态不允许，`413` 请求过大，`415` 请求类型不支持，`429` 达到本阶段限流。项目写入使用 PostgreSQL 原子版本检查；冲突时需重新读取最新版本。认证库自身的校验错误采用其标准错误响应。
