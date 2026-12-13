# P0 双轨安装代

本地隔离根由管理端独占受管路径。目录的上级由调用者控制。P0 防误操作、混代和更新进程中断。同一账户有能力重新授权或伪造来源，收据无法证明作者身份。无后台服务，无自动回收。后续信任模型仅在 `verify_source`、`Store.activate`、`acquire_generation` 三处演进。

## 管理入口

使用 Python 3.9+ 标准库、本地 Git 和 Node 24。以下命令从代码根运行，路径变量均为调用者提供的隔离路径。包输出须为新文件。

```sh
python3 -B -m apps.admin build --track publicP --source "$P" --ref "$TAG" --out "$PKG" --json
python3 -B -m apps.admin sync --root "$TARGET" --r "$R" --p "$PKG" --profile public --json
python3 -B -m apps.admin sync --root "$TARGET" --r "$R" --p "$PKG" --profile public --apply
python3 -B -m apps.admin status --root "$TARGET" --json
python3 -B -m apps.admin rollback --root "$TARGET" --to "$GEN"
```

- `build` 导出 R、publicP 或 privateP 的规范 JSON 单包。公开内容在导出和装配时均跑四道[准入门](admission.md)。本地包包含 descriptor、按路径编码的 base64 files 和 descriptor 摘要 receiptRef，拒收裸目录。
- `sync` 默认只读比较来源和规则。首次指定 R、publicP，之后仅指定变更轨，其他轨从同一旧代取回。Git 输入分别用 `--r-ref`、`--p-ref`、`--private-ref` 固定 HEAD、完整提交或标签。仅 `--apply` 构建封存并发布，完全相同则空跑。个人组合加 `--profile personal --private "$PRIVATE" --private-digest "$PIN"`，PIN 为独立确认的私包 receipt.content。缺失或错配报 private-pack-missing / private-pack-invalid。显式切回 public 去掉私包，禁止携带个人层或私域对象。
- `status` 校验选中代并返回来源和视图摘要。当前指针或历史记录损坏时返回 error 和 lastVerified。后者按序号降序查找意图与尾记均完整一致、且通过启动核验的代，仅供诊断。仅当当前指针与意图一致、序号通过检查且尾记缺失时，`--recover` 才能补写尾记。已有尾记不匹配报 invalid-tail，禁止覆盖。
- 指针损坏、丢失或历史损坏时可显式执行 `rollback --to "$GEN" --repair`。修复在锁内复核现场，保留损坏记录供诊断，后续 status 仍会报告历史损坏。普通回滚和修复均重新装配核验目标并烟测，发布新序号和操作 ID。
- 命令返回 0 或 2，`--json` 输出单行 JSON，含 ok、impact、next，失败带 error。activation-conflict 需重新预览，pointer-busy 需解除占用，switch-unknown 先查状态。无脚本执行动词。

## 来源及装配

R、publicP 和 privateP 共用 Git LFS 指针检查。Git blob、本地包及解码后的文件含未物化的 LFS 指针头时，build 和 sync 均报 lfs-pointer，拒绝导出和物化。

Git 源为干净仓库根。按轨固定 `tracks/{R,publicP,privateP}/`，读取 manifest.json、lock.json 和 files/ 中清单列出的普通 blob。先检查暂存、未暂存和未跟踪项，再以完整提交运行 ls-tree 和 cat-file，构建不读工作树字节。R 与 publicP 可同仓不同提交。各自收据固定 track、commit、tag、规范锁摘要、builder、platform、options、清单摘要 content。清单含 pack、[records 与 approvals](admission.md)、rules，以及 R 的 provides 或 P 的 requires。records.path 相对 files/，包 ID 唯一，公开域用 public，个人域用 overlay。合成源见 [fixture.py](../tests/activation/fixture.py)。

协议、Show/v1、FrameState/v1 和 Three.js 版本精确匹配，R 的 lock.three 同时匹配仓内 web 锁。P 的能力须为 R 所提供能力的子集。R 提供 `asset://public/runtime/frame`，必须与本地受审求值器逐字节一致。publicP 的 sample 含 show、alignment 两个本包 URI 与 audioId。安装合并 catalog，解析 preview 闭包，编译产品、卡、个人和可选调用方 work 规则，验证 explain 来源和槽位资产。S0 compile_show 编译候选样片，Node 对每段首末帧正向和逆序 evaluateFrame，校验 Stage/Page 切换和局部帧。页使用绑定组合摘要的合成输入，无 GPU、联网或运行任意包脚本。

## 目录、锁与恢复

| 路径 | 契约 |
| --- | --- |
| AGENTS.md、state/install | 固定公开引导和安装 ID。既有同名未受管项拒绝覆盖 |
| managed/objects/&lt;domain&gt;/&lt;id&gt; | 完整资产记录寻址，含内容散列、域、许可和来源。独立物化，同域同记录复用 |
| managed/generations/&lt;id&gt;/ | manifest.json 固定组合及 rules、catalog、offline、receipt 四份 JSON 摘要。代 ID 即规范清单 SHA-256，封存后不改 |
| managed/activations/&lt;operationId&gt;/ | intent.json 固定已核验目标和切换边，complete 在替换后写入相同的规范指针字节 |
| managed/current.json | 唯一生效点。schema=current/v1、installId、seq、currentGen、previousGen、operationId、manifestRef。安装和操作 ID 为 32 位小写十六进制，代和清单为 64 位，首装或显式修复的上代为空 |
| state/activation.lock | 固定旁路文件，永不替换或删除。短锁保护发布重命名、选代与 CAS |
| state/leases/&lt;gen&gt;/&lt;job&gt; | 每个消费者自持原生锁，PID 仅诊断。退出或崩溃释放锁，留存文件不代表存活 |
| state/attempts/ | 尽力记录失败与恢复，磁盘满可能无法写入，永不选代 |
| works/、inbox/ | 管理端不扫描、不创建、不改写 |

同卷唯一暂存区完成重活、空间与写入检查。macOS 文件 0444、目录 0555。Windows 对文件设只读并实测写打开失败，对新代目录 DACL 禁新增文件和子目录并实测创建失败，所有者保留恢复 DACL 的能力。限制无法生效时拒绝发布。原生 NTFS 验证待 J16。

选代逐条核验激活记录，隔离空目录和坏记录。当前操作损坏时拒载。当前序号小于已完成记录的最大序号，或与另一已完成操作同序号，报 seq-regression。新操作从可核验的最高序号加一，替换前中断的意图也保留序号。单独有效的意图或尾记只能保留序号，不能作为 lastVerified 依据。

锁内比较安装 ID、序号和当前代，防止 A→B→A 与双写丢轨。无指针仅允许已初始化且无激活历史的首装。刷新意图、同目录临时指针和支持的平台目录后替换。POSIX 用 flock、os.replace。Windows 用 LockFileEx、CreateFileW 共享读写删短句柄，首装 MoveFileExW，覆盖 ReplaceFileW。占用按 10/25/50/100 ms 有界退避，失败先重读比对完整指针含 seq 和 operationId，结果不明即停。绝不先删指针。旧指针有效忽略孤儿候选，已替换以新指针为准。损坏拒载，不扫描代目录猜测。原子可见性、进程崩溃恢复已分开演练，未做真实断电测试，不承诺断电持久性。

## S2B1 / S2B2 消费

`distribution.launcher` 提供 `with acquire_generation(root) as session` 或显式 `release_lease(session)`。锁内读指针并关闭、建租约后解锁，启动核验清单、规则、离线引用和对象。使用 session.view 与 session.session_id 固定会话，懒读 `session.asset(uri, purpose="preview")` 重新校验 SHA-256，不再访问指针。异步请求按会话路由，子进程须自持租约或随作业终止。`open_work(session, pin, work_id, variant_id)` 调用 WorkPin.validate，回退后代不符报 generation-missing，其他绑定不符报 pin-mismatch。规则通过 query_rules(session)、explain_rule(session, key) 查询。verify_generation(root, generation_id=None) 只核验，不为长作业持租约。

## 离线验证

```sh
sh scripts/mh-check.sh --suite activation
python3 -B -m tests.activation.test_budget
python3 -B -m tests.activation.windows_j16_pack "$OUT"
python3 -B -m tests.activation.windows_j16_pack "$OUT" --check
```

J10 覆盖双写与 ABA、选代并发、旧预览与子进程崩溃、外部占用、缺对象、权限不足、磁盘满、暂存后退出、替换后退出、不兼容、内容篡改、未受管冲突、回滚后开新作。J9 冷装预热后连续 20 次改变 10 KiB 内容，完整执行闭包、烟测和发布。报告各阶段与首次打开 p95、最大切换、冷装、空跑和退避。构建至激活 p95 ≤ 5 s，取锁请求至指针可读每次 ≤ 200 ms。

J16 为 DEFERRED_WINDOWS。将离线目录置于 Windows x64 本地 NTFS 短路径，预装 Python、Git、Node 后运行 run-j16.cmd，保留输出及退出码。真实共享、拒删、排他句柄和进程恢复须在当地验收。非 Windows 运行 run_j16.py 返回 2。
