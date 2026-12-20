# 创作与作品事务

本阶段从仓根用 `python3 -B -m apps.creator.entry` 调用下文的 `magic`。Python 3.9+ 仅用标准库，预览还需 Node、锁定的 R 轨和硬件浏览器。正式命令显式给出互不嵌套的实体目录 `--root WORKS --generation GEN`，除 doctor 外还需 `--work ID --variant ID`。ID 以小写字母开头，仅含小写字母、数字、下划线、短横线。路径使用物理路径，拒链接、设备名和大小写别名。加 `--json` 得到单行回执，成功退出 0，失败退出 2 并给出 code、字段或详情。

## 固定代和命令

S2B1 用 [固定假代夹具](../tests/work/fixture.py) 模拟安装端。GEN 提供 `generation.json`（FixtureGeneration/v1）、与 runtime_id 摘要一致的离线 `host.mjs`、public 目录和个人代的 overlay 目录。清单包含代 ID、策略版本、包锁、profile、四层规则原文、安装记录和 runtime 版本回执。由受信任的安装侧提供，按 [准入契约](admission.md) 重建 Catalog 和 GenerationView。正式预览只运行该代的预构建包。示例宿主默认提供纸灯资源句柄，也可通过资源清单绑定离线舞台。真实激活、交付和人工接受归后续集成。

| 动词 | 主要参数和结果 |
|---|---|
| new | 初始 rev 1，绑定 WorkPin，创建文稿骨架。可给 --width、--height、--fps 30000/1001、--theme 和重复的 --slot，默认 1920×1080、30、set.backdrop。 |
| variant | --source ID --from-rev N 从指定历史版本分出目标版，复用输入和有效对齐，清空接受、计划和交付。可同时改宽高，随后导入匹配的 show。 |
| show | 查修订、输入变化、失效项、接受、交付及固定代。--rules 可加 --explain preview.scale 追溯各层理由。--check 即时复查。 |
| catalog | 按固定代显示槽位、绑定卡、能力、许可和 allowedPurposes。--slot ID 限定槽位。 |
| import | --kind source/script 接收 UTF-8 txt/md，audio 和 voice 接收标准 PCM WAV，envelope 接收干声包络 JSON，alignment 接收 YAML/JSON/SRT，show 接收 Show/v1 YAML，resources 接收 ShowResources/v1 JSON，metadata 接收有 title 的 JSON。以上均用 --file。media 加 --file 和 --uri asset://work/name 导入 PNG/JPEG/WAV/TTF/OTF/WOFF2，public、overlay 只用 --uri 指向同域资产，overlay 仅限个人代。三者可加 --reference 主动引用。 |
| align | 使用已导入表，或 --file 提交人工修正。按对齐轨样本坐标列出重叠与重名，歧义未消除时保留原修订。SRT 映射为 cue1、line1、speaker 等句级句柄，回执保留原文。对接其他资源句柄用修正表。逐字校正表启用高亮和词锚。 |
| plan | 从已提交的 show、主轨和对齐重跑 S0，返回正式快照、分镜、闭包、CompileReport 和失效项。 |
| preview | --frames 0 210 0 顺序返回可回拖的 PNG（Base64）及审阅信息，默认第 0 帧。审阅结果不能直接交付。 |
| check | 只读校验依赖、规则、内容、母带长度和补静默时长，逐帧检查黄金两秒，回报切点、首尾帧图像摘要及布局。 |
| adopt | --to GEN2 默认或 --dry-run 只比较依赖与失效范围，--apply 提交新绑定，保留历史，禁止跨 profile。 |
| doctor | 检查目录隔离和权限、代与槽位、R 轨浏览器及预构建包版本回执、P 轨包与资产。已有本地模块时额外用 recipe 核验，不安装或联网。 |

variant、import、align、adopt 均要求 `--expected-rev N`。典型顺序为 new、import script、import audio、import alignment、align、import show、plan、preview、check。每次写入使用上次回执的 rev。音轨 ID 取完整 SHA-256 的 Base32 编码并加字母前缀。对齐表如声明 audioId、sampleRate、samples，必须与对齐轨相同，缺省时绑定本次对齐轨。示例 show 和 cues 参见 [S0 契约](../contracts/show/README.md)。

[commands.py](../apps/creator/entry/commands.py) 的 BUILTINS 由 S2B2 静态导入并绑定 voice、prepare、cover、accept、render、archive 的解析器注册函数。禁止扫描脚本。可选对齐端口见 [AlignmentService](../core/ports/creation/alignment.py)。

## 干声、母带和包络

使用 `import --kind voice --file voice.wav` 绑定干声，`import --kind audio --file mix.wav` 绑定播放和交付母带。两者可分别修订，规划要求样本数、采样率一致。对齐使用 voice 回执的 audioId，未导入 voice 时使用 audio。对齐表的 chars、words 及词锚示例见[字词对齐](../contracts/show/README.md#字词对齐)。

可用 `import --kind envelope --file envelope.json` 导入独立干声的定点包络。JSON 含 `voiceId`（干声 audioId）、`stepSamples`（正整数步长，48 kHz 下 480 对应 10 ms）和 `rms`（0 至 32767 的整数数组，长度为样本数除以步长向上取整）。计划 voiceEnvelope 给出 sampleRate、stepSamples 和 rms。更换干声会解除旧包络绑定。

## 离线舞台

用 `import --kind overlay --uri asset://overlay/set/wall --reference` 引用个人代资源。作品自己的 PNG/JPEG 先用 `import --kind media --file actor.png --uri asset://work/actor` 导入。再用 `import --kind resources --file resources.json` 提交 UTF-8 清单。下例省略了其他可选映射，句柄与 Show 的资产 ID 对应。

```json
{
  "schema": "ShowResources/v1",
  "texts": {"opening": "开场了", "series": "纸艺 · 01"},
  "brand": {"textRef": "series", "dots": ["#9d443c", "#236a63"]},
  "speakers": {"host": {"displayName": "小栗", "portrait": "asset://work/actor"}},
  "stages": {"room": {"type": "layered-stage", "layers": [
    {"uri": "asset://overlay/set/wall", "role": "bg", "z": -3}
  ]}},
  "actors": {"guide": {"uri": "asset://work/actor", "speakerId": "host", "height": 2.4,
                       "faceBox": [0.22, 0.25, 0.78, 0.53],
                       "faceMetrics": {"foreheadY": 0.18, "chinY": 0.53, "eyeBox": [0.27, 0.27, 0.73, 0.34]}}},
  "pages": {"notes": {"type": "card-page", "title": "小剧场", "subtitle": "纸艺",
                      "cards": [{"title": "灯面", "body": "薄纸透光", "enterFrame": 0}]}}
}
```

字体先用 `import --kind media --file bold.ttf --uri asset://work/bold` 导入，再在清单中加入 `"fonts":{"bold":{"uri":"asset://work/bold","family":"Paper","weight":700}}`。每份上限 32 MiB。请提供有授权并覆盖所有实际文案的字形，声明字体后截图禁止系统回退。TTF、OTF 静态字重如显式声明，须与 OS/2 表一致。

`texts/speakers/stages/actors/props/pages/fonts` 均为可选对象。清单中的资产自动进入闭包，无需逐项加 `--reference`。预览和正式交付分别按 preview、final-render 校验传递依赖。图层深度、偏移和纸边厚度用舞台单位，anchorY 从底边向上归一化，faceBox 从原图左上角按比例量取。姿态 states 采用左闭右开帧区间，卡片 enterFrame 使用页内帧。完整合成示例见 [舞台测试](../tests/host/layered_stage.test.mjs)。

舞台和页面共用品牌门牌。声明 brand 后不再显示卡片 badge。公开显示名优先用 displayName，旧 name 仍可用。voiceProfile 仅供创作侧选择声线，切勿把声线代号写入公开名或文案。

导入和规划均按[资源契约](../contracts/show/README.md)校验。可按报错路径修正对应字段。分层舞台的 check 会逐帧检查，checkedFrames 记录检查帧数。预览和检查的 images 含[投影报告](../contracts/frame/README.md)。遇到遮挡，先按报告中的节点 ID 和相交框调整站位、纸牌或道具。确有意图时可在 allowedOcclusions 中给出例如 `{"target":"guest","occluder":"table","span":[90,120],"reason":"前景桌沿掠过下巴"}`，眼区与开场主角始终受保护。

### 品牌门牌与徽章

保留上例的 `dots` 即可沿用双点门牌。要换成书签式门牌，可用 `import --kind media --file compass.png --uri asset://work/compass` 导入透明徽章，再将清单中的 `brand` 替换为下列对象。只需要渐变色门牌时可省略 `emblem`。

```json
{
  "textRef": "series", "anchor": [72, 46],
  "skin": {
    "bgTop": "#fff9e9", "bgBottom": "#fbe5bc", "innerBorder": "#d29b48",
    "outerBorder": "#134f50", "primaryColor": "#134f50", "secondaryColor": "#834334",
    "pillBg": "#b44a32", "pillColor": "#fff5dc",
    "emblem": {"uri": "asset://work/compass", "size": 108, "left": -52, "top": -20}
  }
}
```

`brand.skin` 按中点「·」分隔文案，忽略空段。一段只显示主标题。两段时，若末段由 1 至 6 个英文字母、数字或 `#.-` 组成，就显示为胶囊标签，否则显示为副标题。三段及以上如「纸艺 · 光影实验室 · 03」，首段为主标题，中间各段用「 · 」连接，末段为标签。

`brand.anchor` 定位门牌左上角，徽章偏移相对该点，均按 1920×1080 设计。检查时留足徽章外凸的空间，避免盖住演员或页面保护区。使用演示外壳时，`shells[id].skin` 可单独定义相同格式的皮肤。每个外壳都要给 `dots` 或 `skin`，旧双点外壳会继承顶层皮肤。外壳的 `anchor` 优先，`brandTextRef` 须与顶层 `textRef` 一致，若两处都写皮肤则内容也须一致。

### 开场纸艺书签

将下列字段并入资源清单，Show 中的 hook 标题引用 `opening`。用 `\n` 指定分行，建议每行不超过六个汉字。单行居中，第二行的强调词下方会出现笔刷底条。省略 `accentTerms` 会强调整个第二行，省略 `hookSkin` 会恢复原开场标题。

```json
{
  "texts": {"opening": "一盏纸灯\n如何发光？"},
  "hookSkin": {
    "paperTop": "#fff9e9", "paperMid": "#f9eed8", "paperBot": "#f1e0be",
    "outerBorder": "#134f50", "innerBorder": "#b97034",
    "spineTop": "#287774", "spineBot": "#134f50",
    "textMain": "#352039", "textAccent": "#b44a32",
    "accentTerms": ["纸灯", "发光"], "brush": "#efaf72"
  }
}
```

书签沿用宿主离线字体。复用原有 `hook-burst` 节拍即可让书签绕圆眼微摆落印。默认位置为 [1068,124]，宽 726，倾角 -1.1°。预览时检查摆动两端和落印帧，整张书签须留在画面的 5%–95% 内，避开人脸、门牌和字幕。若报溢出，先缩短文案或调整分行。位置和颜色可按[资源契约](../contracts/show/README.md)调整。

### 按段换边与角色字幕

在 Show 中写 `captions: [intro, {cue: lift, side: right}, explain]`，只有 lift 强制靠右，另外两段随各自说话人的默认 side。同人换边会重新弹入，换边前的逐字屏仍需满足 0.8 秒。若报 `CAPTION_TIMING_CONFLICT`，请调整断句或换边点。

用 `import --kind media --file crest.png --uri asset://work/crest` 导入角饰，再将下列对象设为资源清单中 `speakers.host.captionSkin` 的值。省略整个 ornament 可只留花框和名字。省略整个 captionSkin 则沿用暖纸条与头像胶囊。

```json
{
  "stripBg": "#fff5dc", "stripBorder": "#226264", "stripInner": "#dfb265",
  "stripShadow": "#14283088", "textUnread": "#8c6a51", "textRead": "#06464b",
  "plateText": "#134f50", "plateBorder": "#226264", "plateAccent": "#c8903e",
  "ornament": {
    "uri": "asset://work/crest", "width": 136, "height": 112, "top": -24,
    "edgeOffset": -72, "overhang": 72, "padNear": 69, "padFar": 40
  }
}
```

按 1920 宽标注，top 从名牌顶边量，edgeOffset 从当前侧量，负值向外。overhang 表示需为外伸部分预留的宽度，padNear 和 padFar 分别为靠角饰侧和另一侧的文字内边距。右侧默认镜像角饰，含文字的图建议设 `mirrorRight: false`。先预览最长一行与换边前后帧，再用 check 确认角饰避开脸、眼和页面保护区。字段限制见[资源契约](../contracts/show/README.md#showresourcesv1)。

## 修订与失效

每件作品的 objects 保存输入和不可变修订，按 SHA-256 读回核验。同目录暂存、fsync、原子替换。work.json 只记录 rev 和修订摘要历史。全作品共享短写锁，锁内比较 expected_rev，冲突报 cas-conflict，长作业可通过 commit 的 candidate 参数留到独立 candidates 目录。横竖版共享字节，分版后的选择独立。读取或检查不自动接受。

- 文稿或对齐轨变化使对齐和下游失效，文稿也影响封面。换干声后旧表报 realign-required。已绑定独立干声时只换母带，保留对齐摘要和画面计划，重新审阅、检查及接受成片。
- show 灯光和引用资源变化只影响 plan、preview、check、final。未引用资源不影响接受。
- 标题元数据影响 cover、final。规则或运行时变化影响计划和封面两支。
- 调用 validate_formal_snapshot 和 assert_delivery_eligible 时始终从当前已提交修订重取输入，验证 WorkPin 和 final-render 闭包，重新编译并逐字段核对完整快照。草稿标记、替换计划、过期修订或任意计划路径均不能代替正式来源。此门验证来源，后续交付端另验人工接受。

常见错误包括 arguments、invalid-id、unsafe-path、unsafe-file、path-collision、digest-mismatch、audio-mismatch、invalid-cue、compile-error、missing-slot、purpose-denied、pin-mismatch、uncommitted-snapshot 和 runtime-error。

## 脏树预览

用 `magic preview --dev --dev-root "$(pwd -P)" --root "$SYNTHETIC" --work sample --variant wide --frames 24 --watch --json`。SYNTHETIC 是系统临时目录下以 magic-synthetic- 开头的独立实体目录。sample/wide 内只需合成 show.yaml、alignment.yaml 和含 schema 为 SyntheticWork/v1、audioId 与对齐一致的 synthetic.json。参见 [实测夹具](../tests/draft/hot.test.mjs)。

开发根必须是当前开发代码根，不接受 --generation。--watch 每 50 ms 检测获准文件并逐行输出，Ctrl-C 退出。省略时返回指定帧。只在源模块图变化时重建离线包，时间输入变化只重编计划。同一浏览器进程使用独立临时配置、内存缓存和隔离页面，按 buildSeq 换整份草稿，丢弃迟到结果。失败时保持上一份成功画面、显示已过期及错误。DOM 水印和响应均带 DRAFT，模式 dev-draft、draft 为真、deliveryEligible 为假。开发会话只暴露 seek 和 changed，不写作品或注册正式服务。

### 双人纸雕舞台

在开发根离线运行下例。它用两人共用底稿、独立表情、可翻桌牌、灰度窗格和合成字体，
从 Show/v1 与 ShowResources/v1 编译 360 帧，并输出所选帧和实际投影。输出目录须为新目录。

```sh
node --input-type=module <<'JS'
import { paperBuild } from './tests/stage3d/paper_fixture.mjs'
import { withBrowser } from './web/host/cdp.mjs'
import { mkdirSync,writeFileSync } from 'node:fs'
import { join } from 'node:path'
const out = join(process.env.OUT,'paper-example')
mkdirSync(out)
const build = await paperBuild()
await withBrowser(open=>build.open(open,{},async session=>{
  for (const n of [0,90,132,165,210,270,359]) {
    const {png,state}=await session.capture(n)
    writeFileSync(join(out,n+'.png'),png)
    console.log(n,state.projectionReport)
  }
}))
JS
```

作者按新建分版、导入主 WAV 和可选独立干声、导入图像与字体、Show 和资源、对齐、
导入对应 voiceId 的 RMS 包络、plan、preview、check、封面和人工接受的顺序操作。
替换干声要重新对齐并导入匹配包络。只换灯光、镜头、贴片或同 URI 资源须重新检查画面。

* stage.set 指向 type 为 paper-stage 的资源。layers 至少含一个不透明 bg，receivers 至少含一个 floor。
  center 是米制 xyz，size 是宽、深。windowLight 默认 baked，禁止再给 window；
  projected 配 window.maskUri，使用无烘焙窗纹的底图和无透明度 8 位灰度 PNG。
  普通 maskUri 仅无透明度灰度 8 位默认 luma，其他默认 alpha，也可显式 maskChannel。
* day 保留原画亮度、接触影和景深，关闭暗角、亮部压缩与舞台灯。dusk 从左上方打入金色侧光，
  projected 时窗格与体积光共用同一投影。night 用暖白顶灯和桌面反光照亮室内。
  可在 bg 层写 `"exteriorBox": [0.08, 0.05, 0.46, 0.6]`，按原图左上原点的归一化 xyxy
  指定窗外范围。夜间该区只留深蓝天光，边缘柔化，坐标随图层移动。省略时整层按室内处理。
  exteriorBox 独立于 windowLight，烘焙和投影两种底图均可用。
* mid 默认只接收阴影，适合前排桌沿和茶具剪影。fg 默认投影。两者都可用布尔值 castShadow 覆盖。
* 正面原图为非交错 RGBA8 PNG，四周留五个透明像素。visibleBounds 取 alpha≥128 的紧框，
  feet 为脚底下一行的 [列,行]。height 按可见高度计米，thickness 为 0.002–0.005 米。
  backUri 的 alpha 必须逐像素相同，背字预镜像。headBox、faceBox、eyeBox 均为原图左上原点的归一化 xyxy。
  faceRig.rect 用整数像素，部件留两像素透明边。每个 states 项须重给本姿态标定，纸雕舞台的姿态 `states` 与表情 `beats` 的 `span` 均支持 `@cue`/`@word` 时间引用；`stage.actions` 同支点通道可按时间顺序声明多段不重叠动作。
* 省略 speakerLight.enabled 时，追光随黄昏或夜间权重渐入，白天不压暗听者与背景。
  显式设为 true 时白天也追光，false 全程关闭。主讲 key 1.05–1.12，听者 listener 0.55–0.70，背景 0.85，
  handoff 0.18–0.25 秒，停顿保持阈值 0.35 秒。shots 逐项对应 camera，full 取全员，
  two-shot-prop 指定 lead、partner 和 prop，closeup-punch 指定 lead，radius 取 0–5 像素。

| 报错 | 排查 |
|---|---|
| paper-plan-required | 使用同一修订的 Work 增强计划和 StageBundle |
| invalid-resources / kind-mismatch | 按字段路径检查说话人、包络、媒体类型、标定和支点 |
| visibleBounds / floor boundary / unsafe patch | 核对真实像素边界、脚线和实心区 |
| composition unreadable | 按帧号、对象对和区域调整镜头或遮挡物，眼区禁止豁免 |
| bad paper key/version | 重新从同一闭包准备，拒绝跨修订混用 |

### 让镜头直线进入桌面屏幕

在 paper-stage 的 Show 中创建 kind=prop 的桌面节点，在 ShowResources.props 按
[flat-screen 契约](../contracts/show/README.md#独立道具和转场) 定义外框尺寸和 screen 的米制矩形。
外框 PNG 通过 `magic import --kind media` 导入，在道具的 uri 引用。画透明开口时，为屏面四缘留一点余量，
以便在外框略微靠前的情况下完整露出屏幕。将 receiver 填为桌面接影面的 ID，节点 at 设置水平位置。

把镜头的 aim 对准屏面中心，静止 A 面机位放在同一条屏面法线上，使开始推屏前后的镜头连续。
B 段的 via 选 kind=portal、carrier=节点ID.screen、path.mode=approach。A 段返回时用相同 carrier，
path.mode=reverse。可用 stage.clock=holdOnPage 固定两侧运镜及 B 段期间的桌面与机位，保留全局语音和字幕。
确保 screen 的宽高比等于成片画幅。审片时检查入屏最后一帧和出屏第一帧的 screen.locked 为 true。

## 制作连续演示段

先按[演出契约](../contracts/show/README.md)声明 page 资产、帧数及 B 段。每次剪入同一个资源都给新实例 ID。
壳只在 B 段生效，给已有 portrait 的片段加 `shell: false` 可以保留单头像。下例约定
mei 在左、lin 在右，资源 shells.club 的 brandTextRef 指到本集系列牌，演员有完整眼口贴片。

```yaml
shell: {shellRef: club, left: mei, right: lin}
beats:
  - {beatId: kick, action: hook-burst, intent: impact, anchor: 6, duration: 9}
  - {beatId: push, sceneId: memory, action: insert, anchor: "@word:explain.name.start", screenIds: [window], duration: 6, sfxEvent: tick, readWindow: ["@word:explain.name.start + 6f", "@word:explain.name.start + 36f"]}
```

用资源 pages 绑定窗口。下面的第四条在 push 到达时入画，第一条被推出，侧边计数变为 1。
安排 push 在本段第 30 帧以后，阅读结束前不要切走。

```json
{
  "type": "desk-machine",
  "mode": "window-extrude",
  "title": "窗口只能装三条",
  "capacity": 3,
  "strips": [
    {"id": "day", "text": "周一"},
    {"id": "place", "text": "社团教室"},
    {"id": "task", "text": "做纸灯"},
    {"id": "name", "text": "阿梅"}
  ],
  "events": [
    {"frame": 0, "action": "insert", "target": "day"},
    {"frame": 10, "action": "insert", "target": "place"},
    {"frame": 20, "action": "insert", "target": "task"},
    {"beatId": "push", "action": "insert", "target": "name"}
  ]
}
```

要讲同一对象的位置和大小变化，用 blueprint-board 给一个节点写多组 bounds，保持 id 和 color。
要演示操作，用 sim-ui 的事件表记录输入、点击和撤回。SIM 标识常驻，模拟画面不用于真实操作举证。
片尾留足三秒给 save-card，只放一句结论和至多三条要点。先看 480×270 缩略图，再检查原尺寸。
文字溢出时改短文案或移动对象，避开字幕、系列牌与两角。离线字体还要覆盖 SIM、缺失计数数字和姓名。
可参考[合成夹具](../tests/host/pages_fixture.mjs)，设置 B099_REVIEW 为隔离产物目录后运行
`node --test tests/host/pages.test.mjs` 导出关键帧。

### A 面空间辅讲与轻浮层创作

在 `ShowResources/v1` 中可为 A 面同时组合三种辅讲手段，所有拍点均支持 `@cue` / `@word` 时间引用和 `beatId`：

1. **铰链板屏面内容**：在 `props.<id>.surfaces.<name>` 下添加 `defaultContent` 或 `feeds`（`image`、`card`、`thumbnail`、`evidence`）。非 Portal 期间直接渲染在三维屏面；进入与退出 Portal 转场时自动交棒给 B 面，无闪屏或残留。
2. **桌面道具拍点动作**：在 `show.yaml` 的 `stage.actions` 中使用 `<prop>.show`、`popUp`、`flipY`、`move`、`highlight`、`glow` 组合显隐、弹出、翻面、高亮与多段位移。
3. **前景轻浮层**：在 `stages.<id>.overlays` 中声明 `keyword-pop`、`data-contrast`、`corner-evidence`、`step-progress`、`opinion-bubble`、`pointer-callout` 六类原语。优先使用默认安全区 `slot`（避让品牌门牌、双角壳与字幕条），`pointer-callout` 的 `targetAnchor` 可直接追踪三维舞台节点支点。`check` 与预览阶段会在 GSAP 定位后强制执行脸眼区及安全区碰撞门禁。

### 自定义 GSAP 场景与版面微调导入

除 7 个内置语义模板（`mechanism-flow`、`compare-matrix`、`data-chart`、`anatomy-zoom`、`timeline-story`、`artifact-diff` 与升级版 `save-card`）外，可为单期作品离线导入自定义 HTML/SVG + GSAP 场景模块与 `layoutOverrides.json`：

```sh
magic import --root "$WORKS" --generation "$GEN" --work sample --variant wide --expected-rev 5 \
  --kind media --file scene.mjs --uri asset://work/custom-scene
magic import --root "$WORKS" --generation "$GEN" --work sample --variant wide --expected-rev 6 \
  --kind media --file layoutOverrides.json --uri asset://work/layout-overrides
```

自定义 `.mjs`/`.js` 须导出 `mount({ container, gsap, beats, safeZone, assets, fps })` 并返回 `{ seek(frame), dispose?(), destroy?() }`，导入与规划均执行离线准入扫描（拒绝外链、`fetch`/`WebSocket`、`<video>`/`<audio>`/`<iframe>`/`<canvas>`、远程字体、路径穿越及非确定性时钟）。在 `resources.json` 中通过 `pages.<id>.type = "custom-gsap"` 绑定模块 `uri` 与可选 `assets`，并通过顶层 `layoutOverrides: "asset://work/layout-overrides"` 绑定已提交的微调文件；所有依赖自动进入闭包并随正式交付和离线归档复现。

### B 面高清录屏/实拍离线帧包直出与定格缩放标注

导入长段高清录屏或实拍素材时，直接沿用 `magic import --kind evidence`，无需手工切段或压低分辨率：

```sh
magic import --root "$WORKS" --generation "$GEN" --work sample --variant wide --expected-rev 5 \
  --kind evidence --file demo.mov --uri asset://work/demo-clip --clip-spec clip.json
```

`clip.json` 默认产出 `EvidenceClip/v2` 高清按需帧包（默认上限 1920×1080、最长 600 秒 / 18000 帧、支持自定义 `fps` / `maxWidth` / `maxHeight`，按内容哈希对静态帧去重并保留 `redactions` 源图烘焙遮罩）；如需供旧版 A 面铰链板/角标证物或兼容旧版 640 px 图集，可显式设置 `"format": "legacy-tiles"`（`EvidenceClip/v1`）。运行时全程无 `<video>` 标签，按需经离线 CDP 通道只拉取当前可见帧并走有界 LRU 缓存，长段高清帧包不撑爆 IPC/CDP 载荷。

在 `resources.json` 的 `pages.<id>`（`type: "evidence-inset"`）中，可用 `@cue` / `@word` 时间引用和 `beatId` 联合编排播放重映射、ROI 推拉平移镜头、背景压暗聚光灯与 6 类视频像素坐标绑定标注（全部与定格、变速、倒放严格协同且在缩放平移中零漂移）：

```json
{
  "type": "evidence-inset",
  "layout": "full",
  "uri": "asset://work/demo-clip",
  "title": "关键构建日志定位",
  "keys": [
    {"frame": 0, "sourceFrame": 0},
    {"frame": "@word:explain.freeze.start", "sourceFrame": 45},
    {"frame": "@word:explain.resume.start", "sourceFrame": 45},
    {"frame": "@word:explain.rewind.end", "sourceFrame": 15}
  ],
  "camera": [
    {"frame": 0, "zoom": 1},
    {"frame": "@word:explain.freeze.start", "roi": [420, 180, 960, 540], "ease": "quintic", "dim": 0.45},
    {"beatId": "focusDetail", "focus": [1120, 420], "zoom": 2.4, "ease": "smoothstep"}
  ],
  "spotlights": [
    {"id": "logPanel", "span": ["@word:explain.freeze.start", "@word:explain.resume.start"], "shape": "rect", "rect": [520, 240, 760, 320], "dim": 0.58, "borderColor": "#ffca54", "borderWidth": 3}
  ],
  "annotations": [
    {"id": "errBox", "kind": "box", "span": ["@word:explain.freeze.start", "@word:explain.resume.start"], "rect": [560, 290, 520, 84], "style": "corners", "color": "#ffca54", "label": "核心耗时项"},
    {"id": "hitRing", "kind": "circle", "beatId": "focusDetail", "duration": 45, "center": [1080, 332], "radius": 34, "style": "pulse", "color": "#58c7a9"},
    {"id": "flowArrow", "kind": "arrow", "span": ["@word:explain.freeze.start", "@word:explain.resume.start"], "from": [540, 460], "to": [680, 376], "curve": 0.25, "color": "#ff7b54"},
    {"id": "note", "kind": "callout", "span": ["@word:explain.freeze.start", "@word:explain.resume.start"], "anchor": [820, 332], "text": "单帧按需直出", "detail": "零 <video> · 零漂移"},
    {"id": "zoomLens", "kind": "loupe", "span": ["@word:explain.freeze.start", "@word:explain.resume.start"], "target": [1080, 332], "sourceRadius": 42, "magnification": 2.6, "label": "HD 2.6×"},
    {"id": "step1", "kind": "step-badge", "span": ["@word:explain.freeze.start", "@word:explain.resume.start"], "anchor": [560, 290], "step": 1, "label": "先定格定位"}
  ]
}
```

- 音频平移后执行 `plan` 会自动重算所有 `@cue` / `@word` 与 `beatId` 对应的镜头、聚光灯及标注帧号，并在 `CompileReport` 记录源路径依赖。
- 浮动 `callout` 与 `loupe` 自动避让品牌门牌、双角壳与字幕保留区；审片时应同时核对 1:1 高清原画锐度、推拉定格帧的标注零漂移以及双角壳/字幕无遮挡。

### B 面三维物理纸艺互动案例与自定义 3D 模块

B 面支持三套与 A 面共享唯一 Three.js 实例、唯一 WebGL2 上下文与纸艺光影的拍点驱动（`@cue`/`@word`/`beatId`）三维物理纸艺套件，以及单期受控离线自定义 3D 案例模块，全部原生兼容 Portal/Disc 转场与顶层双角壳：

1. **3D 纸艺黑板/软木板（`papercraft-board`）**：在 `resources.json` 的 `pages.<id>` 中声明 `board`（`chalkboard` 或 `cork`）、带真实纸板厚度 `thickness` 与图钉颜色 `pinColor` 的 `strips`、连线 `links`（粉笔线或下垂毛线）及拍点 `events`（`insert`/`pop`/`impact` 触发纸条拍贴回弹与图钉落钉投射真实阴影，`focus`/`zoom`/`highlight` 触发三维机位跟随）。
2. **3D 曲面翻页手账与折纸弹窗（`papercraft-notebook`）**：声明多组 `spreads`（左右页文案/图示、`popup` 立体折纸结构、`highlights` 荧光笔行槽与 `stamps` 盖印目标），通过 `flip`/`advance` 触发真实曲面弯曲翻页与折纸起落、`highlight` 触发斜头荧光笔笔触渐进描红、`stamp`/`impact` 触发木柄印章物理下落并在纸面留下永久印记。
3. **升级版桌面实物道具与 GLB 零件爆炸图（`diorama-3d`）**：为既有 `diorama-3d` 添加切割垫/蓝图桌面 `desk`、`exploded-lantern` 多件纸艺装配件或带多子网格的离线 GLB、节点 `explode` 与 `events`（`open`/`extrude`/`close`/`highlight` 弹性爆炸分离），以及带三维物理锚钉与安全区自动避让的 3D 空间引线标注 `callouts`。
4. **单期受控离线自定义 3D 案例模块（`custom-stage3d`）**：先用 `magic import --kind media --file case3d.mjs --uri asset://work/case3d` 导入离线模块（复用 `scene-module` 零网络/零时钟漂移准入并阻断创建第二画布、第二 `WebGLRenderer` 或直接访问 DOM），再在 `pages.<id>` 中以 `type: "custom-stage3d"` 绑定 `uri`、可选 `props` 与离线 `assets`（含图片、JSON 与 GLB）。模块通过 `export function mount(ctx)` 消费宿主共享的 `THREE`、`scene`、`group`、`camera`、`lights`、`paints`、`gsap` 与纸艺辅助构建器，并返回确定性的 `{ seek(frame), dispose?() }` 句柄。
