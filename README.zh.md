# dsh-btw

[English](README.md) | 中文

[DeepSeek Harness (dsh)](https://github.com/deepseek-ai/deepseek-harness) 的 `/btw`
命令 —— 对标 Claude Code 的**侧边提问**体验。

任务进行中随手问一句，答案直接渲染在 UI 上，然后继续干活。问题和答案都**不会**
成为主会话里的模型消息：session log 只记录 log-only 的 `command/run` /
`command/done` 两个事件，token 消耗为零，prefix cache 不受影响。

```
/btw Drop 和 DropImpl 的区别再讲一遍？
```

答案来自一个 **one-shot 子代理**（默认 `fork` provider），因此它能看到当前
对话上下文 —— 但主对话完全看不到这次问答。

## 安装

需要 Node.js ≥ 20 与 dsh（`npx @deepseek-ai/dsh`）。

### 从 npm 安装（预构建，无需构建授权）

```sh
dsh plugin --profile web add dsh-btw
```

### 从 GitHub 安装

```sh
dsh plugin --profile web add github:<你的GitHub用户名>/dsh-btw
```

git 安装会执行包的 `prepare` 构建脚本，按 pnpm ≥10 策略需在 profile 的
`pnpm-workspace.yaml` 里允许一次：

```yaml
allowBuilds:
  dsh-btw: true
```

添加后重新执行 `add`。要可复现请固定 commit（`github:<你>/dsh-btw#<sha>`）。

### 从本地 checkout 试跑（免安装）

```sh
dsh --profile web --patch ./smoke/btw.yml
# btw.yml:
#   - insert:
#       - id: btw
#         name: '/dsh-btw/仓库的/绝对路径/src/index.ts'
```

验证：`dsh --profile web --dump-config` 能看到 `btw` 行；Web UI 的斜杠命令
目录里 `btw` 与 `plan`、`compact` 并列。

## 配置

`cordis.patch.yml` 的插件行接受 `config` 块（fail-loud：未知键会在加载时抛错）：

```yaml
- insert:
    - id: btw
      name: dsh-btw
      config:
        provider: fork   # fork（默认）| spawn
        persona: terse   # 可选子代理 persona
```

| 键 | 默认 | 含义 |
|-----|------|------|
| `provider` | `fork` | `fork` 子代理继承主会话已完成轮次前缀（回答有上下文感知）；`spawn` 完全隔离。 |
| `persona` | — | 可选的子代理 persona（in-process fork/spawn provider 支持）。 |

## 工作原理

1. dsh 的 commands registry 在 human-only command plane 分发 `/btw` ——
   结构上就是零模型 token。
2. handler 通过 `ctx.subagents.start(provider, …)` 启动 one-shot 子代理，
   以接收命令的 `agent` 为 parent，透传 UI 的 `AbortSignal`。
3. await 运行结果并总是 dispose 子代理（`allSettled` 结算 —— dispose 失败
   会被上报，绝不吞掉）。
4. 子代理的可见文本块拼接后作为 `CommandResult` 直接返回；失败路径把
   stop reason 映射为可读错误并保留部分输出。

完整的需求分析、方案对比与 TDD 计划见 [docs/DESIGN.md](docs/DESIGN.md)。

## 兼容性

面向 dsh `0.1.0-rc.x` 线（peer 范围 `>=0.1.0-rc.1 <0.2`）。dsh 处于
developer preview，rc 版本间 API 可能变动。

## 开发

```sh
pnpm install
pnpm test        # vitest，30 个用例
pnpm typecheck
pnpm build       # tsdown → lib/
```

## 许可

MIT
