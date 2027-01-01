# Swarm 模式与蜂群驾驶舱

独立于「标准模式」的多智能体并行攻坚模式，复刻 Antigravity Swarm 的角色分工、共享消息板、工作区隔离与可视化驾驶舱体验，同时**完全不修改、不读取 `~/.dsh/AGENTS.md`**，不影响标准模式与秘书模式。

## 组成

1. **Swarm 模式（预设 id：`swarm`）**
   - 在新建会话的模式选择器里与「标准模式」并排出现，且在新建/切换至 `swarm` 预设时自动启用团队任务板与专属 Swarm 工具。
   - 不挂载 `agent-instructions` 插件，因此不会注入 `~/.dsh/AGENTS.md`（含「秘书模式」段落也不会注入）。
   - 内置自包含的 Coordinator 规则（外加后置 `swarm:coordinator-guard` 防止全局极简规则覆盖派工）：首轮强制派工、2–4 个独立 `group` 分组、共享任务板 `write_scopes` 白名单与 `blocked_by` 依赖、共享消息板受控同行协作、`[BLOCKER]`/`[NIT]` + `VERDICT` 质检闭环、外网/密钥/隐私硬红线。
   - 技能与工具只挂载原生能力与 Swarm 专属工具（`swarm_board_post` / `swarm_board_read` / `swarm_worktree`），不挂载 `skill` / `skill-filesystem` 技能目录，避免角色规则互相冲突。

2. **共享消息板、Worktree 隔离与零 Token 看门狗**
   - **持久化共享消息板（`swarm_board_post` / `swarm_board_read`）**：按根会话落盘（`~/.dsh/storages/dsh-swarm-boards/`），支持单调递增 `#seq` 编号、多频道（`#main` / `#qa` / `#arch` 等）与 `#编号` 引用；发帖内 `@成员` / `@all` 自动直达并唤醒/冷恢复对应同伴（支持 `worker ↔ verifier` 同行直接交接，无需 Coordinator 复制转发）。
   - **可选 `git worktree` 工作区隔离（`swarm_worktree`）**：并行改代码时，Coordinator 创建独立分支与隔离工作区（`create`），worker 调用 `enter` 切换自身工作目录与写沙箱至隔离副本，验收通过后由 Coordinator 执行 `diff` / `merge` / `remove`（永不自动 `git push`；纯调研/只读任务跳过 worktree）。
   - **Host 端零 Token 停滞看门狗（Watchdog）**：Host 侧定时检测「全员空闲但仍有未完成任务且长时间静默」的停滞状态，健康时零模型消耗；触发时在共享板写入 `[stall]` 提示并唤醒 Coordinator（带冷却与上限保护，默认无需额外拉起耗 Token 的 `stall-monitor`）。
   - **模型切换与热交接协议**：通过 `list_subagent_models` 查询可用模型，派新 `subagent({ model })` 读取 `swarm_board_read({ seqs })` 并调用 `swarm_worktree({ action: 'enter' })` 无缝续跑。

3. **子角色宪法（由简报首行自动注入）**
   - Coordinator 派活时在 `prompt` 第一行声明角色：
     - `swarmRole: worker` —— 领域执行者：严守文件白名单，编码任务可 `swarm_worktree({ action: 'enter' })` 进入隔离副本，使用 `swarm_board_post` 汇报 `[done]` 与证据或横向通知同伴。
     - `swarmRole: verifier` —— 独立质检员：**工具层硬拦截** `write`/`edit`/`apply_patch` 写入非测试/非临时文件（含 worktree 内业务代码）；全量跑测试，按 `[BLOCKER]`/`[NIT]` 输出结构化清单并以 `VERDICT: PASS | PASS WITH NITS | FAIL` 明确结论。
     - `swarmRole: monitor` —— 防死锁巡检员（可选，已由 Host 零 Token Watchdog 兜底）：只读（拦截写文件），通过 `wait_agent` 定期唤醒巡检，全员完成后静默退出。
   - 所有 Swarm 子成员都会被禁用 `subagent`/`subagent_fork`（深度限制 `maxDepth: 1`），且隔离 Coordinator 提示词与 guard，不会无限递归拉人。

4. **可视化驾驶舱（自动展开右侧副页工作台 + 左侧栏 Swarm 入口）**
   - **右侧工作台跟随会话模式**。进入 Swarm 模式时自动展开当前会话的工作台。切回标准模式时，如果右栏只显示 Swarm，就收起右栏并保留标签。再次选择 Swarm 会展开原来的工作台。文件预览等其他工具正在显示时，右栏保持展开。手动折叠或关闭后，普通刷新不会强制重开。各会话独立保存状态，后台会话暂停轮询。
   - **主工作区 / 右侧副页自由切换**：工作台顶部右侧提供「转到主工作区 / 在右侧打开」按钮；主工作区提供全局多会话下拉选择器，右侧副页严格对应当前会话，两者状态独立且切换平滑。
   - **工作台四个内部子标签**：
     - **图谱 Graph**：蜂窝分组图（六边形边框即完成进度、单组 4 人对称 2×2 布局）、成员卡通小人（待机戴蓝睡帽冒 Zzz，单击看详情、双击打开成员对话）、实时消息与共享板同行蓝色弧线（含 `worker ↔ verifier` 直连与冷恢复唤醒动画）、阻塞黄色虚线箭头、Mentions 关系网络图（带通信次数底边）、顶部回放条（步进、播放、Even/Real pacing、0.5×～4× 倍速、Live 跟随），以及带 `#seq`/`#channel`/`Watchdog` 徽章与 Markdown 表格渲染的事件详情卡。
       - Live 下有进行中的任务且收发双方至少一方正在工作时，新消息的蓝色光点、脉冲与气泡最多播放 5.6 秒。任务结束或成员待机后保留静态连线。手动回放时按时间轴播放，暂停即停止连线动画。
     - **Overview**：Goal、Attention（硬异常/阻塞/写范围重叠提醒）、进度条、Threads 结果线程、**Worktrees 隔离工作区状态卡**（分支、`clean`/`dirty`、`+N commits`、`merged`/`missing`）、团队卡片。
     - **Board**：融合会话动态与持久化共享板帖子（带 `#seq`、`#channel`、`Watchdog` 标签、频道筛选栏与 Markdown 表格渲染），支持搜索、正序/倒序、点击正文 `#编号` 平滑滚动并高亮对应帖子，以及「在 Graph 中定位 ↗」。
     - **Members**：Coordinator、ACTIVE 与 STANDING BY 分组列表（含所有成员的 Token 消耗、耗时与对应 Worktree 分支状态徽章），点击成员可在右侧并排打开其独立子会话对话。
   - **多会话切换**：顶部下拉框自动跟随当前打开的 Swarm 会话，也可随时切换查看本机历史团队会话并一键「去对话」。

## 怎么用

1. 新建一个会话，在模式选择器（模型菜单附近）把模式切换为 **Swarm 模式**。
2. 直接描述你的目标即可（并行代码改造、多源资料调研或全面排雷），Coordinator 会在首轮自动拆分组任务、拉起并行成员并按需启用共享板与 worktree 隔离。
3. 点击左侧栏 **Swarm** 图标（或右侧栏 `+` → **Swarm 工作台**）打开蜂群工作台；需要大屏观察时点右上角 **转到主工作区**，需要回到对话并排看图时点 **在右侧打开**。
4. 在 **图谱 Graph** 中拖动进度条或点 ▶ 播放，或在 **Board** 按频道浏览共享板 `#seq` 协作记录。

## 边界与注意

- 不改动 `~/.dsh/AGENTS.md`，不启用/停用 Timeline 插件，不更改全局默认模式（新建会话默认仍是标准模式，除非你手动选择 Swarm 模式）。
- 共享消息板与会话日志共同作为持久化回放数据源——刷新页面或重启 DSH 后，历史回放与 `#seq` 帖子依然完整保留；老会话（无共享板/worktree）完全向后兼容。
- 工作台数据仅在可见时按会话树实时聚合，隐藏或后台时自动暂停轮询（零后台模型调用、零额外 token 开销）。
