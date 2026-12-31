# V1.1 本地代码工作台

在 OPC Pilot 目录打开 PowerShell。首次安装依赖使用 `pnpm install --frozen-lockfile`。保持下方两个终端打开。

```powershell
pnpm db:local
```

```powershell
pnpm workbench:start
```

本地启动命令会应用开发数据库迁移，并启动已构建的 Web 和后台执行服务。首次启动会自动构建，以后的启动复用构建产物。拉取新版或修改页面后，先停止工作台并运行 `pnpm build`，再启动。默认入口是 [AI 软件工厂](http://127.0.0.1:3000/factory)。登录 OPC Pilot 后，从主导航进入软件工厂。项目概览和项目导航也有代码工作台入口。

在「环境状态」选「重新检查」，可以检查 Web、数据库、后台执行服务和专用 Codex 登录文件。在 OPC Pilot 的 PowerShell 运行 `pnpm workbench:check` 还能核对本机 Git、已安装的 CLI 版本和 ChatGPT 登录状态。启动命令会复用已有的 `.local/factory-codex-auth`。首次授权时运行 `pnpm workbench:login`，浏览器回调遇到问题可加 `--device`。`pnpm workbench:start --demo` 可用于没有可用 Codex 登录的演示环境。

## 开始任务

1. 从软件工厂选择进行中的项目。首次试用可以复制「用样例体验」中的命令，在 OPC Pilot 的 PowerShell 执行。终端会给出「订单优惠助手」的链接。样例有预置的开发计划、架构审批和 Git 仓库，进入后点击「填入示范任务」。
2. 对自己的项目，先批准技术方案并等待生成开发计划。展开工作台的「授权本地仓库」，复制命令，在 OPC Pilot 的终端中运行。此命令会提示输入仓库根目录和已提交的 Node 测试文件。刷新浏览器即可选择绑定好的仓库。
3. 核对开发计划、架构审批、仓库提交和测试文件。填写任务名称及完成条件，确认后启动。页面会定期刷新进度。需要停止时使用暂停或中断，等任务安全停止后再恢复。
4. 在任务详情阅读 Git Diff 和测试报告。如果测试失败，可查看输出，并在「生成下一版」填写修改要求。测试通过后审批当前候选，然后下载补丁。生成下一版会使上一版的审批和下载资格失效。下载响应的 `X-OPC-Base-Commit` 标识基础提交。

## 本机执行路径

浏览器访问本机 Next.js。后台 Worker 直接启动专用登录对应的本机 `codex.exe`。Codex 命令访问授权提交的隔离副本。项目仓库、候选快照、测试、Git Diff、审批和补丁都由本机系统保存和处理。该链路没有远程 Codex 工作区。专用 ChatGPT 登录用于模型请求，相关任务和代码上下文可能随请求发送给模型服务。

当前真实执行使用经过验证的 Windows MXC 和固定 CLI 版本。支持可由 Node 24 内置测试工具在无网络、只读环境执行的测试入口。带依赖安装、任意测试命令、子模块、链接或二进制改动的仓库不在当前范围内。代码任务基于已提交的快照，源仓库的未提交改动会原样保留。

## 手动配置

已有自己的 Web 和 Worker 启动方式时，可用 [.env.example](../../.env.example) 中的配置。默认 `OPC_FACTORY_MODE=off`。本地启动命令将配置传给两个服务，绑定信息保存在 `.local/workbench/repositories.json`。

1. 通过 `OPC_FACTORY_REPOSITORIES` 指定项目 ID、仓库路径、显示名称和测试入口。源仓库和执行目录应当分开。Web 与 Worker 使用相同配置。
2. 将真实模式设为 `codex`，同时配置 `OPC_FACTORY_CODEX_EXE`、`OPC_FACTORY_CODEX_VERSION`、`OPC_FACTORY_CODEX_HOME` 和 `OPC_FACTORY_CODEX_USER_IDS`。让 Web 监听本机地址。
3. 需要手动登录时使用专用目录。下面的命令读取已安装的 Windows 桌面版 CLI 路径。登录后的文件由本机操作者保管。

   ```powershell
   $env:CODEX_HOME = Join-Path (Get-Location).Path '.local\factory-codex-auth'
   New-Item -ItemType Directory -Path $env:CODEX_HOME -Force | Out-Null
   $factoryPackage = Get-AppxPackage -Name OpenAI.Codex | Select-Object -First 1
   $factoryCli = Join-Path $factoryPackage.InstallLocation 'app\resources\codex.exe'
   & $factoryCli --version
   & $factoryCli -c 'cli_auth_credentials_store=file' login
   ```

   等终端显示登录成功，再用 `& $factoryCli -c 'cli_auth_credentials_store=file' login status` 确认专用登录。浏览器回调不成功时，在账号安全设置启用设备码登录，再用 `login --device-auth`。

后台工作状态无法确认时会显示「需要检查执行状态」。确认旧进程已退出后，可以从开发计划创建新任务。

`pnpm verify` 验证默认模式和浏览器流。设置 `OPC_FACTORY_VERIFY_CLI_EXE` 和 `OPC_FACTORY_VERIFY_CLI_VERSION` 后，`pnpm test:factory` 额外验证真实 Windows 隔离及只读测试，无需登录。`pnpm test:factory:live` 需要专用登录，用新增的本地临时库与独立样例仓库运行真实 Codex 流程，可能消耗账户用量。Windows 支持与命令语义参阅 [官方 Windows 隔离说明](https://learn.chatgpt.com/docs/windows/windows-sandbox) 与 [Codex 非交互模式](https://learn.chatgpt.com/docs/non-interactive-mode)。

2026-11-17 使用 Codex CLI `0.169.0-alpha.11.1` 在 Windows 实机通过 `pnpm test:factory:live`。Codex 将样例 `value.mjs` 的导出值从 `1` 改为 `2`，对冻结候选运行的 1 项 Node 测试通过。验收还校验了补丁审批门禁、获批后导出的内容，以及样例源仓库的提交与未提交文件。

同日通过 `pnpm test:factory:tryout`。Chrome 从软件工厂创建订单折扣任务，本机 Worker 调用已授权的本机 Codex。在独立副本中修改金额计算和测试文件，冻结候选的 5 项测试全部通过。浏览器审批并下载了与所审版本一致的补丁，源仓库的提交、文件和 Git 状态均通过完整性校验。原有 64 项回归与 11 项工作台自动化测试通过。

项目 API 使用原有登录和项目权限校验：`GET/POST /api/projects/{projectId}/code-tasks` 分别查询工作台（`?repo=` 预览提交）与授权任务；`GET/PATCH /api/projects/{projectId}/code-tasks/{taskId}` 分别查询状态（`?v=` 候选、`?after=` 事件游标）及控制、审查。补丁由详情端点的 `?patch={candidateId}` 返回并再次校验当前审批。
