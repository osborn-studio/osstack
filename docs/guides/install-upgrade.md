# 安装与升级 OSStack

[English](install-upgrade.en.md) · [文档导航](../README.zh.md) · [README](../../README.zh.md)

## 发布状态

当前版本以 npm 为准：`npm view @osstack/cli version`。仓库 README 的版本号随每次发布同步。新同事从零开始请先看[新同事上手指南](team-onboarding.md)。

## 安装或更新 CLI

在每台目标主机执行（Node.js 22 或 24）：

```sh
node --version
npm view @osstack/cli version --registry=https://registry.npmjs.org/
npm install -g @osstack/cli@latest --registry=https://registry.npmjs.org/
command -v osstack
osstack --version
osstack --help
```

期望版本：与 `npm view @osstack/cli version` 一致。需要固定版本时，把 `@latest` 换成具体版本号。npm 安装只更新当前 npm prefix。Codex 和 Claude Code 必须通过各自执行环境的 PATH 找到新程序。如果仍报告旧版本，请在对应执行环境运行 `command -v osstack`。CLI 更新不代表既有 daemon 已重启。

第一次在这台主机上使用默认目录 `~/.osstack` 时，先运行一次 `osstack serve --install`（不注册 launchd 时用 `--no-load`）。它写入角色声明，之后 daemon 才能使用默认目录；直接运行 `osstack serve` 会以退出码 78 拒绝并给出这条命令。用 `npm install -g` 升级会删掉这份声明，之后需要再运行一次 `osstack serve --install`；用 `osstack upgrade` 升级则会保留。

检查需要使用的命令：

```sh
osstack scout --help
osstack worker --help
osstack sources --help
osstack remote-home --help
osstack follow-up-delivery --help
osstack homes --help
```

刚发布的包如果返回 404，请等待 registry 元数据和压缩包可用后重试安装。不要为解决读取延迟而重复发布同一版本。

## 验证目标环境

在目标项目运行 `osstack doctor --workspace .`，逐项阅读结果。使用 `osstack loop doctor --workspace . --json` 检查 Loop 前置条件。帮助命令通过只证明 CLI 入口存在，不代表主机集成已经配置好。

替换生产服务前，记录可执行文件路径、版本、serving home 和服务管理器配置，并保留可恢复的数据库备份。按目标主机的部署流程更新。仅降级 npm 包不会撤销数据库迁移。本次 npm 发布没有升级远程服务器。

开发 checkout 或隔离实验必须使用独立 home。不要让开发 CLI 打开生产数据库：

```sh
export OSSTACK_SCRATCH_ROOT="${OSSTACK_SCRATCH_ROOT:-${TMPDIR:-/tmp}/osstack}"
mkdir -p "$OSSTACK_SCRATCH_ROOT/runtime"
export OSSTACK_HOME="$(mktemp -d "$OSSTACK_SCRATCH_ROOT/runtime/verify-home-XXXXXX")"
chmod 700 "$OSSTACK_HOME"
```

## 仍需真实环境验证的部分

| 集成 | 生产使用前的验证 |
|---|---|
| GitHub 交付 | 在沙箱仓库验证目标与正文规范化，以及交付回执。 |
| 远程 home | 验证两台主机、固定 SSH 访问、断连和未知结果对账。 |
| Worker 查看器 | 验证实际配置的 tmux/cmux 查看器和受 grant 约束的输出访问。 |
| 托管升级 | 验证 launchd 安装、产物与计划摘要，以及中断或断电后的恢复。 |
| 真实模型 | 验证 provider 登录、可用性、留出集评估、计费和进程终止。 |
| 外部跟进交付 | 验证 host transport、精确目标和签名授权。任何重发前，先对账未知结果。 |

Graph 交付仍为 artifact-only。本版本可以安装，但这些尚未验证的集成不能据此获得统一的生产部署结论。命令边界见 [Firstmate 手册](firstmate-commands.md)，逐项能力证据见[交付账本](../reports/2026-10-24-firstmate-capability-completion-ledger.md)。
