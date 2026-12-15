# 本地 Provider 与候选

沿用[创作入口](creation.md)的 Work、Variant、安装根和修订参数。只有显式选择已审的本地实现才执行。内置 `offline-test` 仅演练协议，使用合成音、单句表、原样母带和色块。无脚本扫描、网络调用、凭据或 Skill 发现。正式本地 WAV 路径可完全省略 Provider。

| 动词 | capability | 输入 | 固定输出槽 |
| --- | --- | --- | --- |
| voice | speech.synthesize | script | master.wav |
| align | speech.transcribe | audio | alignment.json |
| align | speech.align | audio、script | alignment.json |
| prepare | sound.master | audio | master.wav |
| prepare | sprite.build | script | sheet.png、sheet.atlas.json |
| cover | cover.compose | metadata、script | cover.png |

## 一次请求

`voice --provider offline-test --idempotency-key voice01 --expected-rev 3` 返回 candidate 摘要，rev 不变。查看候选后使用 `accept --target audio --candidate "$C" --expected-rev 3`。采用新主轨后用新修订调用 `align --provider offline-test --capability speech.align --idempotency-key align02 --expected-rev 4`，再 `accept --target alignment --candidate "$A" --expected-rev 4`，或直接 `align --file correction.json --expected-rev 4`。对齐表的 speaker、text、cue 还须匹配作品 Show。prepare 同样显式传 --capability。其他采用目标为 sprite、cover。adopt 只切换作品依赖。

1. describe 和 validate 核对 [Provider/v1](../contracts/provider/protocol.py) 的能力、输入和输出槽。转录不读取文稿，对齐单独协商并使用 AlignmentService。服务只接收不可变字节、输入摘要和键，返回槽名到字节的映射。精灵图还可事先协商 sheet.jpg 或 sheet.jpeg。禁止额外路径、别名、链接与非字节值。授信来自宿主内置清单，进程内协议不提供恶意代码沙箱。
2. execute 前在作品 candidates 下原子登记请求。幂等键在同一 Work 唯一，1–128 个 ASCII 字母、数字、下划线或短横线。同键同请求复读已核验候选，换请求报 idempotency-conflict。被拒绝报 denied。原参数加 --cancel 登记取消，迟到报 late-result。中断或执行后结果不明保留 unknown-billing，禁止盲目换键重试，先独立核账。
3. verify 检查 LFS、WAV、PNG、JPEG、图集边界及主轨坐标、重叠与重名。stageCandidate 按内容摘要只写独立候选区，保留来源、能力、幂等键、绑定和产物摘要。采用时再读字节并比对 Work、Variant、相关输入、规则和运行时，过期报 stale-candidate。最终由宿主提交 CAS。渲染和回拖不执行 Provider。

离线验证用 `sh scripts/mh-check.sh --suite providers`。
