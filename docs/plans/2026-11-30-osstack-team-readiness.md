# osstack 给公司同事使用：方案

日期：2026-11-30。基线：`main` `ce098f9c`。状态：**负责人 2026-11-30 授权“写好 plan 直接执行”。** §4 的决定按推荐执行；凡是要动 npm、GitHub 设置、App 安装、私钥或服务主机的步骤，仍由负责人本人做（§6）。

## 1. 结论

1. **产品文档早就把同事列为第二阶段用户**（`docs/product/15_OSSTACK_5_6_PRODUCT_AND_ARCHITECTURE.md` §3.3：“公司内部研发同事，在统一策略和证据要求下使用不同 Agent”）。代码还没为此准备好。
2. **同事有两种用法，难度差很多。**
   - **A. 在自己电脑上用。** loop、doctor、agents、attention、本机 daemon。离可用只差首次启动、文档和几处个人痕迹，改动小。
   - **B. 让组织级自循环替同事的仓库开 PR、改 PR、合并 PR。** 仓库、App、批准人现在写死在代码里，只认负责人的账号和三个仓库。要先设计再改。
3. **先做 A，B 先出设计。** A 的三个节点改完，同事装上就能用；B 的设计定下来之前，同事通过 GitHub 评审参与（ADR-005 已经登记了六个 Reviewer/Watcher）。

## 2. 现状：实测

2026-11-30 在隔离的临时 HOME（不碰负责人的 `~/.osstack`）里模拟一个新同事：

| 步骤 | 结果 |
|---|---|
| `npm install -g @osstack/cli`（隔离 prefix） | 成功，装到 0.23.0（0.24.0 只发出 4 个包，见 §6） |
| `osstack --version`、`osstack doctor --workspace .` | 正常 |
| `osstack loop enqueue ...` | 正常 |
| `osstack stats` | 提示 daemon 没在跑 |
| `osstack serve` | **拒绝启动**：`this checkout has no control-plane.json role declaration and may NOT serve the default (stable) OSSTACK_HOME` |

原因：`control-plane-guard.ts` 要求服务默认目录 `~/.osstack` 的程序旁边有 `control-plane.json`，这是 2026-07-18 事故后加的保护。npm 包故意不带这个文件（`packages/cli/package.json` 的 `files` 里是 `!dist/control-plane.json`），只有 `osstack serve --install`（`bin.ts` 里 `provisionStableServing`）会写它。可是没有任何安装文档写这一步，报错文字也只对开发 checkout 说话（“deploy this checkout properly”）。`serve --install` 会注册 launchd，这次没有试。

## 3. 现状：代码里的障碍

### 3.1 影响 A（每个同事自己用）

| 问题 | 位置 |
|---|---|
| 首次启动 daemon 的路径没写、报错看不懂 | §2 |
| README 写 `npm install -g @osstack/cli@0.24.0`，这个版本现在装不上；README、`docs/guides/install-upgrade.md`、`.en.md` 三处版本互相对不上（0.24.0 / 0.23.0 / 0.22.1） | `README.md:65,173`，`install-upgrade*.md:7,22,28` |
| `osstack init` 生成的 AGENTS.md 指向打不开的 `github.com/gilosbornhello/osbstack` | `packages/skills/src/init/scaffold.ts:36` |
| CLI 的发布、Actions、EdgeOne 相关提示里写的是旧仓库名 `gilosbornhello/osstack` | `packages/cli/src/bin.ts:3549,3570,4011–4029,4105–4106,4284,4456,4576–4586` |
| loop 发布器默认路径在负责人的硬盘上 | `packages/loop/src/publisher.ts:12` |
| 没有新同事入门文档；前置条件散在多处（`engines` 写 Node ≥20，安装指南写 Node 22，CI 用 24；better-sqlite3 要本机编译；Mission 才需要 Docker 和 Codex CLI） | `README.md`，`docs/runbooks/bridge.md` §2.1 |

### 3.2 影响 B（组织自循环）

| 问题 | 位置 |
|---|---|
| 允许的仓库写死为三个：`osstack`、`osbornalpha`、`osstack-bridge-sandbox`，连同仓库 id、工作流 id | `packages/cli/src/contained-mission-ci-policy.ts:1–5` 起 |
| App A 的 id `5620012` 写死在端口组装里 | `contained-mission-ports.ts:216` |
| App E 的 id、安装 id、各 Bot 用户 id 写死 | `contained-mission-sandbox-app-e.ts:6–9` |
| live 模式只允许沙箱仓库（这是 2026-11-25 的有意限制） | `contained-mission-bridge-assembly.ts:22` |
| 批准人：`counted_approvers` 是数组，但代码把第一个当作“负责人评审人”（注释写“今天唯一的一个”） | `contained-mission-merger-config.ts:34,47–48` |
| ADR-005 的发布者只有 `gilosbornhello`；同事登记为 Reviewer/Watcher，评审只进人工摘要 | `docs/decisions/ADR-005-bridge-identity-registry.md` §1 |
| App 私钥、修订签名私钥只在负责人主机；授予修订必须在那台主机的终端里交互 | `docs/runbooks/bridge.md`，`contained-mission-grant-command.ts` |
| npm 只有 `osbornhello` 一个维护人能发布 | `RELEASING.md`，`npm view @osstack/cli maintainers` |

## 4. 决定（按推荐执行）

| # | 决定 | 推荐并执行 | 理由 |
|---|---|---|---|
| D1 | 两种用法都要吗 | 都要；先 A，B 先出设计 | A 改动小、立刻有用；B 涉及安全边界 |
| D2 | B 由谁运行 | 一台服务主机（负责人的）集中运行组织自循环；同事不各自运行 Mission 和 App E | 私钥、签名、App 安装都只在一处，和现有安全模型一致 |
| D3 | 签名、授予修订、主机候选批准 | 不变，仍只由负责人在服务主机上做 | 不因多人使用而放宽 |
| D4 | 同事的批准算不算数 | 由 T5 设计给出；在那之前保持现状（只记入人工摘要） | 需要和低风险规则、admin 权限一起定 |
| D5 | 首次启动 daemon 的方式 | 文档化 `osstack serve --install`；从 npm 安装直接跑 `osstack serve` 时给出指向它的提示；保护规则本身不放宽 | 2026-07-18 的保护仍然要；问题是新用户不知道路径 |
| D6 | 入门文档语言 | 中文、英文各一份 | 和现有 guides 一致 |
| D7 | npm 第二维护人 | 建议加一个，由负责人决定和操作 | 现在负责人不在就没人能发版 |

## 5. 节点

一个节点一个 PR，按顺序做（这台机器一次只跑一个重任务）。

| 节点 | 内容 | 前置 | 验收 |
|---|---|---|---|
| **T1 首次启动** | 1) 核对并修好从 npm 安装（不是开发 checkout）时的首次启动：`osstack serve --install` 在全新 HOME 下能写好 `control-plane.json` 并通过保护检查；`--no-load` 时也能写好（只写文件，不碰 launchd）。2) 从 npm 安装直接跑 `osstack serve` 而默认目录没有声明时，报错改成指向 `osstack serve --install` 的一句话，并保留原错误码。3) 核对 `npm install -g` 升级覆盖安装目录后 role 文件是否丢失，丢失时 daemon 的报错要指向 `osstack upgrade` 或 `osstack serve --install`。4) `scripts/smoke-npm-install.mjs` 增加“默认 HOME”场景：隔离 HOME、`serve --install --no-load`、前台 `serve`、`status` 显示在跑。开发 checkout 的保护行为不变 | 无 | 新增场景在 CI 通过；原有保护测试不变 |
| **T2 安装文档与入门指南** | 1) README 的 `@osstack/cli@X.Y.Z` 由 `scripts/version-packages.mjs` 随发布同步、`scripts/release-facts.mjs` 核对，保留不动；只把不随发布同步的“版本边界”一句改成不写版本号，并加首次启动一句和入门指南链接。2) `install-upgrade*.md` 去掉 2026-10-25 的发布状态和写死的 0.22.1，安装命令改用 `@latest`。3) 新增 `docs/guides/team-onboarding.md` 和 `.en.md`：前置条件分三档（基础：Node、gh 登录；Agent：Codex/Claude/Kimi 各自登录；Mission：Docker 等，并说明 Mission 由服务主机运行，同事不用装），安装、首次启动、自检、升级、卸载，以及“不要拿开发 checkout 跑默认目录”。4) README 加入口 | T1（首次启动的命令要以 T1 为准） | 按指南在隔离 HOME 里从头走一遍能用 |
| **T3 去掉发布代码里的个人痕迹** | 1) `osstack init` 的链接改为 `https://github.com/osborn-studio/osstack`。2) `bin.ts` 里旧仓库名集中成一个常量 `osborn-studio/osstack`。3) loop 发布器去掉负责人硬盘上的默认路径：没配置时给出明确错误，不猜路径。4) `RELEASING.md` 的仓库名更新。5) 加一条确定性检查（U6 风格）：`packages/*/src` 的非测试文件不得出现 `/Volumes/AIMATE_WORK` 和 `gilosbornhello/osstack` | 无 | 新检查在 CI 通过；`osstack init` 的快照测试更新 |
| **T5 B 的设计** | 设计文档：仓库登记从代码常量改为服务主机配置（仓库、仓库 id、工作流、App、ruleset，由主机所有者登记，沙箱常量保留为默认值）；同事批准的计入规则（D4）；同事的仓库如何接入（App 安装、ruleset、`osstack-verify.yml`）；通知发给谁（现在只发负责人的 Grok Bot）；ADR-005 的更新。列出需要负责人拍板的问题 | 无 | 负责人逐条决定后再拆实现节点 |
| T6… | B 的实现节点，由 T5 拆出 | T5 | — |

不单独做 `doctor` 的团队检查：T2 的指南里列出自检命令，T1 已覆盖最常见的失败。

## 6. 负责人要做的事

1. ~~**完成 0.24.0 发布。**~~ 已完成（2026-12-01）。原因不是九个包都没配，而是 `@osstack/graph` 的 Trusted Publisher 已过期；发布脚本在第一个失败处停下，后面的包没有尝试，它们的配置一直有效。负责人在 npmjs.com 删除并重建了 `graph` 的配置，随后合并 0.24.1 的 Version Packages PR #595 发布（过程见 `RELEASING.md`“Trusted Publisher validation and expiry”）。
2. **D7：** 负责人 2026-12-01 选定 `gilberthello` 为第二个 npm 维护人。对方还没有 npm 账号：注册并开启 2FA 后告知用户名，由负责人把对方邀请进 npm 组织 `osstack` 的 `developers` 团队（需要负责人的安全密钥）。
3. ~~**T5 的决定。**~~ 设计 §6 的决定已按推荐执行；只剩 D-T5-4（第一个同事仓库和它的维护人），在 B1 之后由负责人决定。
4. **B0、B1（设计 §4）。** ~~服务主机升级~~ → 沙箱 M-E5 演练 A、B → `osborn-studio/osstack` 生产试点放行（App A、App E 装到主仓库，规则集和放行单按 `docs/runbooks/bridge-ci-production-pilot.md`）。
   - 服务主机：2026-12-07 用 `osstack upgrade` 从 0.23.0 升到 0.24.2（负责人批准）。0.24.2 的 changeset 只有 #598：`osstack upgrade` 能升级固定在 release 目录的 launchd 守护进程，`--help` 不再触发升级。升级前的数据库和 plist 备份在 `~/.osstack/backups/`，旧 release 目录保留，可以回退。
   - B0 只读核对（2026-12-07）：#580、#581 已合并；沙箱 `osstack-verify.yml` 的 blob 等于登记值 `61fc9cbc…`；沙箱 `main-quality` 的五项必需检查与 `merger.json` 一致；`rulesets-check.mjs --target sandbox` 通过。
   - B0 还差的都是负责人的事（`docs/runbooks/bridge.md` §6.5 第 0、1、3 步）：决定沙箱用哪个 serving home（`~/.osstack` 目前没有 `bridge/`，也没开 Mission 服务）；在 Grok 共用电脑上退出 `gilberthello` 的 `gh` 登录；在主机上填 `merger.json` 的 `live` 两项；打开 `OSSTACK_MERGER=1` 并重启。Mission 服务要用 Docker，需要负责人另外同意。
   - **负责人 2026-12-07 决定：跳过演练 A，直接开始 B1。** 原因：演练 A 检验的 M-E5 合并路线（`merger.json` + Actions 验证）和评审驱动的修订路线（`OSSTACK_BRIDGE=1`）在代码里都限定只在沙箱（`MERGER_LIVE_SANDBOX_ONLY`、`BRIDGE_LIVE_SANDBOX_ONLY`）；B1 走的是 CI 试点路线（`ci-pilot.json`），代码上不依赖 M-E5。沙箱 serving home 已经建好（launchd `ai.osstack.sandbox`，App E 为 shadow），演练 A 以后随时可以跑。
   - B1 主机准备（2026-12-07）：试点用独立的 home 和 launchd 任务 `ai.osstack.pilot-osstack`（0.24.2，角色文件只允许这个 home），登记 scope 绑定试点克隆，`apps.json`、`rulesets.json` 已写；Mission 服务暂不打开，等 App 装到主仓库、试点路径批准后，再写 `ci-pilot.json` 并以 `OSSTACK_CONTAINED_CI_PILOT=shadow` 重启。CI 策略读回一致：仓库 id、`ci.yml` 的 workflow id 与 blob、七个作业都和 `osborn-studio__osstack.json` 相同；四条规则集的内容与放行单第 2 条一致。
   - B1 负责人要做的：把 `osborn-studio/osstack` 加进 App A（安装 178741375）和 App E（安装 178742757）的仓库范围；批准试点路径清单（最多 24 个文件，在登记表的路径规则内）和到期时间（最长 72 小时）；把放行单第 3 条的 Routine 文本贴进 Watcher 和 Merger；影子期两天后，清空普通合并队列、启用四条规则集、签发 `ci-pilot-release.json`。
   - B1 读回（2026-12-07）：主仓库的四条规则集（`main-quality` 26905093、`main-update` 26907056、`mission-history` 26905177、`mission-writers` 26907064）已建好，都是 `disabled`；App A、App E 还没装到主仓库。`rulesets-check.mjs --target main-repo-interim` 报不一致：它按过渡状态核对，不认识另外三条规则集；而且 `.github/rulesets/main-quality.json` 是五项检查，主仓库的 `main-quality` 按放行单是六项（多 `bridge-offline-node-tests`），另外 `strict` 为 true、条件写的是 `refs/heads/main`。这个脚本还没有对应试点的目标，放行时按放行单逐项读回这四个 id。
   - **负责人 2026-12-07 批准的试点任务和路径**（按顺序，一次一条；路径清单只含下列 9 个文件，不含测试文件，所以修复也改不了测试）：
     1. 文档：`docs/guides/command-reference.md`、`command-reference.en.md` 补上 `upgrade`、`task`、`attention`、`mission`（含 `ci-pilot-status`）四行。
     2. CLI：`attention` 报 `not_found` 时提示 `watch` 需要这个 home 里已有的任务。文件 `packages/cli/src/attention-command.ts`、`.changeset/attention-not-found-hint.md`。
     3. CLI：`mission ci-pilot-status` 加一行放行剩余小时数。文件 `packages/cli/src/contained-mission-command.ts`、`.changeset/ci-pilot-status-expiry-hours.md`。
     4. 文档：`docs/guides/install-upgrade.md`、`install-upgrade.en.md` 写明 `osstack upgrade` 只管 launchd 固定的稳定版本，另建的 serving home（沙箱、试点）要手动升级。
     5. 文档：`docs/guides/attention.md` 写明 `attention watch --task` 需要已有的任务行以及怎样得到。

     自动修复只针对必需作业里登记的失败步骤（`check` 是 Test 步骤）。lint、typecheck、changeset 失败会让 Mission 停下，名额照样用掉。五条里能否自然出现一次“真实 CI 失败加同 PR 修复”不能保证，也不会为此故意放进错误；没有出现时，这一段只有沙箱 #31 的证据，由负责人决定是否足够。建议到期时间取上限 72 小时，从签发 `ci-pilot-release.json` 算起。
   - B1 影子期开始（2026-12-07）：用 App A、App E 自身身份读回，两者都已装到主仓库（178741375：contents、pull_requests 写；178742757：contents 写，pull_requests、checks 读），与 ADR-006 一致。`ci-pilot.json` 已写（0600，目录 0700），含上面 9 个路径、两个安装 id、App E 私钥路径和四条规则集 id。`ai.osstack.pilot-osstack` 以 `OSSTACK_CONTAINED_MISSIONS=1`、`OSSTACK_CONTAINED_CI_PILOT=shadow` 重启，不用 Docker。`mission ci-pilot-status` 读回 `mode: shadow`、已登记 0、名额 5。影子期两天后，负责人清空普通合并队列、启用四条规则集、签发 release，再改成 `live`。放行单第 3 条的 Watcher、Merger 试点 Routine 是否已加上，截至当天负责人尚未确认，上线前由负责人确认。Routine 只在出现 `osstack-publisher[bot]` 的 Mission PR 后才会执行，所以要到第一条 live Mission 才能核对它的实际行为。
   - B1 影子读回（2026-12-07，只读）：`ci.yml` 在 main、0.24.2 标签和试点 release 里的 blob 都是 `ce713372`，和策略固定的一致。最近合并的 10 个 PR（#590–#601）在 head 上都有策略登记的 7 个作业，均来自 GitHub Actions（App 15368），同一次运行，全部成功。Watcher 账号 `Rubebun-Jadeem` 是用户 243772068（User、仓库 admin、评审 association 为 MEMBER），满足 App E 对审批人和合并评论作者的要求；9 个 PR 由它在 head 上批准并合并，#595 由 gilberthello 批准并合并。普通 PR 的批准正文没有 `verify-osstack: pass` 行，这在意料之中，这一行只属于 Mission 路由。试点账本读回为空，daemon 重启后无报错。#597（Watcher 的 verify-osstack 维护 PR）的最新 head `9f9066d0` 没有 CI 运行，清空合并队列前需要重新触发或关闭。

## 7. 不做

- 不放宽默认目录的保护规则，不让 npm 包自带 `control-plane.json`。
- 不给同事分发任何 App 私钥或签名私钥，不在同事机器上运行 Mission 或 App E（D2）。
- 不在 T5 决定前改批准人的计入规则。

## 8. 进度记录

| 节点 | 状态 | 依据 |
|---|---|---|
| T1 | 已合并 | #590 |
| T2 | 已合并 | #589 |
| T3 | 已合并 | #591 |
| T5 | 已合并 | #588，`docs/design/2026-11-30-team-org-self-loop.md` |
| T6 | 已合并 | #592 |
| T7 | 已合并 | #594 |
| T8 | 已合并 | #593，`docs/runbooks/team-repository-onboarding.md` |
| 发布 | 0.24.1 已发布 | #595；含 T1、T3、T6、T7。同事从这一版起装到这些改动 |
| D7 | 等对方注册 npm | 见 §6 第 2 条 |
| 服务主机 | 0.24.2（2026-12-07） | #598、#599；`osstack upgrade` 一条命令完成 |
| B0 | 负责人决定跳过演练 A（2026-12-07）；沙箱 home 已建好 | 见 §6 第 4 条 |
| B1 | 影子期从 2026-12-07 开始；路径已批准，App A、App E 已装到主仓库 | 见 §6 第 4 条；两天后由负责人启用规则集、签发 release |
