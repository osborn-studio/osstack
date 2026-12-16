# C30：J02b 跨仓库离线采用闭包（候选规格）

**候选规格，门禁未通过。** `formal_oracle_state=unassigned`、`runtime_cases_executed=0`、`gate_pass=false`。本次不关闭 JA03/JA04，不新增运行时入口，不改变[交付状态](delivery-status.md)。

本规格提议为未来的 J02b 入口定义显式采用图、快照投影和观察结果。它保留旧快照、现有 helper 和 manifest 的行为。[参考模型](evidence/adoption-closure-spec/reference-model.py)只读取固定 JSON 并处理合成观察，不调用 Git、OSStack、网络、provider、安装或注册流程。模型作者在同一会话中编写了 14 组样例。它们未经独立认证。模型检查通过不能证明 J01.contracts、J02.scoped、R03/R04 或真实主机资格通过。

## 来源与基线

- 原始材料来自工作树 `joint-adoption-closure-spec`（分支 `codex/joint-adoption-closure-spec`）的未跟踪文件。[source-lock.json](evidence/adoption-closure-spec/source-lock.json) 保留原基线 `fd9cac8127dbfa5660d9c45e58a42da5ed642073`、冻结时间、样例和 schema 摘要，以及当时六个来源文件的摘要。
- C v3 准备包基线为 `3192b424`。`docs/implementation/joint-adoption-preparation/adoption-oracle-spec.md` 为旧位置，已不在主线。JA03/JA04 的验收要求见 [acceptance-cases.json](acceptance-cases.json)。
- 本次核对主线的基线为 `9333cc12871f784e21a7646ef16e1bae57171ad5`。下文的实现引用以此为准。旧锁中的 TypeScript 文件摘要只适用于原基线。

## 既有事实与本次决定

- #334 将 `SourcePin`、`SourceSnapshot` 和 `sourceSnapshotDigest` 移到 [source-contracts.ts](../../../packages/protocol/src/source-contracts.ts)。`SourceSnapshot` 只容纳 root pin/files 与 dependency pins。`sourceSnapshotDigest` 仅排序 files，保留 dependencies 数组及 SourcePin 中其他数组的现存字节规则。现有 `[B,C]` 与 `[C,B]` 不得因本规格改为同摘要。
- [joint-evidence.ts](../../../packages/protocol/src/joint-evidence.ts) 保留快照兼容接口。[joint-json.ts](../../../packages/protocol/src/joint-json.ts) 中的 `parseJointJsonBytes` 和 `canonicalJointJson` 复用 [canonical-json.ts](../../../packages/protocol/src/canonical-json.ts) 的解析和序列化规则。
- J02a 的 [inspectGitSource](../../../packages/skill-registry/src/source-snapshot.ts) 返回 `dependency_resolution=not_performed`、`repository_identity=caller_asserted`。content 摘要包含 repository/commit/subdir/files；license_refs 由已检查许可文件的原始内容 SHA 引用排序去重生成。J02b 消费这些记录，不能把原 inspection 改写成“已认证来源”。
- #313 的 [assembleDeclaredAdoption](../../../packages/skill-registry/src/source-adoption.ts) 检查同一仓库、同一提交内的组件声明依赖。它返回 `declared_adoption_candidate`，其中 `formal_snapshot=false`，外部要求的状态为 `not_checked`。本规格另行描述跨仓库采用图，不改变该接口。
- JA03 要求采用源漂移建立新候选、未采用项变化不盲目撤销；JA04 要求旧 v1 manifest 保持原规则、新显式 v2 非法输入拒绝且不执行脚本。原规范没有规定图的 duplicate/diamond/order 语义，故以下是本次设计决定，而不是从 helper 排序推导的既有授权。
- 原始 pstack plugin.json 的 skills/agents 路径及 README 的 generated harness 路径、Firstmate 的内部/独立技能区别，均不构成采用边。唯一采用图来自当前 host 明确选择的不可变输入；来源文本、import、README 链接无权增加边。

**决定**：唯一节点、保留所有不同采用边、重复边拒绝、允许无环 diamond、生产者确定性排列 dependency pins；采用证据同时绑定输入图及 host 上下文，不能只绑定 snapshot digest。没有新增 digest 域或全局 Joint 类型。

## 本地入口与信任边界

未来模块入口的概念签名为 `inspectAdoptionClosure(rawRequestBytes, trustedHostContext) -> ClosureObservation | ClosureError`。它不是当前已导出的产品 API，也不是 manifest v2 本身。严格形状见 [contract.schema.json](evidence/adoption-closure-spec/contract.schema.json)；入口 JSON 必须先经过 joint raw JSON 规则（严格 UTF-8、ASCII 键、无重复键/负零/浮点/非法 surrogate，最大深度 64），本地请求原始字节最多 **262144**。未知字段拒绝，不回退旧解析器。

`rawRequestBytes` 由 host 的配置/授权层选择并固定，不从源文件执行或发现。其字段：

| 字段 | 语义 |
|---|---|
| schema_version | 本地请求版本 1；不同于 manifest v1/v2 分派 |
| root | nodes 中一个精确 repository 身份字符串 |
| nodes | 每项 repository、完整 commit、subdir、license_paths；可选 expected_content_sha256 |
| edges | 显式 `{from,to}`；两个端点都在 nodes 中 |
| limits | 七个必需正/非负整数字段；无隐式默认，边和深度可为 0 |

身份按原字符串精确比较，不擅自 URL 归一化、别名合并或推断上游归属。第一切片一个 repository 身份只能对应一个 source unit；同身份不同 commit/subdir/许可集合/预期内容摘要拒绝 `IDENTITY_CONFLICT`，完全相同的重复节点行拒绝 `INVALID_INPUT`。不同父边引用同一节点行合法。license_paths 是 J02a 请求中的唯一路径集合，集合重排不产生冲突；这不改变通用 SourcePin.license_refs 的原有摘要规则。

同一个 repository 身份采用两个 subdir 的多单元标识不在本片；不能用任意别名绕过。需要该能力时须显式扩展 source-unit 身份协议。当前 Firstmate 与 pstack 的不同 repository 来源无需此扩展。

`trustedHostContext` 由调用模块注入，不是请求可声明字段：固定 Git binary、repository identity→离线 store 映射、隔离 worker/watchdog、不可变上下文工件引用及字节 SHA、evaluator build 摘要、受控 inspector 与结果记录接口。上下文工件包含映射/二进制身份/策略修订；真实路径只存在受控 host 工件中，不进入公开错误。引用字符串或 SHA 本身不认证 principal，调用方必须从可信宿主存储解析它们；本规格不创建认证基础设施。

## 图与输出算法

1. 严格解析并验证 node/source 路径，保留 J02a 的路径、store、Git 版本和对象约束。先检查节点冲突、root/端点、数量预算；每条原始边都消耗输入/edge 预算。重复 `(from,to)` 拒绝 `DUPLICATE_EDGE`，未知端点为 `UNKNOWN_NODE`。多种错误同时存在时实现按本段顺序失败；验收反例每次只引入一个目标缺陷。
2. root 可达集必须包含全部显式 nodes；孤立节点或 adopted 边为 `UNREACHABLE_NODE`。host 映射里可有未采用 store，但它不属于请求 nodes、不会读取。不是把请求中的孤立 adopted 项静默删掉。
3. 检查有向环（含 self-edge），失败为 `CYCLE`；允许 diamond。用拓扑 DP 计算最长 root→node 距离，root depth=0。不能因共享节点第一次通过较短路径访问而忽略后来的更长路径，也不枚举指数数量路径。
4. 所有图预检成功后，用现有受限 J02a inspector 检查每个唯一节点一次。实际复用键必须覆盖完整请求、固定 store/binary/host 上下文，不能只凭 content hash 跨身份复制观察。校验 observed pin 的 repository/commit/subdir 与请求一致；提供预期内容摘要则必须核对且 `expected_digest_checked=true`，未提供则原样保持 false。J02a 的许可/路径/对象检查仍必须执行，不能用模型中的合成观察替代。
5. 所有节点成功且预算满足后才生成 SourceSnapshot：root pin/files；dependencies 为全部可达非 root 节点的唯一完整 pin，按 `canonicalJointJson(pin)` 的 **UTF-8 字节**排序。该排序只用于新的 J02b 生产者，不进入通用 sourceSnapshotDigest；不是执行次序或权限优先级。不把依赖文件 flatten 到 root files，各节点命名空间保留。
6. 全部不同边都写入观察结果（按 canonical JSON 的 UTF-8 字节排序）；节点观察按 repository 字符串的 UTF-8 字节排列。任何失败无部分 snapshot、无 active 注册或资格标记，旧候选保持不变。

## 预算与失败

host 必须显式给出 limits，不能从来源材料覆盖。以下是本地入口的**硬上限**，不是自动启用的默认配置；调用方可设更小值：

| limit | 硬上限 | 度量 |
|---|---:|---|
| max_nodes | 257 | root + 唯一依赖；现有 SourceSnapshot 至多 256 dependencies |
| max_edges | 1024 | 原始请求边条数；duplicate 不能先去重变免费 |
| max_depth | 256 | 最长路径的边数 |
| max_total_files | 4096 | 所有唯一节点的逻辑选中文件数，含许可 |
| max_logical_bytes | 67108864 | root 逻辑文件字节 + 每条不同边的目标节点逻辑文件字节 |
| max_read_bytes | 67108864 | 本次实际读取的 Git stdout 字节总数，含元数据、重复读取、树及对象；不能仅用唯一 blob 大小代替 |
| max_wall_ms | 30000 | 整个闭包操作的单一单调时钟 deadline |

保留 J02a 单源限制：512 files、512 KiB/blob、8 MiB 逻辑文件、2 MiB tree 输出、单 Git 命令不超过 5 秒。全局约束不能放宽单源约束。diamond 可节省物理读取，却不能少计边、最长路径或关联逻辑字节。常规检查复杂度 O(V+E)，输出排序另计。

现有 inspector 不提供完整跨节点物理读计量或剩余 deadline 接口，因此产品实现必须在受控 Git/worker 边界增加该观测与全局取消；这不是本次规格已交付的运行能力。外层 watchdog 在 deadline 到达时停止本次 worker/子进程；仅在同步 inspector 调用前后比较时间不足以保证上限。失败后的清理/退出观察属于实际验收，参考模型不能证明它。

错误是严格 `{kind:'adoption_closure_error',schema_version:1,code,retryable}`，不带源路径、命令、原始异常或部分结果。新增图类 code 为 INVALID_INPUT、IDENTITY_CONFLICT、DUPLICATE_EDGE、UNKNOWN_NODE、UNREACHABLE_NODE、CYCLE、INSPECTION_MISMATCH；RESOURCE_LIMIT/SOURCE_TIMEOUT 与已有 J02a typed errors 保留。不可识别内部异常为 INTERNAL。只有 SOURCE_TIMEOUT 的 retryable=true；重试需同一输入/预算与新的完整观察，不继续拼接部分结果。

## 结果与证据关联

严格成功结果为 `adoption_closure_observation`，**不是 qualified/adopted/active 回执**：

- snapshot 与使用既有 `osstack.joint.source-snapshot.v1` 算出的 snapshot_digest。
- provenance：精确请求原始字节的 raw SHA-256、host_context_ref、该上下文工件精确字节的 raw SHA-256、evaluator_build_digest。没有新 domain；不得冒用 recovery proof 或 context_config_digest 的不同语义。
- node_records：每个节点的 inspection_ref、既有 inspection_digest、原值 caller_asserted 与 expected_digest_checked；引用必须解析为本次可信宿主记录，不能相信来源自报。
- 完整边列表和上述七个实际 counters。模型 elapsed_ms 只是合成观察累计，实际产品必须用根操作 wall clock，不能把各节点时间求和当成真实并行耗时。

host 消费者必须重新核对原始请求 hash、上下文工件 hash/build、节点/边集合、每条真实 inspection 及 snapshot 投影，将输出精确字节留存为不可变评估工件。禁止仅按 snapshot_digest 查找并复用旧闭包结论。`R→B,R→C,B→D` 与 `R→B,R→C,C→D` 的相同 pin 集可以同 snapshot digest，但图输入及证据关联不同，必须分别评估；即使拒绝 diamond 也不能解决这个差别。配置空白/顺序变动也改变 request hash，但新生产者快照仍可一致，不影响旧快照摘要规则。

如果未来需要独立流转、跨进程接受 closure certificate，再另设全局契约及认证审查；本片只定义本地结果和现有不可变工件关联。记录字符串与模型输出不得自动授予 J03 编译、trial 或主机权限。

## 可执行规格与验收边界

[14 组固定样例](evidence/adoption-closure-spec/cases.json) 覆盖：输入重排、旧数组兼容、链、diamond、重复边、同身份冲突、cycle、最长路径、孤立采用项、同成员不同拓扑、边预算、未采用源变化、依赖读取失败、同身份多子目录限制。每项固定成功摘要/成员/计量或固定错误；失败不得返回部分结果。额外单元检查覆盖严格原始 JSON、未知授权字段、大小上限、独立预算、预期摘要与 caller_asserted 不升级、错误/成功 envelope 未知字段。

在本文所在目录执行。Python 3 的隔离环境需已安装 `jsonschema`。

```sh
python3 -I -B evidence/adoption-closure-spec/test_reference_model.py -v
python3 -I -B -O evidence/adoption-closure-spec/test_reference_model.py -v
```

模型没有 Git 读取、真实取消、实际预算计量、host principal 或不可变存储行为。其成功是规格内部一致性，不能给准备包 C30 的未执行例倒填产品结果。模型作者与预期作者相同；真正产品候选仍须独立合格作者在候选前冻结 oracle，实际运行 J02b 入口并留存失败与变异结果。

## 下一步文件边界与前置条件

本次只新增本规格和专属模型/夹具/证据，不改中央 gates、ledger 或 protocol。未来源码 owner 独占 `packages/skill-registry/src/source-snapshot.ts` 及邻接测试，先做离线闭包/受控计量；manifest.ts 的显式 v2 分派另片，旧 v1 defaults/unknown strip 不变。J03、全局 Joint schema、认证设施和 active 注册不在本片写集合。

本规格确定 C30 的图和投影选择，不解除 `J01.contracts` 与本切片 O06。产品开工/合入由主入口依据真实门槛证据决定，不能因本规格合入或参考模型通过而开启运行时。
