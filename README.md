# @local/dsh-swarm

DeepSeek Harness（DSH）的独立 **Swarm 模式** 插件：内置多智能体并行编排、持久化共享消息板、`git worktree` 工作区隔离、Host 零 Token 防死锁看门狗、重启恢复接续守卫、质检硬门控，以及 Antigravity 风格的可视化多智能体驾驶舱。

## 界面预览

![Swarm Hive 蜂窝图谱与回放](./screenshots/hive-workbench.png)

| 持久化共享消息板（`#seq` / `#channel` / Markdown 核验表） | 总览、Worktrees 隔离与成员实时状态 |
| :---: | :---: |
| ![持久化共享消息板](./screenshots/board-view.png) | ![总览、Worktrees 隔离与成员状态](./screenshots/overview-members.png) |

## 适配版本

- **已实测通过**：DeepSeek Harness Desktop **`0.4.0-rc.2`**
- **最低要求**：`dsh >= 0.4.0-rc.1`
- **零外部运行时依赖**：仅使用 Node.js 内置模块与 DSH 官方客户端/服务端插件接口，不读取也不污染全局 `~/.dsh/AGENTS.md`。

## v2.0.1 更新

- **侧栏跟随模式切换**。从 Swarm 切回标准模式时，如果右栏只显示 Swarm，右栏会自动收起并保留标签。文件预览等其他可见工具保持展开。
- **空闲时连线静止**。Hive 和 Mentions 保留历史通信路径。实时消息动效最多持续 5.6 秒，任务结束或通信双方待机后停止。手动回放仍可播放和暂停。
- **Hive 依赖箭头**。调整黄色虚线的端点和弧度，让相邻分组间的箭头更清晰，跨组连线绕开中心协调者。

## 功能亮点

- **Turn-1 强制并行派工 + 多分组蜂窝**：Coordinator 预设内置首轮强制派工规则（覆盖多源调研、编码、排障、测试与验收）与后置 `[60] swarm:coordinator-guard` 守卫（位于 `ponytail` 之后），要求按并行维度拆分 2～4 个独立 `group:` 泳道，避免退回单兵模式。
- **持久化共享消息板（`swarm_board_post` / `swarm_board_read`）**：每个 Swarm 会话独立持久化 JSONL 共享板，支持单调 `#seq` 编号、`#channel` 频道过滤、`#seq` 帖子引用（自动拦截 GitHub PR 大号误匹配），以及 `@<成员名>` / `@coordinator` / `@all` 点对点自动送达与冷恢复唤醒。
- **仓库外 Git Worktree 隔离（`swarm_worktree`）**：Coordinator 按需创建/查看 diff/合并/清理独立工作树（存放于 `~/.dsh/storages/dsh-swarm-worktrees/`，绝不执行 `git push`）；并发编码 worker 通过 `enter` 切入独立 `cwd` 与写边界，互不踩踏。
- **Host 侧零 Token 停滞看门狗（Watchdog）**：仅追踪本周期真实活跃过的 Swarm 会话（绝不误唤醒历史/冷打开会话）；当全队静默且仍有可执行未完成任务时，自动向共享板发 `[stall]` 帖并唤醒 Coordinator，健康运行时零 LLM Token 消耗。
- **重启恢复接续守卫（`[62] swarm:resume-recovery`）**：DSH 重启中断运行中的子代理后，在用户继续会话时自动列出所有被中断/未完成的 `[inactive]` 子成员及任务，指引 Coordinator 一键并行冷恢复，恢复后自动清空提示。
- **质检员硬门控与分级裁决闭环**：`tools/pre-execute` 硬拦截 `verifier` 修改业务代码（含 `apply_patch` `*** Move to:` 与工作区外逃逸），放行工作区内测试文件、QA 报告目录（`qa/`、`*-qa/*.md`）与 `$TMPDIR`；强制 `[BLOCKER]` / `[NIT]` 分级与 `VERDICT: PASS | PASS WITH NITS | FAIL` 明确收口。
- **1 对 1 多会话右侧工作台与可视化视图**：切到 Swarm 模式时自动为当前会话展开独立右侧 **Swarm** 工作台（支持多会话并发隔离，也可一键切入主工作区），内置 **Graph**（Hive 蜂窝图 + Mentions 点对点网络 + 时间轴回放）、**总览**（含 Worktrees 状态）、**消息板**（频道筛选 + 点击 `#seq` 跳转高亮）与 **成员**（实时 Token、耗时、角色与 Worktree 标签）。

## 直接安装到 DSH

### 方式一（推荐）：直接安装 Release 压缩包

在 DeepSeek Harness 中通过插件管理器（`plugin_manager` 的 `install_bundle`）直接安装 GitHub Release 的 `.tgz` 资产链接：

```text
https://github.com/silentstorm-cj/dsh-swarm/releases/download/v2.0.1/dsh-swarm-2.0.1.tgz
```

也可以[下载 dsh-swarm-2.0.1.tgz](https://github.com/silentstorm-cj/dsh-swarm/releases/download/v2.0.1/dsh-swarm-2.0.1.tgz)，再向 `install_bundle` 传入本地文件路径。

> **重要**：安装或升级完成后，请**完全退出并重新打开 `DeepSeek Harness.app`**，以加载新的 Bundle 补丁（`cordis.patch.yml`）与 Host 插件模块。重启后新建或切换会话预设为 **Swarm 模式** 即可使用。

### 方式二：开发者源码链接安装

```bash
git clone https://github.com/silentstorm-cj/dsh-swarm.git
cd dsh-swarm
node scripts/build.mjs
node scripts/test-unit.mjs
```

然后通过 DSH `plugin_manager` 安装本地目录或使用 `pnpm link` / `link:<绝对路径>` 挂入 `~/.dsh/profiles/desktop`，完全重启 `DeepSeek Harness.app` 生效。

## 目录结构

- `package.json` / `cordis.patch.yml`：Bundle 清单、`swarm` 预设声明（不含 `agent-instructions`）与 `@local/dsh-swarm/swarm-tools` 挂载。
- `plugin-host.mjs` + `roles.js`：Host 端角色注入、子代理 `deployment:persona-prefix` 覆盖、`swarm:coordinator-guard` / `swarm:resume-recovery` 守卫、verifier 写保护硬门控、零 Token Watchdog 与本地 HTTP 接口。
- `swarm-board.mjs` / `swarm-worktree.mjs` / `swarm-tools.mjs`：持久化共享消息板、`git worktree` 管理器与 Swarm 专属工具集。
- `host-data.mjs`：聚合会话日志、共享板与 worktree 状态，生成驾驶舱快照。
- `src-client/` + `scripts/build.mjs`：纯 CJS 前端组件源与零依赖打包脚本（产出 `client.js`）。
- `scripts/test-unit.mjs` 运行侧栏、Graph 动效、Host、角色、共享板、Worktree、Watchdog 与恢复守卫的回归测试。
- `scripts/pack-release.mjs`：零依赖打包脚本，产出符合 DSH `install_bundle` 规范的 `dist/dsh-swarm-<version>.tgz`。

## 本地开发与发版打包

```bash
node scripts/build.mjs
node --check client.js
node scripts/test-unit.mjs
node scripts/pack-release.mjs
```

详见 [docs/DETAIL.md](./docs/DETAIL.md)。
