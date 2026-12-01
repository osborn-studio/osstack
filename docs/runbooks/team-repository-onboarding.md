# 把同事的仓库接入组织自循环

日期：2026-11-30。设计：[组织自循环接入同事的仓库](../design/2026-11-30-team-org-self-loop.md)（节点 T8）。仓库登记表的格式以 #592（T6）为准。

本文按顺序列出接入一个 `osborn-studio` 仓库的全部步骤和每步由谁做。**带“负责人”的步骤只能由负责人本人做**：安装 App、改 ruleset、放私钥、写服务主机上的文件、签发 release、打开 live。同事全程不登录服务主机，也不拿任何密钥。

## 0. 开始之前

- [ ] 负责人自己的 `osborn-studio/osstack` 生产试点已经跑通（[生产试点放行单](bridge-ci-production-pilot.md)，设计 §4 的 B1）。没跑通之前不接同事的仓库。
- [ ] 负责人选定仓库，并确定该仓库的主要维护人（GitHub 登录名和数字 id：`gh api users/<login> --jq .id`）。
- [ ] 服务主机同时 live 的生产仓库少于 3 个（设计 §3.6）。

## 1. 仓库准备（仓库维护人，需要该仓库的 admin）

1. `main` 有一个稳定的 CI 工作流：作业名、矩阵、runner 标签和“测试”那一步的步骤名在接入期间不改。改了就要重新读回并更新登记表。
2. 加入验证工作流：把 `deploy/github-actions/osstack-verify.yml` 复制到该仓库的 `.github/workflows/osstack-verify.yml`，按 [Bot 合并设计](../design/2026-11-25-bot-merge.md) §5a 填好验证命令。
3. 决定允许自动修改的路径范围：只放业务源码和文档，不放依赖清单、CI、部署、测试配置。

## 2. 读回事实（任何人，只读）

在任一台已登录 `gh` 的机器上运行，把结果填进下一步的登记文件：

```bash
REPO=osborn-studio/<repo>
gh api repos/$REPO --jq .id                                              # repository_id
gh api repos/$REPO/actions/workflows --jq '.workflows[]|[.id,.path]|@tsv'  # workflow.id / path
gh api "repos/$REPO/contents/.github/workflows/ci.yml?ref=main" --jq .sha  # workflow.blob
RUN=$(gh run list -R $REPO --workflow ci.yml --branch main --limit 1 --json databaseId --jq '.[0].databaseId')
gh api repos/$REPO/actions/runs/$RUN/jobs --jq '.jobs[]|{name,labels,steps:[.steps[].name]}'
```

`jobs` 按 CI 实际的依赖顺序写：被依赖的作业在前。`failure_step` 是每个作业里允许自动修复的那一步的准确名字。

## 3. 登记表 PR（维护人起草，负责人评审合并）

1. 新增 `packages/cli/src/ci-repositories/osborn-studio__<repo>.json`，格式照现有的 `osborn-studio__osbornalpha.json`：
   - `kind: "production"`；`publisher_actor_id: 352680398`、`actions_app_id: 15368`（组织级身份，不改）；
   - `workflow`、`jobs` 用第 2 步读回的值；
   - `paths` 写成前缀加扩展名，例如 `{ "prefix": "src", "extensions": [".ts", ".tsx"] }`、`{ "prefix": "docs", "extensions": [".md"] }`。前缀里整段 `*` 匹配一个包名（`packages/*/src`）。
2. 在 `packages/cli/src/contained-mission-ci-policy.ts` 里加一行 import 和一次 `register(...)`（登记表是构建时打包的，没有目录扫描）。
3. 在 `ci-repositories/registry.test.ts` 里给这个仓库加路径样例：至少各一个允许和拒绝的例子，包括依赖清单和 `.github/` 下的文件必须被拒绝。
4. 跑 `pnpm --filter @osstack/cli exec vitest run src/ci-repositories src/contained-mission`，开 PR。
5. 合并后随下一次发布进入 npm；服务主机升级需负责人批准（`osstack upgrade --dry-run`，再 `osstack upgrade`）。

## 4. GitHub 设置（负责人，需要组织 admin）

1. 把 App A（发布者）、App E（合并者）安装到这个仓库；验证 App 按需要安装。每个安装只选这个仓库。
2. 按[生产试点放行单](bridge-ci-production-pilot.md)的“请负责人审批的范围”第 2 条建四条 ruleset：`main-quality`、`main-update`、`mission-writers`、`mission-history`。先保持禁用，影子期结束、准备 live 时再启用。
3. 读回安装 id 和四条 ruleset 的 id：

```bash
gh api repos/$REPO/rulesets --jq '.[]|[.id,.name,.enforcement]|@tsv'
```

4. Grok Watcher 和 Merger 的 Routine 增加这个仓库的路由（和 osbornalpha 一样，使用该仓库自己的验证命令）。

## 5. 服务主机（负责人）

1. 为这个仓库建一个专用的 `OSSTACK_HOME`（不要和其他仓库共用），目录 0700。
2. 写 `$OSSTACK_HOME/bridge/ci-pilot.json`（0600）：`version`、`repository`（`osborn-studio/<repo>`）、`scope_id`、`paths`（本次放行的精确文件名，必须落在登记表的路径规则内）、`publisher_installation_id`、`merger_installation_id`、`merger_key_path`、四条 ruleset id。App A 和 App E 不能是同一个安装。`merger_key_path` 和安装 id 只由负责人在主机上填。
3. 写 `merger.json`：`counted_approvers` 依次是**该仓库的主要维护人**、负责人（第一个即 `primary_reviewer_id`）。是否登记 `bot_approvers` 由负责人决定；只对低风险 PR 计入。
4. 通知：第一个同事仓库沿用负责人现有的通道（`OSSTACK_ATTENTION_NOTIFY=webhook` 和现有 Webhook 配置）。要发到团队群时，先过第 8 节的检查表。

## 6. 影子期（负责人启动，维护人参与评审）

1. 用这个 home 启动单独的 daemon，`OSSTACK_CONTAINED_CI_PILOT=shadow`，观察两天。
2. 维护人照常在 PR 上评审。负责人看 `osstack mission ci-pilot-status --json` 和合并影子报告，报告给出 `ready` 前不进入下一步。

## 7. live（负责人）

1. 启用第 4 步的四条 ruleset 并读回。
2. 写 `ci-pilot-release.json`（0600，最长 72 小时，绑定 profile 的 SHA-256）。daemon 改为 `OSSTACK_CONTAINED_CI_PILOT=live`。
3. 每次最多五条根 Mission。第一条关单后，把 PR、run、批准、合并者和关单记录发给维护人确认。

**停止：** 移走 `ci-pilot-release.json`，写入授权立即失效；daemon 可改回 `shadow` 继续只读对账。保留 profile 和 SQLite。

## 8. 通知发到多人群之前的检查表

- [ ] 逐类读这个 daemon 会发的通知（attention 条目、CI 链等待、合并提醒、release 到期），确认正文只含 id、状态和固定文字，不含 PR 标题、分支名、提交信息或登录名。“非 App E 合并”提醒已经只含 id。
- [ ] Webhook 地址只放在这台主机的环境里，不写进仓库。
- [ ] 群里的人知道：回复通知不会触发任何操作。

## 9. 维护人在接入后做什么

| 做 | 不做 |
|---|---|
| 评审修复 PR：要求修改或批准。登记为 `counted_approvers` 后，你在当前 head 上的批准对 App E 合并计入（还要求你对该仓库有推送权限） | 登录服务主机、运行 `mission` 命令、改 profile 或 release |
| 用自己的权限直接合并也可以；App E 会对“非 App E 合并”发提醒，那次合并不经过 App E 的门槛 | 让 Bot 代你批准 |
| CI 作业名或测试步骤要改时，先告诉负责人，同时提登记表 PR | 在接入期间改 `osstack-verify.yml` 却不更新登记的 blob（App E 会停止合并） |
