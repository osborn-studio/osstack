# 新同事上手 osstack

[English](team-onboarding.en.md) · [文档导航](../README.zh.md) · [安装与升级](install-upgrade.md)

本指南写给 `osborn-studio` 的同事：在自己的 Mac 上装好 osstack、启动本机 daemon、日常使用和升级。替组织仓库开修复 PR、合并 PR 的“组织自循环”运行在负责人的服务主机上，你不需要在自己电脑上装它，见第 8 节。

## 1. 需要准备什么

| 档位 | 需要 | 用来做什么 |
|---|---|---|
| 基础（必需） | macOS；Node.js 22 或 24（`engines` 下限是 20，CI 在 22 和 24 上测试）；npm；git | 安装 CLI，运行本机 daemon（用 launchd 注册） |
| GitHub | `gh` 已登录：`gh auth status` | 读 PR、CI 状态等 GitHub 相关命令 |
| Agent（按需） | 你要用的 Agent 各自装好并登录，例如 Codex CLI、Claude Code、Kimi | `osstack` 只调用它们，不保存它们的密钥 |

不需要：Docker、任何 GitHub App 私钥、服务主机的访问权限。

## 2. 安装

```bash
npm install -g @osstack/cli@latest
osstack --version
```

如果 npm 提示 `allow-scripts`，随后 `osstack` 加载 `better-sqlite3` 失败，说明 npm 跳过了原生模块编译。重新安装：

```bash
npm install -g @osstack/cli@latest --allow-scripts=better-sqlite3,protobufjs
```

## 3. 第一次启动 daemon

```bash
osstack serve --install
osstack status
```

`serve --install` 做两件事：在 CLI 安装目录旁写一个角色声明 `control-plane.json`，允许这份安装使用默认目录 `~/.osstack`；再把 daemon 注册成 launchd 服务 `ai.osstack.daemon`。之后 `osstack status` 应显示 daemon 在运行。

不想注册 launchd 时：

```bash
osstack serve --install --no-load
osstack serve
```

第一条只写角色声明和 plist，不调用 `launchctl`；第二条在前台运行 daemon，关掉终端就停。

**为什么不能直接 `osstack serve`：** 2026-07-18 曾有一份开发构建打开了正在服务的数据库并迁移了它的结构。从那以后，没有角色声明的程序不能使用默认目录。直接运行 `osstack serve` 会以退出码 78 拒绝，并提示上面的命令。

## 4. 自检

在你的项目目录里运行：

```bash
osstack doctor --workspace .
osstack loop doctor --workspace . --json
```

逐项读结果。没装或没登录的 Agent 显示为 `[warn]`，你不用它就可以忽略。帮助命令能运行只说明 CLI 装好了，不说明 Agent 或 GitHub 已配置。

## 5. 日常使用

先从这几个入口开始：

- 按任务选命令：[命令参考](command-reference.md)
- Loop：`osstack loop enqueue "Run local checks" --capability code.test`，再 `osstack loop run --source task_queue --auto-agent --verify "pnpm test"`
- 例子：`osstack examples`

数据和日志都在 `~/.osstack`（日志在 `~/.osstack/logs`）。反馈问题时附上 `osstack --version`、`osstack doctor --workspace .` 的输出和相关日志。

## 6. 升级

推荐用 osstack 自己的升级命令，它会保留角色声明并重启 daemon：

```bash
osstack upgrade --dry-run
osstack upgrade
```

如果你用 `npm install -g @osstack/cli@latest` 直接升级，npm 会替换整个安装目录，角色声明随之消失，daemon 下次启动会拒绝，并提示“role file was removed by a package upgrade”。这时再运行一次：

```bash
osstack serve --install
```

## 7. 不要做的事

- 不要用 osstack 源码仓库里的开发构建（`packages/cli/dist/bin.js`）使用默认目录 `~/.osstack`。开发 osstack 本身时，给每个工作区设独立的 `OSSTACK_HOME`，见[安装与升级](install-upgrade.md)。
- 不要把 token、私钥写进仓库或提交里。
- `osstack mission`、`bridge`、合并相关的命令只在服务主机上运行，你的电脑上不需要配置它们。

## 8. 组织自循环与你的仓库

组织自循环在负责人的服务主机上运行：发现 CI 失败，开修复 PR，验证通过、批准后由合并 App 合并。现在只接了 `osstack`、`osbornalpha` 和沙箱仓库。

你的仓库要接入时，找负责人。接入后你做的事：在你仓库的修复 PR 上评审、要求修改或批准；登记为该仓库的计入批准人后，你的批准对合并计入。你不需要登录服务主机，也不会拿到任何密钥。设计见 `docs/design/2026-11-30-team-org-self-loop.md`。

## 9. 卸载

```bash
osstack serve --uninstall
npm uninstall -g @osstack/cli
```

`~/.osstack` 里是你本机的数据，确认不再需要后再手动删除。
