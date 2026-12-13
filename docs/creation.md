# 创作与作品事务

本阶段从仓根用 `python3 -B -m apps.creator.entry` 调用下文的 `magic`。Python 3.9+ 仅用标准库，预览还需 Node、锁定的 R 轨和硬件浏览器。正式命令显式给出互不嵌套的实体目录 `--root WORKS --generation GEN`，除 doctor 外还需 `--work ID --variant ID`。ID 以小写字母开头，仅含小写字母、数字、下划线、短横线。路径使用物理路径，拒链接、设备名和大小写别名。加 `--json` 得到单行回执，成功退出 0，失败退出 2 并给出 code、字段或详情。

## 固定代和命令

S2B1 用 [固定假代夹具](../tests/work/fixture.py) 模拟安装端。GEN 提供 `generation.json`（FixtureGeneration/v1）、与 runtime_id 摘要一致的离线 `host.mjs`、public 目录和个人代的 overlay 目录。清单包含代 ID、策略版本、包锁、profile、四层规则原文、安装记录和 runtime 版本回执。由受信任的安装侧提供，按 [准入契约](admission.md) 重建 Catalog 和 GenerationView。正式预览只运行该代的预构建包。当前示例宿主提供纸灯资源句柄，外部资产只经显式槽位或引用进入闭包。真实激活、交付和人工接受归后续集成。

| 动词 | 主要参数和结果 |
|---|---|
| new | 初始 rev 1，绑定 WorkPin，创建文稿骨架。可给 --width、--height、--fps 30000/1001、--theme 和重复的 --slot，默认 1920×1080、30、set.backdrop。 |
| variant | --source ID --from-rev N 从指定历史版本分出目标版，复用输入和有效对齐，清空接受、计划和交付。可同时改宽高，随后导入匹配的 show。 |
| show | 查修订、输入变化、失效项、接受、交付及固定代。--rules 可加 --explain preview.scale 追溯各层理由。--check 即时复查。 |
| catalog | 按固定代显示槽位、绑定卡、能力、许可和 allowedPurposes。--slot ID 限定槽位。 |
| import | --kind source/script 接收 UTF-8 txt/md，audio 接收标准 PCM WAV，alignment 接收 YAML/JSON/SRT，show 接收 Show/v1 YAML，metadata 接收有 title 的 JSON。以上均用 --file。media 加 --file 和 --uri asset://work/name 导入 PNG/JPEG/WAV，public 用 --uri 指向已核准的公开资产。加 --reference 才主动引用。 |
| align | 使用已导入表，或 --file 提交人工修正。按主轨样本坐标列出重叠与重名，歧义未消除时保留原修订。SRT 映射为 cue1、line1、speaker 等句级句柄，回执保留原文。对接其他资源句柄用修正表。无词级高亮。 |
| plan | 从已提交的 show、主轨和对齐重跑 S0，返回正式快照、分镜、闭包、CompileReport 和失效项。 |
| preview | --frames 0 210 0 顺序返回可回拖的 PNG（Base64）及审阅信息，默认第 0 帧。审阅结果不能直接交付。 |
| check | 只读校验依赖、规则、内容、母带长度和补静默时长，逐帧检查黄金两秒，回报切点、首尾帧图像摘要及布局。 |
| adopt | --to GEN2 默认或 --dry-run 只比较依赖与失效范围，--apply 提交新绑定，保留历史，禁止跨 profile。 |
| doctor | 检查目录隔离和权限、代与槽位、R 轨浏览器及预构建包版本回执、P 轨包与资产。已有本地模块时额外用 recipe 核验，不安装或联网。 |

variant、import、align、adopt 均要求 `--expected-rev N`。典型顺序为 new、import script、import audio、import alignment、align、import show、plan、preview、check。每次写入使用上次回执的 rev。音轨 ID 取完整 SHA-256 的 Base32 编码并加字母前缀。对齐表如声明 audioId、sampleRate、samples，必须与主轨相同，缺省时绑定本次主轨。示例 show 和 cues 参见 [S0 契约](../contracts/show/README.md)。

[commands.py](../apps/creator/entry/commands.py) 的 BUILTINS 由 S2B2 静态导入并绑定 voice、prepare、cover、accept、render、archive 的解析器注册函数。禁止扫描脚本。可选对齐端口见 [AlignmentService](../core/ports/creation/alignment.py)。

## 修订与失效

每件作品的 objects 保存输入和不可变修订，按 SHA-256 读回核验。同目录暂存、fsync、原子替换。work.json 只记录 rev 和修订摘要历史。全作品共享短写锁，锁内比较 expected_rev，冲突报 cas-conflict，长作业可通过 commit 的 candidate 参数留到独立 candidates 目录。横竖版共享字节，分版后的选择独立。读取或检查不自动接受。

- 文稿或主轨变化使对齐和下游失效，文稿也影响封面。换音后旧表报 realign-required。
- show 灯光和引用资源变化只影响 plan、preview、check、final。未引用资源不影响接受。
- 标题元数据影响 cover、final。规则或运行时变化影响计划和封面两支。
- 调用 validate_formal_snapshot 和 assert_delivery_eligible 时始终从当前已提交修订重取输入，验证 WorkPin 和 final-render 闭包，重新编译并逐字段核对完整快照。草稿标记、替换计划、过期修订或任意计划路径均不能代替正式来源。此门验证来源，后续交付端另验人工接受。

常见错误包括 arguments、invalid-id、unsafe-path、unsafe-file、path-collision、digest-mismatch、audio-mismatch、invalid-cue、compile-error、missing-slot、purpose-denied、pin-mismatch、uncommitted-snapshot 和 runtime-error。

## 脏树预览

用 `magic preview --dev --dev-root "$(pwd -P)" --root "$SYNTHETIC" --work sample --variant wide --frames 24 --watch --json`。SYNTHETIC 是系统临时目录下以 magic-synthetic- 开头的独立实体目录。sample/wide 内只需合成 show.yaml、alignment.yaml 和含 schema 为 SyntheticWork/v1、audioId 与对齐一致的 synthetic.json。参见 [实测夹具](../tests/draft/hot.test.mjs)。

开发根必须是当前开发代码根，不接受 --generation。--watch 每 50 ms 检测获准文件并逐行输出，Ctrl-C 退出。省略时返回指定帧。只在源模块图变化时重建离线包，时间输入变化只重编计划。同一浏览器进程使用独立临时配置、内存缓存和隔离页面，按 buildSeq 换整份草稿，丢弃迟到结果。失败时保持上一份成功画面、显示已过期及错误。DOM 水印和响应均带 DRAFT，模式 dev-draft、draft 为真、deliveryEligible 为假。开发会话只暴露 seek 和 changed，不写作品或注册正式服务。
