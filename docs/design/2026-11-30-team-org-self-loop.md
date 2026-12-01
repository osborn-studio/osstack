# 组织自循环接入同事的仓库：设计

日期：2026-11-30。基线：`main` `ce098f9c`。方案：`docs/plans/2026-11-30-osstack-team-readiness.md` 节点 T5（用法 B）。状态：**负责人 2026-11-30 授权“写好 plan 直接执行”，§6 的决定按推荐执行。** 凡是要安装 App、改 GitHub 设置、放私钥、写主机上的 profile 或 release 文件、打开 live 的步骤，仍由负责人本人做（§7）。

## 1. 结论

1. **先把负责人自己的生产仓库跑通，再接同事的仓库。** 现在连 `osborn-studio/osstack` 本身的生产试点都还没批准（`docs/runbooks/bridge-ci-production-pilot.md`：“生产关闭”，App A、App E 在主仓库的安装查询返回 404）。同事仓库排在 osstack 和 osbornalpha 之后。
2. **现有架构已经是“一个仓库一个隔离 daemon home”。** 每个生产仓库有自己的 `OSSTACK_HOME`、`bridge/ci-pilot.json`、`ci-pilot-release.json` 和 `merger.json`（生产试点放行单“osbornalpha 独立试点”一节）。所以批准人、通知通道、release 天然按仓库分开，不需要新建多租户模型。
3. **真正写死、挡住接入的只有一处：仓库策略表。** `contained-mission-ci-policy.ts` 用 TypeScript 常量列出三个仓库（仓库 id、工作流 id 和 blob、作业矩阵、失败步骤）和两条路径白名单正则，`ci-pilot.json` 的 `repository` 只能取这几个值。接一个新仓库必须改代码。
4. **建议：仓库策略改为仓库内经过评审的数据文件，一个仓库一个文件。** 接入新仓库仍然要一个 PR（保留代码评审这道门），但只加一个数据文件和它的测试，不改逻辑。主机的 `ci-pilot.json` 从登记表里选一个仓库。
5. **同事怎么参与：先只做“发现 CI 失败 → 开修复 PR → 同事评审批准 → App E 合并”。** 同事不登录服务主机、不提交 Mission、不拿任何密钥。他们在自己仓库的 PR 上评审；批准是否计入合并由该仓库的 `merger.json` 登记。

## 2. 现状

| 项目 | 现在 | 对接入同事仓库的影响 |
|---|---|---|
| 仓库策略 | `SANDBOX_CI_POLICY`、`PRODUCTION_CI_POLICY`、`ALPHA_CI_POLICY` 三个常量，`productionCiPolicy`、`productionCiPath` 用 `if` 分支（`contained-mission-ci-policy.ts:29–84`） | 每接一个仓库改一次逻辑代码 |
| 主机 profile | `ci-pilot.json` 的 `repository` 是 `z.enum(PRODUCTION_CI_REPOSITORIES)`（`contained-mission-ci-pilot.ts:14`） | 同上 |
| 组织级身份 | App A 5620012、App E 5620091、发布者 Bot 352680398、Actions App 15368 等散在 `contained-mission-ci-policy.ts:7–8`、`contained-mission-ports.ts:216`、`contained-mission-sandbox-app-e.ts:6–9` | 不挡接入（同一组 App 装到更多仓库即可），但应集中到一处 |
| 计入的批准人 | `merger.json` 的 `counted_approvers`（人）和 `bot_approvers`（只对低风险 PR）；按 home 分开；`owner_reviewer_id` 取第一个（`contained-mission-merger-config.ts:34–35,111`）；core 的门槛还要求批准人对该 PR 有推送权限、批准在当前 head 上（`packages/core/src/bridge/verification-gate.ts:61`） | 同事可以登记为自己仓库的 `counted_approvers`，不用改代码 |
| 通知 | `OSSTACK_ATTENTION_NOTIFY=webhook` 和 Webhook 配置按进程环境读（`attention-webhook-delivery.ts:146–147`） | 每个仓库的 daemon 可以指向不同通道 |
| 修订签名、授予修订、试点 release | 只在服务主机由负责人做 | 保持不变 |
| 资源 | 每个仓库一个 daemon；服务主机是 16 GB 的 Mac mini，一次只跑一个重任务 | 同时开放的仓库数量有上限 |

## 3. 设计

### 3.1 仓库登记表（T6）

- 新目录 `packages/cli/src/ci-repositories/`，每个仓库一个 `<owner>__<repo>.json`，内容就是今天 `GithubCiPolicy` 的字段加上路径白名单：
  `repository`、`repository_id`、`workflow`（`id`、`path`、`blob`）、`jobs[]`（`name`、`matrix`、`runner_labels`、`failure_step`、可选的单独 `workflow`）、`paths`（白名单，见下）、`publisher_actor_id`、`actions_app_id`。
- 路径白名单不再写正则，改成**有限的前缀加扩展名规则**（例如 `{ "prefix": "packages/*/src/", "extensions": [".ts", ".tsx"] }`、`{ "prefix": "docs/", "extensions": [".md"] }`），由一个固定的匹配函数解释。理由：评审 JSON 里的正则很难看出它放行了什么；前缀加扩展名的表达力足够覆盖今天两条正则。迁移时用测试证明新规则对一组样例路径和旧正则的判定完全一致。
- zod 严格校验每个文件；文件名必须等于 `repository`；构建时把目录打包成一个只读表（不在运行时读磁盘，避免把登记表变成主机可改的配置）。
- `productionCiPolicy(repo)`、`productionCiPath(repo, path)` 改为查表；`ci-pilot.json` 的 `repository` 改为“登记表里的生产仓库之一”。沙箱仍是单独一项，标记 `kind: "sandbox"`。
- **行为不变的证明：** 迁移后的三个策略对象与今天的常量逐字段相等（快照测试），两条正则对样例路径集的判定不变。

### 3.2 组织级身份集中（T7）

- 新模块 `contained-mission-org.ts` 放 `osborn-studio` 的组织级常量：App A、App E、验证 App、Actions App、发布者 Bot、Watcher 的 id。三处现有引用改为引用这里。值不变。
- `owner_reviewer_id` 改名为 `primary_reviewer_id`，注释写明“`counted_approvers` 的第一项；对同事仓库是该仓库的主要维护人”。只改名和文档，不改判定。

### 3.3 接入一个同事仓库的步骤（T8 runbook）

前提：负责人选定仓库和该仓库的维护人（§6 D-T5-4），仓库在 `osborn-studio` 下。

1. **仓库准备（仓库 admin）：** 有 CI 工作流且作业名稳定；`main` 已开启必需检查；加入 `osstack-verify.yml`（沿用 Bot 合并设计 §5a 的模板）。
2. **登记表 PR：** 新增 `ci-repositories/osborn-studio__<repo>.json` 及测试；由负责人或该仓库维护人评审合并；随下一次发布进入 npm，服务主机升级（负责人批准）。
3. **GitHub 设置（负责人，需要 admin）：** App A、App E、验证 App 安装到该仓库；四条 ruleset（`main-quality`、`main-update`、`mission-writers`、`mission-history`）按生产试点放行单建立并读回 id。
4. **服务主机（负责人）：** 新建这个仓库专用的 `OSSTACK_HOME`；写 `bridge/ci-pilot.json`（`repository`、路径、安装 id、ruleset id）、`merger.json`（`counted_approvers` = 负责人 + 该仓库维护人）；`merger_key_path`、安装 id 只由负责人在主机上填。
5. **影子期：** `OSSTACK_CONTAINED_CI_PILOT=shadow` 两天，`merger shadow` 报告给出 `ready` 前不开 live。
6. **live：** 负责人写 release 文件（最长 72 小时），每次最多五条根 Mission。

### 3.4 同事在这个流程里能做什么、不能做什么

| 能 | 不能 |
|---|---|
| 在自己仓库的 Mission PR 上评审、要求修改、批准；登记为 `counted_approvers` 后，他的批准对 App E 合并计入 | 登录服务主机、运行 `mission` 命令、写 profile 或 release |
| 在自己电脑上用 osstack（用法 A） | 拿到 App 私钥、签名私钥或安装令牌 |
| 用自己的 admin 权限直接合并（和今天一样；App E 发“非 App E 合并”提醒） | 让 Bot 代他批准（`bot_approvers` 只在低风险规则下计入，且只登记负责人指定的机器账号） |

### 3.5 通知

- 第一个同事仓库的通知先只发负责人现有的 Grok Bot 通道（和今天一样，`OSSTACK_ATTENTION_NOTIFY=webhook`）。
- 第二步再给每个仓库的 daemon 配一个团队通道（例如该仓库所在的群），这只是换那个 daemon 的 Webhook 配置，不改代码。M-E4b 的“非 App E 合并”提醒只含 id；其他通知的文本在接多人群之前要逐类核对是否带 PR 标题、分支名或登录名，带的先去掉（并入 T8 的检查表）。

### 3.6 容量

服务主机一次只跑一个重任务，每个仓库一个 daemon。建议同时 live 的生产仓库不超过 3 个；超过时先做“一个 daemon 服务多个仓库”的设计，不在本文范围。

## 4. 节点

| 节点 | 内容 | 前置 | 验收 |
|---|---|---|---|
| B0 | 沙箱 M-E5 演练 A、B（已有 runbook §6.5） | 0.24.0 发布、服务主机升级（负责人） | 演练记录 |
| B1 | `osborn-studio/osstack` 生产试点（已有放行单） | B0 | 五条根 Mission 连续关单 |
| **T6** | 仓库登记表（§3.1），行为不变 | 无（可和 B0/B1 并行做代码） | 三个策略快照相等；路径判定样例集不变；`ci-pilot.json` 旧文件照常通过 |
| **T7** | 组织级身份集中、`primary_reviewer_id` 改名（§3.2） | 无 | 引用处值不变；现有测试不改断言 |
| **T8** | runbook：接入一个同事仓库（§3.3、§3.4、§3.5） | T6 | 文档评审 |
| B2 | 第一个同事仓库：影子期 → live | B1、T6、T8，负责人选仓库 | 影子报告 `ready`；第一条关单 |

## 5. 不做

- 不让同事远程提交 Mission，不给同事开服务主机的任何入口。以后要做“用 issue 标签请求修复”时另写设计。
- 不把仓库登记表做成主机可改的运行时配置：接入新仓库仍要代码评审。
- 不改签名、授予修订、release 只由负责人在主机上做的规则。
- 不在本文做“一个 daemon 服务多个仓库”。

## 6. 决定（按推荐执行）

| # | 问题 | 推荐并执行 |
|---|---|---|
| D-T5-1 | 仓库策略放在哪里 | 仓库内评审过的数据文件（§3.1），不放主机配置 |
| D-T5-2 | 路径白名单的写法 | 前缀加扩展名，替换正则，用样例集证明等价 |
| D-T5-3 | 同事的批准算不算数 | 在他维护的仓库里登记为 `counted_approvers` 后算；负责人始终在列；跨仓库不算 |
| D-T5-4 | 第一个同事仓库选哪个、维护人是谁 | **负责人决定**（B2 之前），本设计不预设 |
| D-T5-5 | 通知发给谁 | 先只发负责人现有通道；之后按仓库配团队通道 |
| D-T5-6 | 同事能否远程提交 Mission | 不能（§5） |

## 7. 负责人要做的事

1. B0、B1 的现有步骤（发布、升级、沙箱演练、生产试点放行）。
2. D-T5-4：选第一个同事仓库和维护人。
3. 每接一个仓库：§3.3 的第 3、4、6 步（App 安装、ruleset、主机文件、release）。
