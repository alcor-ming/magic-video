# Magic Video vNext 必验旅程

长效卡 `t-002`，目标线 `vnext`。阶段 0–2 和正式公开轨装配已完成。J0–J14 已实现，J15、J16 保留原生 Windows 验收。双轨安装、交付和回滚由 `tests/deployment/` 联验。首列归属卡提供基础套件，后续归属卡复跑并补证集成行为。按卡选择对应目录，未落地的必验项不得跳过。独立取证见 [验证技能](skills/verify-magic-video/SKILL.md)。

| 旅程 | 归属卡（按实施顺序） | 标准测试套件 | 状态 | 必证可观察结果 |
|---|---|---|---|---|
| J0 | S00/b-069 | `tests/skeleton/` | IMPLEMENTED | 公开树保留原始 Apache-2.0 许可，零旧实现、零 LFS 指针或过滤器。仓外双因子分派在旧树、新树分别执行各自检查，混杂树、缺标记、伪标记或坏 schema、缺入口均被阻断。新线脱离 Git 元数据也能全检。 |
| J1 | S0/b-070 | `tests/host/` | IMPLEMENTED | 离线构建 R 轨并冷启，Three ESM 单实例、单 WebGL2 上下文。绘制上下文和 CDP 双重 GPU 取证，SwiftShader、WARP 和未知后端不得计入硬件跑分。缺资源定位到项。 |
| J2 | S0/b-070、S2B1/b-074 | `tests/contract/`，S2B1 加 `tests/work/` | IMPLEMENTED | `@cue` 与整数版编译等价，含 30000/1001 帧率。音频延后 0.3 s 下游按依赖平移。歧义、越界、撞帧、坏引用及漏页报到源字段。 |
| J3 | S0/b-070、S1/b-071 | `tests/host/`，S1 加 `tests/stage3d/` | IMPLEMENTED | 冷跳 0、209、210、269、270、359 帧。黄金 0–2 s 主角与钩子可读，动态子卡按 localFrame 求值，换人时头像抑牌与恢复正确。跨切点字幕不断句，过期请求无残影，保留最终合成图。 |
| J4 | S1/b-071 | `tests/stage3d/` | IMPLEMENTED | PNG 生成 2–5 mm 闭合纸板内核，孔洞、细发和侧壁可辨。RGB 扩边、覆盖率 mip 和 4×MSAA A2C 在推镜 `[90,165)` 及斜视无明显闪烁，投影非矩形，抬脚时接触阴影衰减。 |
| J5 | S1/b-071 | `tests/stage3d/` | IMPLEMENTED | 昼暮夜三灯各 9 通道 AOV，同机位日光未遮挡样卡及脸内 ΔE00 中位 ≤3、p95 ≤6。跨层 Gobo 窗影扫脸仍见明暗、眼部可读，留存亮灯与景深取舍的人审意见。 |
| J6 | S1/b-071 | `tests/stage3d/`、`tests/performance/` | IMPLEMENTED | Mac ANGLE/Metal 实机 360 帧顺乱序与冷跳重放解码 RGBA 零像素差，5400 帧无泄漏或上下文丢失。preview p95 ≤32 ms，final 端到端 p95 ≤120 ms 且均值 ≤100 ms，分段报数。 |
| J7 | S2A1/b-072 | `tests/admission/` | IMPLEMENTED | `asset://` 下 public、overlay、work 三域解析无回退，拒路径别名，衍生限制取并集。正向清单、静态扫描、递归二进制检查、人工缩略图核准四门放行公开样本，阻断受限内容、嵌套泄漏、EXIF、SVG 外链、LFS 指针和未知格式。 |
| J8 | S2A1/b-072、S2A2/b-073、S2B1/b-074 | `tests/policy/`，S2A2 加 `tests/activation/`，S2B1 加 `tests/work/` | IMPLEMENTED | B2/B3 边界取交集、类型默认值分层、槽位按 ID 绑定、具名章节追加。`--rules --explain` 追溯来源，代视图可重现。越权放宽、槽位冲突、能力缺口及个人配置缺私包均阻断。 |
| J9 | S2A2/b-073、S2B2/b-075 | `tests/activation/`，S2B2 加 `tests/delivery/` | IMPLEMENTED | `magic-admin build/sync/status/rollback` 从干净来源预览差异，R、P 单更和双更均可同卷原子激活、回滚。20 次小于 5 MiB 的热增量构建至激活 p95 ≤5 s，指针切换 ≤200 ms。 |
| J10 | S2A2/b-073 | `tests/activation/` | IMPLEMENTED | Mac 隔离根 13 类故障矩阵全过，涵盖双写抢锁、进程中断、锁冲突、长预览租约、缺对象或坏字节拒载、未受管同名目录拒写和回退后打开新作品。 |
| J11 | S2B1/b-074、S2B2/b-075 | `tests/work/`，S2B2 加 `tests/delivery/` | IMPLEMENTED | 新建、分版、主动导入与主轨校正可复现。Work 共享输入以修订号 CAS 单写，并发无踩踏。换音触发语义重编并精准失效相关对齐、计划与接受项，改灯保留对齐。 |
| J12 | S2B1/b-074、S2B2/b-075 | `tests/draft/`，S2B2 加 `tests/delivery/` | IMPLEMENTED | `magic preview --dev` 脏树保存到同帧可见目标 p95 ≤2 s，支持同帧撤回、查规则、采用依赖、离线预览与检查。DRAFT 水印与结构化标记齐全，草稿进入 accept/render 硬失败。 |
| J13 | S2B2/b-075 | `tests/providers/` | IMPLEMENTED | 合成语音、转录或对齐、声音母带、精灵图、封面五类 Provider 离线假服务覆盖拒绝、取消、迟到、幂等防重与坏产物。seek 不重新生成，stageCandidate 经宿主显式 accept 后按需重新对齐。 |
| J14 | S2B2/b-075 | `tests/delivery/` | IMPLEMENTED | 断网、零 Provider 和第三方 Skill，从本地成品音轨走通规划、检查、封面、人工 accept、交付计划与收据核验、归档复读。唯一主轨脉冲无双播或漂移，接受绑定 final，开发夹具和降档预览禁止交付。 |
| J15 | 延后 Windows · W-GPU（S1/b-071 供包） | `tests/host/`、`tests/stage3d/`、`tests/performance/` | DEFERRED_WINDOWS | 原生 Windows 物理 GPU + ANGLE/D3D11 离线重放 J1、J3–J6，与 Mac 对齐支点、字幕与色卡，独立满足 J6 整帧预算。 |
| J16 | 延后 Windows · W-FS（S2A2/b-073 供包） | `tests/activation/` | DEFERRED_WINDOWS | 原生 Windows 本地 NTFS 以真实共享和排他句柄重放 J9–J10。长预览旧读者受租约保护，正常原子切换和回滚可用，异常可在进程重启后恢复。 |

## 决策锁

- D1 采用 P0 轻量原子代。`managed/current.json` 是唯一生效点，短锁防 ABA，租约保护旧读者。P1 仅留演进接口。
- D2 R 轨按代精确锁定 Three.js 和同包 addons，约每月独立评估候选版本。
- D3 ESM 源码由开发侧预构建成离线包。公开树零 LFS 依赖。
- D4 阶段 3 独立授权后新建干净私有单仓 `magic-video-private`。切换前必须取得 J15、J16 两份原生收据。
- D5 画质底线不可降。按镜头冻结预算取舍，保留同机位对照和人审结论。

## 写入边界

仅 S00 使用全树范围。后六卡按各自绑定白名单写入下列区域和自有测试、文档。根文件、线路标记、验证技能与门禁保持固定。契约缺口交所有者单独修订。

- S0 拥有 show/frame 契约、timeline、宿主与构建、Web 依赖锁、Stage3D contract/evaluate、R 轨运行时和替身示例。
- S1 拥有 Stage3D 编译、世界、材质、灯光、相机、渲染、诊断及纸灯切片资源。
- S2A1 拥有资产、策略、代视图契约及准入，冻结 `GenerationView`、`ResolvedAsset`、`EffectiveRules`、`WorkPin` 和错误语义。
- S2A2 独占 `apps/admin/`、`contracts/activation/`、`core/store/generations/`、`distribution/{launcher,assembly}/`、`tests/activation/` 与代夹具。
- S2B1 与 S2A2 并行，独占 `apps/creator/{entry,workflow}/`、`contracts/work/`、作品域与存储、导入、创作端口、`web/dev/`、`tests/{work,draft}/`。只读消费视图，用固定假代验证。
- S2B2 在并行卡合流后接手 `apps/creator/entry/commands.py`，补齐交付、Provider、接受、收据及归档，使用真实安装代和作品事务复验。
