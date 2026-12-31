# 基础 API

状态：阶段 2 已实现，阶段 3 保留。所有响应使用 JSON，禁止缓存。认证和项目接口见 [认证与项目 API](07-api-projects.md)。

## GET /api/health

用途：Web 进程存活检查，不检查数据库。

200：`{"status":"ok","service":"opc-pilot"}`。

## GET /api/health/ready

用途：服务端连接数据库并读取已迁移的 worker_heartbeats 表；无迁移或连接失败均不视为就绪。

200：`{"status":"ready","database":"connected"}`。

503：`{"status":"unavailable","database":"unavailable"}`。

错误响应不包含连接字符串、数据库密码或底层异常。此检查验证数据库连接和当前版 Worker 基础表。

## GET /api/health/worker

登录后查询后台进程心跳。存在近期心跳返回 `200` 和 `{"status":"ready","live":false}`，其中 `live` 表示是否有真实模型 Worker。Worker 离线时返回 `503`。
