# dsh-btw 设计文档（SDD）

> 状态：v1（2026-08-19）
> 作者：huangzebin（with ZCode）
> 目标：为 DeepSeek Harness (dsh) 提供 Claude Code `/btw` 等价的斜杠命令插件。

## 1. 背景与调研结论

### 1.1 Claude Code 的 /btw 是什么

官方命令表中 `/btw <question>` 的定位：**侧边提问，不污染主上下文**。
用户在任务进行中临时问一个与当前任务相关的问题，得到回答后继续；
该问答不写入主对话历史，不消耗主上下文 token，不影响 prefix cache。

### 1.2 dsh（DeepSeek Harness）现状

- dsh = DeepSeek AI 2026-08-13 发布的开源 agent harness（MIT，TS monorepo，
  `npx @deepseek-ai/dsh`，理念 "Everything is a plugin"，基于 Cordis 插件框架）。
- **全仓库（master@12,404 commits）对 `btw` 零匹配** → dsh 目前没有该命令。
- dsh 的架构不要求改源码即可新增命令：
  - `ctx.commands.register(definition)`：插件自注册斜杠命令，命令在
    "human-only command plane" 直接执行，输入输出**默认不进模型历史**、零 token；
  - `ctx.subagents.start(provider, request)`：one-shot 子代理，拥有独立 session，
    运行结束 `dispose()`，对主会话零影响；
  - `fork` provider：子代理 seed 主会话的 completed-turn 前缀（孩子看得见主对话，
    主对话看不见孩子）；`spawn` provider：完全隔离。
- 两者组合即可在**纯外部插件**中实现 /btw 全部语义 → 无需 fork dsh 主仓库。

### 1.3 "官方插件库"调研

dsh 没有中心化插件 registry/审核流。生态分发路径：
1. npm 包：声明 `dsh.bundle`，用户 `dsh plugin --profile <name> add <pkg>`；
2. GitHub 仓库打 **`dsh-plugin` topic**（官方 README 明示的可发现性机制，
   dsh.deepseek404.com、dsh-hub.cc 等社区目录按该 topic 收录）；
3. 也可 `dsh plugin add github:<owner>/<repo>`（需 `prepare` 构建 + 用户 allowBuilds，
   或直接发布预构建产物到 npm 规避）。

结论：**发布 npm 包 + GitHub 仓库打 dsh-plugin topic** 即"上传到官方插件库"
在当前生态下的标准等价物。

## 2. 需求

| # | 需求 | 验收 |
|---|------|------|
| R1 | `/btw <question>` 斜杠命令，回答直接渲染在 UI | Web/TUI 输入 `/btw ...` 返回答案文本 |
| R2 | 问答不进入主会话模型上下文 | 主 session log 无新 user/assistant 消息；仅 log-only 的 command/run、command/done |
| R3 | 回答能感知当前会话上下文（贴近 Claude Code 行为） | 默认 fork provider（孩子 seed 主会话前缀） |
| R4 | 可退化为完全隔离模式 | 配置 `provider: 'spawn'` |
| R5 | 取消传播：UI 取消命令 → 子代理运行被取消 | handler 尊重 `invocation.signal` |
| R6 | 失败响亮（fail loud），错误信息可指导用户 | 空输入/provider 缺失/子代理失败均有明确 error result |
| R7 | 可安装、可卸载、HMR 安全 | `dsh plugin add` 安装后命令出现，移除后消失 |
| R8 | 测试覆盖公开行为 | vitest 全绿，覆盖下述 TDD 计划全部用例 |

非目标（Non-goals）：
- 不做多轮侧边会话（/btw 是一次性提问；连续追问=再问一次）；
- 不改变主 agent 任何状态（对比 /plan）；
- 不自带 LLM 调用（复用 dsh 组合里的 provider 与模型配置）。

## 3. 方案选型（对比过什么、为什么）

| 方案 | 做法 | 优点 | 缺点 | 结论 |
|------|------|------|------|------|
| A. 命令 + `agent.steer()` | handler 里把问题作为消息 steer 给主 agent | 实现最简 | **直接污染主上下文**，违背 /btw 核心语义 | 否决 |
| B. 命令 + one-shot subagent（fork） | handler 里 `ctx.subagents.start('fork', …)`，await 结果回 UI | 语义精确对齐 /btw；孩子看到主对话、主对话零污染；官方积木、零 fork 成本 | 依赖 subagent 服务与 fork provider 在组合中存在（标准 web 组合默认具备） | **采用（默认）** |
| C. one-shot subagent（spawn） | 同 B 但 provider='spawn' | 完全隔离 | 回答无当前任务上下文，质量差 | 作为配置项保留 |

关键依据（dsh 源文档）：
- commands 设计笔记："a producer may explicitly schedule separate model-visible work
  through that agent and then owns its logging and lifecycle contract" —— 命令里
  显式调度子代理是契约允许的一等用法；
- subagent 设计：one-shot run 自带独立 session 与 dispose 契约，child 失败以
  非 completed stopReason 表达，基础设施故障才 reject。

## 4. 架构设计

### 4.1 组件与数据流

```
用户: /btw Rust 的 Drop 语义是什么？
  │
  ▼
commands registry（command plane，零 token）
  ├─ session.append('command/run')   ← log-only，不进模型历史
  ▼
dsh-btw handler
  ├─ resolveConfig()                 ← fail-loud 配置校验
  ├─ 空输入? → CommandResult.error（usage 文案）
  ├─ ctx.subagents.start('fork', { label, prompt, parent: agent, signal })
  ├─ await run.result                ← SubagentResult { output, stopReason }
  ├─ await run.dispose()             ← 无论成败都释放（allSettled 聚合）
  ▼
CommandResult { kind:'success', text: 提取的文本 } / { kind:'error', … }
  │
  ▼
UI 直接渲染；session.append('command/done') ← log-only
```

### 4.2 插件形态

函数式插件（`export function apply(ctx)`），两个可选注入子上下文：

```ts
export const name = 'dsh-btw'
export const inject = ['subagents']

export function apply(ctx: Context) {
  // 命令注册：仅在命令服务被组合时激活（无 UI 的部署不受影响）
  ctx.inject(['commands'], (commandCtx) => {
    commandCtx.commands.register({
      name: 'btw',
      description: 'Ask a side question without touching the main conversation',
      input: { hint: '<question>' },
      recordInput: true,   // 审计友好；command/run 是 log-only，不进模型上下文
      handler: (invocation) => runBtw(ctx, config, invocation),
    })
  })
}
```

`recordInput: true` 的理由：问题文本只落在 session log 的 command/run 事件里
（可追溯、重启后可审计），不进入任何模型请求 —— 与 R2 不冲突且符合
"流程严谨/可追溯"的用户偏好。做成常量并注释依据。

### 4.3 配置（fail loud，参照 PlanModeConfig 校验风格）

```ts
export interface BtwConfig {
  /** one-shot 子代理 provider：'fork'（默认，孩子继承主会话前缀）| 'spawn'（完全隔离） */
  provider: 'fork' | 'spawn'
  /** 传给子代理的可选 persona（需 provider 支持） */
  persona?: string
}
```

校验规则：provider 必须是 'fork' | 'spawn'（其他值启动即抛错）；
未知键抛错（防拼写静默失效）；persona 非空字符串可选。
默认值：`{ provider: 'fork' }`。

### 4.4 错误处理矩阵

| 场景 | 行为 |
|------|------|
| `rawInput.trim() === ''` | `{ kind:'error', text: 'Usage: /btw <question> …' }` |
| provider 未注册（组合缺失） | error，提示需要 fork/spawn bundle |
| `stopReason !== 'completed'` | error，映射停止原因 + 附 partial output（有则拼接） |
| `invocation.signal` abort | error（'btw cancelled'） |
| `run.dispose()` 失败 | 与主错误 AggregateError 聚合上报（对齐官方 settleForegroundRun 模式） |
| output 无 text 块 | error（'produced no text'）——不把空串伪装成成功 |

停止原因文案映射：`aborted`→cancelled、`error`→child failed、
`max-tokens`→hit token ceiling、`refusal`→declined，未知值按失败处理（对齐
"merge-extensible union，consumers fall through default"的官方契约）。

### 4.5 文本提取

`output: ContentBlock[]` → 过滤 `type === 'text'` 的块，`\n\n` 连接，trim。
（reasoning 块是思考内容，不属于可见答案，不拼接。）

## 5. 项目结构与分发

```
dsh-btw/
├── package.json          # name: dsh-btw, dsh.bundle.patch 声明, exports
├── cordis.patch.yml      # - insert: [{ id: btw, name: dsh-btw }]
├── tsconfig.json         # moduleResolution bundler, ESM
├── vitest.config.ts
├── src/
│   ├── index.ts          # apply + 命令注册 + handler 编排
│   ├── config.ts         # resolveConfig + BtwConfig
│   └── text.ts           # extractText（纯函数）
├── tests/
│   ├── config.spec.ts
│   ├── text.spec.ts
│   └── btw.spec.ts       # handler 全行为（mock ctx/commands/subagents）
├── docs/DESIGN.md        # 本文档
├── README.md / README.zh.md
└── LICENSE (MIT)
```

依赖（npm 已全部发布，rc 版）：
- runtime：`@deepseek-ai/cordis`（Context 类型）
- peer：`@deepseek-ai/dsh-commands`、`@deepseek-ai/dsh-subagent`、
  `@deepseek-ai/dsh-agent`、`@deepseek-ai/dsh-llm`（ContentBlock 类型）
- dev：`typescript`、``vitest``、`tsdown`（构建 lib/，发布预构建产物规避
  git 安装的 prepare/allowBuilds 摩擦）

构建产物：`pnpm publish` 时构建 `lib/index.js`；`prepare` 脚本同时提供
（git 安装路径可用，需用户 allowBuilds——README 双路径说明）。

## 6. TDD 计划（先测试后实现）

阶段 T1 — 纯函数（config/text）：
1. config：默认 provider='fork'；显式 'spawn' 通过；非法 provider 抛错；
   未知键抛错；persona 非字符串抛错；空 persona 抛错。
2. text：空数组→undefined；纯 reasoning 块→undefined；多 text 块以空行连接；
   前后空白 trim。

阶段 T2 — 命令注册：
3. 在 mock commands 服务上 apply：注册了 name='btw'、description 非空、
   input.hint 存在；返回 dispose 后注册表清空。

阶段 T3 — handler 行为（mock subagents）：
4. 空输入 → error + usage 文案；不调 start。
5. 正常路径：以 fork、parent=agent、signal 透传调用 start；prompt 是问题的
   text 块；result completed + text → success，文本即提取结果；dispose 被调。
6. stopReason='error' → error 文案含映射词；partial output 拼接在文案后。
7. stopReason 未知值（如 'weird'）→ error（fall-through default）。
8. provider 缺失（start 抛 UNSUPPORTED/未注册语义：mock 抛错）→ error 透传可读。
9. signal 已 abort → error cancelled；子代理 start 未被调用（先检后调）。
10. result 无 text 块 → error 'produced no text'。
11. dispose 抛错 + result 成功 → 聚合为 error（不吞资源泄漏信号）。

阶段 T4 — 集成验证（人工/脚本）：
12. `pnpm test` 全绿；
13. `pnpm build` 产物可被 Node ESM import；
14. （网络允许时）源码树 `pnpm dsh web --patch` 冒烟：命令出现在 Web UI。

## 7. 风险与限制

| 风险 | 缓解 |
|------|------|
| dsh 处于 developer preview，API 可能 break（rc 版本） | peer 依赖用 `>=0.0.x-0 <0.1` 宽区间；README 注明适用版本；关注 release notes |
| fork provider 未随默认 web 组合提供 | 错误信息指明 `dsh plugin add` 对应 bundle；文档列依赖矩阵 |
| 命令 plane 在 headless/ACP 入口不存在 | ctx.inject(['commands']) 可选激活，无 UI 部署静默跳过（契约支持） |
| 孩子继承前缀 → 大 session 复制成本 | fork 是 dsh 官方原语（session seed 引用共享，非逐 token 重放）；真在意可切 spawn |
| /btw 语义理解分歧（"补条件"vs"侧边问"） | 文档明确采用官方命令表语义（侧边问）；如 dsh 上游未来内置同名命令，同名冲突会在同层注册时响亮失败——可改名避让 |

## 8. 决策记录（DR）

- DR1 纯外部插件而非上游 PR：166k star 的上游处于 preview 期、命令/子代理
  均为公开组合面，插件是官方设计的扩展路径；后续可再向上游提 issue 建议
  内置（附带本插件作为 reference implementation）。
- DR2 默认 fork：上下文感知是 /btw 的体验核心；spawn 保留为配置。
- DR3 recordInput 保持 true：log-only 不进模型请求，审计价值 > 隐蔽性。
- DR4 vitest + mock ctx：官方 testkit（agent-loop-testkit 等）面向仓库内包的
  私有路径；外部插件以公开服务契约为界 mock，测试稳定且不依赖上游内部。
