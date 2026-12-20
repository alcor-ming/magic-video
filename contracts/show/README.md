# S0 演出与编译契约

## Show/v1

作者只维护 `show.yaml`。`packs/public/examples/lantern-contract/show-integer.yaml` 是独立测试向量。Python 3.12 从仓根运行下列命令，追加 `--report` 可单独取报告。

```sh
sample=packs/public/examples/lantern-contract
python3 -B -m core.domain.timeline "$sample/show.yaml" "$sample/alignment.yaml" synth-v1
```

`minimal.yaml` 是一帧最小编译输入，使用以下独立对齐表，传入当前对齐轨不可变身份 `silent-v1`。渲染另需同名资源实现。身份由调用者从干声修订取得，单轨时取主轨，校正只对同一身份有效。

```yaml
audioId: silent-v1
sampleRate: 48000
samples: 1600
cues: []
```

UTF-8 YAML 1.2 子集接受每层两空格的块映射、列表、单行流式容器、单引号或 JSON 双引号字符串、简单标识符、十进制数和小写布尔量。禁止制表符、重复键、未知字段、标签、锚点、别名、隐式日期和求值。ID 匹配 `[A-Za-z][A-Za-z0-9_-]{0,63}`。资源、文本和声音片段均按 ID 映射。空间量可用小数。

| 字段 | 输入规则 |
|---|---|
| `canvas` | 正整数 `width,height`，正整数或分数 `fps`。`frames` 为正整数，`end` 为带引号的 cue 或 word 引用，两者互斥。都省略时取主轨总样本数。禁止截断主轨，延长时声音补静默，镜头与灯光保持末键，主表面须覆盖余段。 |
| `assets` | 唯一 `id` 与 `kind`，种类为 stage、actor、prop、page、portrait、text。page 另需正整数 `frames`，同帧率且不循环。 |
| `stage` | `set` 引用舞台。`nodes` 含 `id,asset,at,pivots`，节点类型取自 `assets[asset].kind`，道具可选 `parent` 指向 `节点.支点`。`at` 为相对父支点偏移，根使用世界坐标。`actions` 支点通道支持单段或多段有序不重叠事件（相邻允许，越序或重叠报错），每段写 `target,span,delta,after`，结束模式 hold 或 reset，同通道按段叠加求值；单段保持平面映射，多段编译为 `{target, events}`。发光通道 `target: 节点.glow` 每节点唯一，写 `keys`，每键含 `frame,value`，取值 0 到 1。 |
| `lighting,camera` | 严格递增的非空 `frame` 序列。灯光键带 day、dusk、night 之一的 `preset`。镜头键带 `eye,aim,fovY`，目标须为已声明支点。 |
| `edit` | 有序 `span` 必须首尾衔接。A 写 `surface,span`，进入段可选 `via`。B 加唯一实例 `id`、`page,sourceIn`，可选 `portrait` 含 `speakerId,assetHandle,identifiesSpeaker`。 |
| `speakers,captions,titles` | 说话人声明 `id,side`，方位 left 或 right。可选 `hold` 以秒计，至少 2.5。字幕可混排 cue ID 和 `{cue: id, side: right}`。字符串沿用说话人默认侧，映射只接受必填的 cue 和 side，side 限 left、right，覆盖只对本段有效。允许空表与静默，拒绝同时发言。对齐表每条含唯一 `id`、去前摇与混音偏移后的整数样本 `start,end`、`speaker` 和文字句柄 `text`。舞台标题含 `span,text,role`，角色为 hook 或 label。 |

时间字段接收非负安全整数帧或 `"@cue:explain.end - 0.5s"`。语法为 `@cue:<id>.(start|end)` 后可接一次有符号偏移，`f` 仅允许整数，`s` 允许十进制定点。`@word:<cueId>.<wordId>.(start|end)` 采用相同偏移规则。词首尾取范围内首末已对齐字的起止样本。无词表、未知词或全标点无时间的词在引用字段报错。编译器以 `Fraction` 一次求 `ceil((a/S + u/v) * p/q + k)`，共享有理边界复用量化结果，整数保持原值。先检查精确范围，再检查半开区间与碰撞。总帧数 N 可作右端，绘制仅用 `[0,N)`。播放查询 `playback_frame` 独立取 `floor(t * p/q)`。

### 字词对齐

`compile_show` 接受对齐 YAML 或已解析的映射。句级 cue 的 `text` 仍是资源句柄。可选 `chars` 按 Unicode 码点顺序列出单字，`c` 可写作 `char`。若有 `lines[text]`，拼接文本须与其一致。下面的样本数按 48 kHz 计算。

```yaml
audioId: dry-example
sampleRate: 48000
samples: 96000
cues:
  - id: intro
    speaker: mei
    text: lineOne
    start: 0
    end: 72000
    chars:
      - {c: "纸", aligned: true, start: 0, end: 24000}
      - {c: "灯", aligned: true, start: 24000, end: 72000}
      - {c: "。", aligned: false}
    words: [{id: w1, range: [0, 2]}]
```

有声字必须处于 cue 内，按非重叠的半开区间排列。未对齐项只允许标点和空白，不写时间，随下一字起点，尾部贴末字结束。段内至少一个已对齐字。`words` 需要 `chars`，逐项给段内唯一 ID 和单调不交叠的零基半开字区间。可用 `"@word:intro.w1.start + 0.3s"` 引用。

## ShowPlan/v1

`compile_show(show_text, alignment_text, audio_id)` 返回只读映射和报告。递归映射与元组以 `json.dumps(plan, default=dict)` 导出。顶层为 `schema,id,width,height,frames,fps,assets,stage,camera,lighting,edit,speakers,captions,titles`。`fps` 为约分的 `{p,q}`。时间量均为 JS 安全整数帧。映射按键排序，节点父先子后，动作以通道索引，字幕与标题按区间排序。`assets` 按 ID 索引，`speakers` 映射方位。每段 `edit` 包含 `span,primarySurface` 及可选 `portrait`，字幕含 `id,span,speakerId,text`。无主轨原文、源码路径或第二时间字段。

仅带字表的可见 cue 启用断屏。每屏新增 `anchorIds` 和 `runs: [{text, highlightFrame}]`，保留首个来源 cue 的 id 和 text 句柄。空格算 30，其他 U+2000 以下码点算 58，其余算 100，总分上限 1600。优先句读、长停顿和靠右的断点。段尾最多自然延长 0.45 秒，短屏另借空隙补至 0.8 秒。仍短则合并相邻屏，再按同人整组逆向求可行分割。切换说话人、同人换边、隐藏 cue 和句级字幕阻止跨界合并。原始时长与量化帧数须同时达标，无解报 `CAPTION_TIMING_CONFLICT`。

只要存在按段覆盖，每屏都写入有效 `side`，否则保留旧字幕字段。按连续的 `(speakerId, side)` 分轮，遇隐藏 cue 断轮。可选 `speakerPlates` 的每项含 `speakerId,side,on,off,gaps`，窗口和空白均为半开帧区间。默认覆盖发言轮，指定 hold 时取达到该时长的第一屏末，最迟到下一轮或片尾。以量化前的空白判定 1 秒重弹阈值。换边时新轮重新弹入 0.2 秒。没有可见字表、hold 或按段覆盖时保留原句级计划。可选 `voiceEnvelope` 见[创作说明](../../docs/creation.md)。

最小样例的合法切段为 `{"span":[0,1],"primarySurface":{"kind":"Stage","stageId":"studio"}}`。非法 `{"span":[0,0],"primarySurface":{"kind":"Stage","stageId":"studio"}}` 为空区间。

## CompileReport/v1

`lines` 按逻辑文件名和源路径索引一基行号，`positions` 映射作者时间字段到帧号，`dependencies` 将 cue 边界反查到引用路径。三者与 `schema` 必需，报告留在编译侧。最小样例无语义依赖，`dependencies` 为 `{}`，`positions["$.edit[0].span[1]"]` 为 `1`。非法报告如 `{"schema":"CompileReport/v1","lines":[]}` 缺少字段并误用数组。

| 替换最小样例内容 | 必须失败的原字段 |
|---|---|
| `span: [0, 0]` | `$.edit[0].span[1]` 为空，建议合并 |
| `aim: actor.nose` | `$.camera[0].aim` 悬空 |
| `frame: 0.0` | 该键 `.frame` 非整数 |
| `frames: 1, frames: 2` | `$.canvas.frames` 重复 |

异常 `CompileError` 带 `source,line,path` 和原因。样例缺口及反例由 `tests/contract/test_timeline_j2.py` 固定。

## ShowResources/v1

UTF-8 JSON 必含 `schema: "ShowResources/v1"`。可选映射 `texts/speakers/actors/props/stages/pages/shells` 分别绑定 text、portrait 与说话人、actor、prop、stage、page、演示外壳。另可给 `fonts`、`brand`、`hookSkin` 和 `allowedOcclusions`，拒绝其他顶层键。同域键唯一，遵守 Show ID 语法且禁用 Object 原型成员和 prototype。跨域可重名，引用仅在目标类型内解析。允许按类型补充纸灯内置项。分层舞台的演员和普通纸片道具须提供实际图像资源。

- fonts 以句柄映射到 `{uri, family, weight?, style?}`。只接受字体资产，family 由字母、数字、空格、下划线或短横线组成，weight 为 1 至 1000 的整数或十进制整数字符串，style 为 normal、italic 或 oblique。默认 400 和 normal。同族同字重同样式不得重复。
- 文本为非空字符串。说话人公开名依次取 `displayName`、旧 `name`。可选 `voiceProfile` 只记录在创作输入里，舞台包移除该字段。头像和默认名牌图分别取 `portrait` 和 `iconUri`。
- `speakers[id].captionSkin` 可选。必填颜色为 `stripBg,stripBorder,textUnread,textRead,plateBorder,plateText`，可选颜色为 `stripInner,stripShadow,plateBgTop,plateBgMid,plateBgBottom,plateAccent`。颜色仅接受十六进制 `#RGB`、`#RGBA`、`#RRGGBB`、`#RRGGBBAA`。可选 `frameStyle` 默认且只允许 `filigree`。
- 皮肤可含 `ornament`。必填 `uri` 为目录中 png、jpg 或 jpeg 的 `asset://` 引用，自动进入依赖闭包。尺寸以 1920 宽为基准，必填数值 `width,height` 属于 (0,400]，`top,edgeOffset` 属于 [-200,200]，`overhang,padNear,padFar` 属于 [0,300]。可选布尔值 `mirrorRight` 默认 true。皮肤和角饰均拒绝未知键。
- `brand` 必须在 `text` 和指向 texts 的 `textRef` 中二选一。至少给出 `dots` 或 `skin` 之一。若给 `dots`，须有两个颜色。无皮肤时沿用双点门牌。可选 `brand.anchor` 是以 1920×1080 为基准的门牌左上角坐标 [x,y]，皮肤默认 [72,46]。颜色仅接受 `#RGB`、`#RGBA`、`#RRGGBB`、`#RRGGBBAA`。
- `brand.skin` 和 `shells[id].skin` 必填颜色为 `bgTop,bgBottom,innerBorder,outerBorder,primaryColor`，可选颜色为 `outerGlow,shadow,secondaryColor,separatorColor,pillBorder,pillBg,pillColor`。可选 `style` 默认且只允许 `bookmark`。可选尺寸按 1920 宽等比缩放，`height` 取 (24,140]，默认 68。左右圆角 `radiusLeft,radiusRight` 取 [0,60]，默认 10、22。左右内边距 `padLeft,padRight` 取 [8,220]，默认各 28，有徽章时左侧默认 66。
- 可选 `skin.emblem` 必含 `uri,size,left,top`。URI 引用闭包内的 PNG/JPG/JPEG，正方形边长 size 取 (0,200]，相对门牌左上角的偏移 left 和 top 各取 [-120,120]。门牌与徽章的最小外接矩形参与遮挡和页面预留检查，左上不得越界，右边不得超过视口宽度的 98%，底边不得超过高度的 81%。
- 顶层 `hookSkin` 仅装饰 role 为 hook 的开场标题，省略时沿用原样。拒绝未知键。可选 `style` 默认且只允许 `bookmark-filigree`。必填颜色为 `paperTop,paperMid,paperBot,outerBorder,innerBorder,spineTop,spineBot,textMain,textAccent`，仅允许 `#RGB`、`#RGBA`、`#RRGGBB`、`#RRGGBBAA`。
- 可选颜色 `backBg,backBorder,cord,eyeletRing,ornament,ornamentDot,brush,shadow` 依次默认取 `paperBot,innerBorder,innerBorder,innerBorder,paperTop,paperMid,textAccent,textMain`，格式同上。`brushOpacity` 取 [0,1]，默认 0.45。
- 以 1920×1080 为基准，`anchor` 为旋转前书签左上角 [x,y]，x 取 [0,1600]，y 取 [0,800]，默认 [1068,124]。`width` 取 (240,1100]，默认 726。`rotateDeg` 取 [-15,15]，默认 -1.1。含挂绳、背卡的整体随视口宽度等比缩放，摆动时逐帧检查旋转后的外包盒。
- 书签正文最多两行。`accentTerms` 可给 1 至 6 个非空字符串，按行匹配所有字面子串，命中处用 `textAccent`，第二行命中处另加底条。省略时整行强调第二行。
- 分层舞台 `type=layered-stage` 含 layers 数组。演员、纸片道具及图层给默认 uri 或 sprite。sprite 含 uri、正整数 cols/rows/frames 和正数 fps，帧数不超过格数。可选 states 每项含非负安全整数半开 span，顺序不限，可相邻不可重叠。未覆盖帧使用默认姿态。所有嵌套资源 URI 按用途解析传递闭包。
- 演员必填 faceBox。可选 faceMetrics 包含 foreheadY、chinY、eyeBox。两框均为原图左上为零的归一化 xyxy，左右、上下严格递增，额头高于下巴。姿态可覆盖标定。F 测量和豁免规则见[帧契约](../frame/README.md)。
- `allowedOcclusions` 为对象数组，每项含 target（演员节点 ID）、occluder（节点 ID 或 hook、brand、label、subtitle）、span 和非空 reason。方向、对象和帧区间须同时命中。不允许为眼区或开场主角解除保护。

### 纸雕舞台

Show/v1 的 stage 可选 clock，camera 键可选 up、ease。
ShowResources/v1 的 stages[set].type 选择 paper-stage。基础 compile_show 不含派生信息，
Work 在校验修订、用途和媒体后由 bind_paper 生成 stage.type 与 stage.paper
（version=1、shots、actors、turns、voiced、lightKeys、nonFrontal）。不能直接将基础计划绑定纸雕资源。

根演员以脚线中心为原点，米制，+Y 向上，+Z 朝观众。子道具挂普通支点。
零向量支点 flipY、popUp 分别只收 [0,±180,0]、[θ,0,0]（首段 0<θ≤90 度，后续多段可取正负且累计俯仰不越过 [-θ,0]），不可用作父锚或镜头目标。
popUp 从 −θ 绕脚线立起，再绕 Y 翻面。move 为整体米制位移。均沿用编译器半开 span、after 和时间引用，并支持同通道多段有序事件。
shots 在资源内按 frame 逐项绑定原镜头。整段缺省时使用原轨。表情 beats、演员/道具替代姿态 states 支持非负安全整数帧或 `@cue`/`@word` 时间引用（与 Show/v1 同源量化并在规划期编译为全局整数帧，同时写入 CompileReport），非正面声明 nonFrontal 用全局整数帧，发声由对齐表全部 cue 和绑定干声包络决定，独立于字幕可见性。

### 双角壳与导演拍点

Show/v1 可声明顶层 `shell: {shellRef: club, left: mei, right: lin}`。B 段可完整覆盖、用
`shell: false` 关闭或继承。左右 ID 必须对应 speakers 的 side。有效 shell 与该段 portrait
互斥。ShowPlan/v1 在有壳的 edit 中保留绑定，并生成 `shellRuns[]`，每项含 side、speakerId、
span、enter、exit。每侧独立合并连续同人段。入退各取 0.2 秒向上取整，最长半段。

ShowResources/v1 可选 shells 映射的每项须有指向 texts 的 brandTextRef，并至少提供 dots 或 skin 之一。
同一演出共享品牌文字。若有顶层 brand，其 textRef 必须与 brandTextRef 一致，两处都给 skin 时须完全一致。
外壳沿用顶层皮肤，外壳的 anchor 优先于顶层 anchor。两者均省略时，有皮肤用 [72,46]，旧双点外壳用 [100,56]。
出镜的 speakers 项使用 displayName、actorRef（actors 键）、可选 portraitCrop、accent、background。
portraitCrop 使用原图归一化 xyxy，缺省取 headBox，须包含眼中点及额头至下巴的范围。
纸雕演员带 faceRig 的口型、眨眼及表情沿用全局帧。私有 voiceProfile 在 StageBundle 前移除。

可选顶层 beats 是列表。每条必填唯一 beatId、action、anchor。anchor 和可选 readWindow 的两个
端点均走 Clock，支持整数、cue、word 和偏移。duration 是正整数帧，默认 1。可选 sceneId、who
（说话人）、intent、shot、screenIds（B 实例 ID 列表）、evidenceRefs（证据 ID 列表）、sfxEvent
（声音句柄）、cardId。CompileReport 保留原字段位置和依赖。ShowPlan.beats 按 anchor 排序并给出
半开 span，sfxEvents 每项为 beatId、frame、sfxEvent。变更配音后重编即可同步重定位，不在宿主播放声音。

* hook-burst 的 intent 取 pop、flip、impact、extrude、cut、draw、place、stamp 或 sweep。
  也可用物理 action 和 `intent: hook-burst`。动作全部落在前两秒内。
* 实物卡以 cardId 分组，按声明顺序完整经历 draw、place、stamp、sweep。阶段不可重叠，
  仅 place、stamp 可给阅读窗，必须在动作结束后且不越过下一阶段。
* 页内事件以 frame（局部整数帧）或 beatId 二选一。拍点动作须与事件匹配，若同时给 duration
  则两端一致。换算用 `anchor - inFrame + sourceIn`。readWindow 不越过页面，sim-ui 禁绑证据。

### 资源页

pages 中旧 card-page 保留。新页只接受声明式数据，坐标 bounds 采用设计平面 xywh，
protectedRects 采用视口百分比 xywh。标题 title 可选，save-card 必填。节点或纸条的 id 在页内唯一。

| type | 输入 |
|---|---|
| blueprint-board | board 取 chalkboard 或 cork。nodes 每项含 id、text、可选 color 和非空 keys。键给 bounds 和 frame 或 morph 的 beatId。links 每项用 from、to 引用节点。|
| desk-machine | strips 每项含 id、text、可选 color。events 每项给 action、target、时间，可给 duration。window-extrude 容量 capacity 为 1–4，动作 insert 或 extrude。drawer 支持 open、close、store、retrieve 和实物卡四阶段。cutter 支持 insert、cut。|
| sim-ui | nodes 每项含 id、kind、text、bounds，可给 color。kind 取 chat、setting、card、toast 或 input。events 指向 target，支持 point、click、scroll（dy）、error、retry、undo、input（text）。固定 SIM 标记。|
| save-card | points 为至多三条短句。必须在片尾展示至少三秒，按有理帧率向上取整。实际测得的结论字高至少为画高的 7%。|

### 独立道具和转场

根道具直接使用世界坐标，子道具继承父支点的方向和位移。两种舞台均可使用以下米制灰模。
baseSize 为宽、深、厚，lidSize 为宽、高、厚。底座中心为原点，hinge 在底座局部坐标中，
开角 90° 时机盖直立，机盖坐标原点在转轴中心。surfaces 中每项为机盖局部矩形，
right 和 up 必须正交归一，叉积朝机盖正面。可选 flipX 反射实体，屏面文字保持正向。
receiver 指向纸舞台接收面。textures 可选 lidBack、screenBezel、keyboardBase 三个图像 URI。

```json
{
  "type":"hinged-board", "baseSize":[0.936,0.62,0.035], "lidSize":[0.936,0.56,0.022],
  "hinge":[0,0.022,-0.288], "restYawDeg":130, "openDeg":97,
  "surfaces":{"screen":{"center":[0,0.28,0.0115],"right":[1,0,0],"up":[0,1,0],
    "size":[0.864,0.486],"uvOrigin":"top-left"}}
}
```

在 paper-stage 上可用 flat-screen。道具原点在底边中心，+Y 向上，+Z 朝观众。
size 为外框宽、高，surfaces 至少含一个局部矩形，沿用上面的正交归一基和 top-left UV 原点。
屏面下缘须在底边或其上方。restYawDeg 可选，默认为 0，允许 −180 至 180。flipX 默认为 false，
反射道具和外框图案，页面阅读方向保持正向。receiver 可选，填接影面的 ID 后，求值将底边中心的
世界 Y 对齐该面的 center[1]。省略 receiver 时使用节点的世界位置。道具始终直立，并继承节点的水平方向。
可选 uri 指向留出透明屏区的 PNG，按 size 铺满外框。省略 uri 时用纯色纸片托住屏面。
透明屏区须覆盖载体矩形的投影，交棒时整屏须无遮挡。

```json
{
  "type":"flat-screen", "size":[0.936,0.56], "uri":"asset://work/screen-frame",
  "receiver":"deskSurface",
  "surfaces":{"screen":{"center":[0,0.28,0],"right":[1,0,0],"up":[0,1,0],
    "size":[0.864,0.486],"uvOrigin":"top-left"}}
}
```

stage.clock 缺省 continuous。holdOnPage 将所有 B 段和相接的 A 侧 portal 窗口合并为 stage.hold，
stage.prefix 从零累计暂停帧数。动作两端、发光、灯光与机位键写全局帧，编译时映射为舞台帧。
允许跨暂停的动作，拒绝暂停内部端点或同轨映射撞键。道具精灵按舞台帧播放。
镜头 up 默认 [0,1,0]，ease 控制出键插值，默认 smoothstep，也可选 quintic 或 hermite（端点斜率 1、0）。

```yaml
edit:
  - {surface: A, span: [0, 75]}
  - {surface: A, span: [75, 180], via: {kind: flat-to-depth, span: [75, 111], path: {holdFrames: 8, fov: 4, shift: -0.06}}}
  - {surface: B, id: B1, page: one, sourceIn: 12, span: [180, 240], via: {kind: portal, span: [120, 180], carrier: pc.screen, path: {mode: pivot, yawDeg: 10, baseDeltaDeg: -120, openDeg: 102, ease: quintic, prerollFrames: 12}}}
  - {surface: B, id: B2, page: two, sourceIn: 0, span: [240, 300], via: {kind: disc, span: [232, 249]}}
  - {surface: A, span: [300, 360], via: {kind: portal, span: [300, 348], carrier: pc.screen, path: {mode: reverse}}}
```

进入段起点是唯一交换帧。省略 via 或给 cut 均硬切。via.span 限于相邻两段并包含交换边界，可在端点。
慢转场不得早于 ceil(5p/2q)，窗口互斥。flat-to-depth 从进入 A 的首帧开始，
holdFrames 至少 1，余下至少 2 帧，W 为起始水平视宽，fov 为水平角度，shift 为 NDC 竖移。
disc 至少一面为 B，翻转期间使用出段末态与入段首态。portal 两侧必须分别是 A、B，
A 侧至少两帧。hinged-board 的 pivot 旋转底座，approach 默认保持底座。
flat-screen 的 approach 固定道具朝向，镜头沿载体法线直推，yawDeg 和 baseDeltaDeg 只允许显式填 0。
flat-screen 的 pivot 可用 baseDeltaDeg 改变道具朝向，默认为 0。openDeg 仅用于 hinged-board。
reverse 复用同载体的入场路径与缓动，沿反向退出。
入屏 prerollFrames 不超过 sourceIn，返台 postrollFrames 不超过刚离开页面的剩余源长。
Work 绑定检查载体及画幅比例，生成 stage.boards。校准页可用 type=calibration-grid 加可选 background。

## 桌面模型与教学页

Show 的节点仍用 kind=prop、at、parent 和 pivots。paper-stage 的 ShowResources.props 可绑定
paper-model（fold、crystal、section-box）或 glb。height 为米，原点在底面中心，yaw 为绕 Y 轴的度数。
receiver 指向接影桌或地面。GLB 用 `magic import --kind media --uri asset://work/light --file light.glb`，
沿用作品和版本参数。单文件上限 8 MiB、5 万三角面、内嵌贴图合计 800 万像素。
支持静态三角网格和 EXT_meshopt_compression，着色使用底色贴图与纸台光照。
导入剥离导出器附带的照片元数据。公开包须先完成清理并逐件核准。

```json
{
  "schema": "ShowResources/v1",
  "props": {
    "box": {"type":"paper-model","shape":"section-box","height":1,"receiver":"desk"},
    "light": {"type":"glb","height":0.65,"uri":"asset://work/light","yaw":24}
  },
  "pages": {
    "lesson": {
      "type":"diorama-3d","lighting":"dusk","title":"内部结构",
      "camera":[{"frame":0,"eye":[1,1.4,4],"aim":[0,0.5,0],"fovY":32}],
      "nodes":[{"id":"lid","prop":"box","at":[0,0,0],"label":"剖面",
        "keys":[{"frame":0,"yaw":0},{"beatId":"openBox","yaw":25,"section":1}]}]
    },
    "replay": {
      "type":"evidence-inset","uri":"asset://work/replay","bounds":[1010,100,832,480],
      "keys":[{"frame":0,"sourceFrame":0},{"frame":20,"sourceFrame":40},
              {"frame":38,"sourceFrame":4},{"frame":55,"sourceFrame":4}]
    }
  }
}
```

相机、节点和重映射键用页内源帧 frame 或 Show 的 morph 类型 beatId。beat.anchor 可用
`@word:line.hit.start`。节点 section 在 0 到 1 之间控制剖面盒的开度。页面均可绑定 portal 或 disc。

## 实录导入

在常规导入参数上使用 `--kind evidence --file session.mov --uri asset://work/replay --clip-spec clip.json`。
下面的参数从第 0.2 秒起截取 12 秒高清离线帧包。source 为经核对的可展示短名称，日期也可用 capturedAt
填写 ISO 时间。作者负责确认来源真实并标全敏感区域。导入器检查名称、日期、时长和矩形范围。

```json
{"source":"实验台 04","recordedDate":"2025-09-14","start":0.2,"duration":12,"redactions":[[24,8,94,36]]}
```

redactions 用未旋转源图左上角起算的像素 [x,y,w,h]，无敏感区域时传空数组。实色遮罩在缩放前烘焙进帧字节。
默认产出 `EvidenceClip/v2`（`storage: "frame-pack"`）高清按需帧包：支持最长 600 秒、18000 帧与可选 `fps`（1–60，默认 30）、
`maxWidth`/`maxHeight`（默认 1920×1080，上限 3840 边长且单帧 ≤800 万像素），保留原生高清分辨率且移除 5 秒与 640 px 上限；
每帧以无元数据 RGB8 PNG 按内容摘要去重存入 `palette[{uri,sha256}]`，由 `frameRefs[]` 索引全片整帧，清单依赖集合与 `palette` 严格一致。
如需兼容旧图集格式，可显式在 `clip.json` 传 `"format":"legacy-tiles"` 生成 `EvidenceClip/v1`（≤5 秒、≤150 帧、640 px、静音 RGB8 PNG 切块）；宿主与准入双版本向后兼容。
`pages.<id>`（`type: "evidence-inset"`）支持 `layout`（`inset` / `full`）、`fit`（`cover` / `contain`）、`showBadge`，以及：

- **重映射与变速定格倒放 `keys[]`**：每键含 `sourceFrame`、可选 `hold: true` 及时间点（本地整数帧、`@cue`/`@word` TimeRef 或 `beatId`）。省略 `keys` 按源帧率与作品帧率折算，尾帧保持；键间线性推进整帧，相等或 `hold` 为定格，递减为倒放，不同斜率为快慢放。
- **ROI 推拉平移镜头 `camera[]`**：每键按本地整数帧、`@cue`/`@word` TimeRef 或 `beatId` 驱动，二选一给出视频像素矩形 `roi: [x,y,w,h]` 或 `focus: [cx,cy]` + `zoom`（1–8），可选 `ease`（`smoothstep`/`quintic`/`hermite`/`linear`/`hold`）、`clamp`、`dim`（0–0.92）、`dimColor` 与 `radius`；规划期统一量化写入 `ShowPlan/v1.evidenceSchedules` 与 `CompileReport`。
- **背景压暗聚光灯 `spotlights[]`**：每项含唯一 `id`、`span`（支持 `@cue`/`@word`）或 `beatId`（加可选 `duration`）、视频像素 `shape: "rect"`（`rect, radius?`）或 `"circle"`（`center, radius`）、`dim`、`dimColor`、`borderColor`、`borderWidth` 与 `enterFrames`/`exitFrames`。
- **视频像素绑定矢量标注层 `annotations[]`**：每项含唯一 `id`、`kind` 与时间窗（`span`/`beatId`），所有几何点/框均绑定源视频像素坐标，在缩放平移、定格、变速和倒放中零漂移。六类标注为：`box`（`rect, style?: solid|dashed|corners, label?`）、`circle`（`center, radius, style?: solid|dashed|pulse, label?`）、`arrow`（`from, to, curve?, headSize?, label?`）、`callout`（`anchor, text, detail?, offset?, position?`）、`loupe`（`target, sourceRadius, magnification?, displayRadius?, crosshair?, label?`，直接从高清原帧采样放大）与 `step-badge`（`anchor, step, label?, size?, placement?`）。
bounds 在 1920×1080 设计面内计量，protectedRects 用百分比。小窗与角标必须一起避开保留区。

### A 面空间辅讲套件与前景轻浮层

- **铰链板非 Portal 屏面绑定**：`props.<id>`（`type: "hinged-board"`）的每个 `surfaces.<name>` 可选提供 `defaultContent` 和有序不重叠的 `feeds` 列表。每项含唯一 `id`、`kind`（`image`、`card`、`thumbnail`、`evidence`）、时间范围（`span` 支持整数帧或 `@cue`/`@word` TimeRef，也可由 `beatId` 加可选 `duration` 驱动）及可选 `transitionFrames`（0–30）。`image` 支持 PNG/JPEG 与 `fit/badge/caption`；`card` 接受声明式 `title/kicker/badge/body/lines/metric/metricLabel/uri` 与颜色；`thumbnail`/`evidence` 支持 `EvidenceClip/v1` 清单（配 `sourceFrame` 或 `keys`）或静态图缩略图。规划期统一量化为全局整数帧并写入 `stage.boards[nodeId].surfaces[name]` 与 `CompileReport`；进入 Portal 窗口时由 `page-pass` 接管，离开后无缝恢复。
- **A 面桌面道具拍点动画**：`stage.actions` 在原有 `move`、`popUp`、`flipY`（均支持同通道多段不重叠事件、`@cue`/`@word` 与可选 `ease`）和 `glow` 关键帧之外，为道具节点新增多段 `target: <prop>.show`（`span, after, enterFrames?, exitFrames?`）与 `target: <prop>.highlight`（`span, after, enterFrames?, exitFrames?, intensity?`）通道。省略 `.show` 时道具常驻可见；隐藏时同时关闭接触影与遮挡代理。非灯源道具的 `.glow` 与 `.highlight` 共同驱动纸雕与桌面模型的高亮发光，并在 `lightScale=0` 时保持全黑。
- **A 面前景辅讲轻浮层**：`ShowResources/v1` 的 `stages.<id>.overlays`（`paper-stage` 与 `layered-stage` 均可用）声明 A 面 DOM + GSAP 轻浮层数组，规划期编译到 `ShowPlan/v1` 的 `stage.overlays` 并记录 `CompileReport` 位置与依赖。每项含唯一 `id`、`kind`、`span` 或 `beatId`（支持 `@cue`/`@word`）、可选 `slot` / `bounds`（1920×1080 像素）、`enterFrames` / `exitFrames` 与调色。六类原语为：`keyword-pop`（关键词弹卡）、`data-contrast`（数据反差卡）、`corner-evidence`（角落证物小卡，支持图片或 `EvidenceClip/v1`）、`step-progress`（步骤进度锚点，支持按步骤 `frame`/`beatId` 推进）、`opinion-bubble`（双人观点气泡，绑定 `speakers`）和 `pointer-callout`（指向标注，支持 3D `targetAnchor` 或 2D `targetPoint`）。

### B 面语义模板、自定义 GSAP 场景与版面微调

`ShowResources/v1.pages` 在保留既有画布页的基础上，新增 6 个内置拍点驱动的 HTML/SVG + GSAP 实 DOM 语义模板与升级版 `save-card`（共 7 个），以及单期离线自定义场景 `custom-gsap`：

| type | 主要字段与拍点 |
|---|---|
| `mechanism-flow` | 必填 `steps[{id,label,detail?,tag?,metric?,icon?,color?}]`（1–8），可选 `direction`（`horizontal`/`vertical`）、`links[{from,to,label?}]`。 |
| `compare-matrix` | 必填 `columns[{id,label,tag?,accent?,highlight?}]`（2–5）与 `rows[{id,label,cells,note?}]`（1–6），可选 `winner`。单元格为字符串或 `{text,status}`（`good`/`warn`/`bad`/`neutral`）。 |
| `data-chart` | 必填 `series[{id,label,value,color?,note?,highlight?}]`（1–10），可选 `chartKind`（`bar`/`horizontal-bar`/`line`/`donut`）、`unit`、`baseline`、`callout`。 |
| `anatomy-zoom` | 必填 `subject{title,subtitle?,uri?,parts?}` 与 `callouts[{id,label,anchor,detail?,side?,partId?,color?}]`（1–6）。`anchor` 为归一化 `[0,1]` 坐标，`subject.uri` 引用离线图。 |
| `timeline-story` | 必填 `milestones[{id,time,label,detail?,tag?,metric?,color?}]`（1–7），可选 `orientation`（`horizontal`/`stepped`）。 |
| `artifact-diff` | 必填 `before`、`after`（各含 `label,tag?,lines[{id?,text,kind?}]`，`kind` 取 `context`/`added`/`removed`/`changed`），可选 `summary`。 |
| `save-card`（升级） | 保持必填 `title`、至多 3 条 `points`、片尾 ≥3 秒与结论字高 ≥7%。显式设 `channel: "dom"` 或给出 `subtitle`/`badge`/`footer`/`theme`/`accent`/`events` 时走实 DOM GSAP 通道；默认无扩展字段保持兼容旧画布通道。 |
| `custom-gsap` | 必填 `uri` 指向通过 `magic import --kind media` 导入的离线 `.mjs`/`.js`（`kind: "scene-module"`），可选 `assets` 别名映射（自动进入依赖闭包）、`config` 与 `events`。 |

上述模板共支持可选 `title`、`subtitle`、`badge`、`theme`（`editorial`/`studio-dark`/`blueprint`）、`protectedRects` 与 `events[{action,target,frame|beatId,duration?}]`。拍点动作扩展支持 `reveal`、`focus`、`highlight`、`compare`、`zoom`、`advance`、`diff`、`custom`。

`ShowResources/v1` 可选顶层 `layoutOverrides` 指向通过 `magic import --kind media` 导入的 `LayoutOverrides/v1` JSON 资产 URI 或内联对象，结构为 `{"schema":"LayoutOverrides/v1","pages":{"<instanceId|cardId>":{"<nodeId>":{"x":0,"y":0,"fontSize":48,"spacing":16}}}}`，并在规划期写入 `ShowPlan/v1.layoutOverrides`。

### B 面 Three.js 与 GSAP 物理纸艺互动案例套件

`ShowResources/v1.pages` 在与 A 面共享唯一 Three.js 实例、唯一 WebGL2 上下文和纸艺光照/材质的前提下，新增三类拍点驱动（支持整数帧、`beatId` 以及直接 `@cue`/`@word` TimeRef）的三维纸艺互动页及单期离线自定义 3D 案例模块：

| type | 主要字段与拍点 |
|---|---|
| `papercraft-board` | 必填 `strips[{id,text,at,subtext?,badge?,color?,size?,thickness?,tiltDeg?,pinColor?,enterFrame?,enterBeatId?}]`（1–8）；可选 `board`（`chalkboard`/`cork`）、`lighting`（`day`/`dusk`/`night`）、`links[{from,to,color?,style?}]`（`chalk`/`yarn`/`dashed`）、`cameraFollow`（默认 `true`）、`camera`、`events`。拍点动作支持 `insert`/`pop`/`reveal`/`impact`（纸条拍贴回弹与图钉落钉阴影）、`focus`/`highlight`/`zoom`/`morph`/`point`（高亮与三维机位跟随）。 |
| `papercraft-notebook` | 必填 `spreads[{id,left?,right?,popup?,highlights?,stamps?}]`（1–6）；可选 `lighting`、`desk`（`studio`/`cutting-mat`/`blueprint`/`wood`）、`coverColor`/`paperColor`/`deskColor`、`camera`、`events`。`popup.kind` 取 `origami-prism`/`arch-bridge`/`layered-cards`/`lantern-fold`/`step-pyramid`。拍点动作支持 `flip`/`advance`（曲面 3D 翻页与折纸自动折叠/弹起）、`pop`/`open`/`reveal`（折纸弹窗回弹）、`highlight`（荧光笔斜头笔触渐进描绘）、`stamp`/`impact`（木柄印章下落盖印与永久油墨印记）、`focus`/`zoom`。 |
| `diorama-3d`（升级） | 保持原有 `nodes/camera/lighting` 完全兼容；新增可选 `desk`（`studio`/`cutting-mat`/`blueprint`/`wood`）、`props` 形状 `exploded-lantern`、节点 `explode{vector?,distance?,parts?}`、关键帧 `explode`/`lift`/`scale`/`highlight`、`callouts[{id,nodeId,partId?,localAnchor?,label,detail?,badge?,side?,color?,enterFrame?,enterBeatId?}]`（3D 空间锚点与安全区引线标注）及 `events`（`open`/`close`/`extrude`/`reveal`/`focus`/`highlight`/`zoom`/`point`/`advance`/`morph`/`pop`）。 |
| `custom-stage3d` | 必填 `uri` 指向通过 `magic import --kind media` 导入的离线 `.mjs`/`.js`（`kind: "scene-module"`），额外执行 3D 单上下文安全准入（禁止 `WebGLRenderer`/`OffscreenCanvas`/`getContext`/`document`/`window` 等）；可选 `lighting`、`props`（自动预载 GLB）、`assets`（支持图片/JSON/SVG/文本/字体与 GLB）、`config`、`events`。 |

页面内直接声明的 `@cue`/`@word` 时间引用在规划期经 `compile_stage3d_schedules` 按有理帧率统一量化并写入 `ShowPlan/v1.stage3dSchedules` 与 `CompileReport`（更换配音或偏移对齐后自动联动重算）。
