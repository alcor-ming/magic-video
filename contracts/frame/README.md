# S0 帧与宿主契约

从仓根用 Node 24 执行 `node tests/host/export.mjs <空产物目录>`，可追加 `--diagnostics`。每个目标帧使用新的合成页，输出六张 1920×1080 PNG 和 `gpu.json`，拒绝覆盖。标准套件为 `sh scripts/mh-check.sh --suite host`。

开发侧 `web/build/bundle.mjs` 只打包锁定的 Three、同包 addons 与离线锁定的 GSAP（`gsap`）。`distribution/runtime/recipe.mjs` 使用 `MAGIC_VIDEO_R_NODE_MODULES` 指定的依赖目录或 `web/node_modules`，均须匹配锁定包名与版本。缺本地安装时在临时目录执行 `npm ci --offline`，由 npm 校验锁文件完整性。Mac 采用锁定的 Chrome for Testing 158.0.8127.88 和 ANGLE Metal。Windows D3D11 仅有启动配方，尚待 J15。

## FrameState/v1

Node 和浏览器共享 `web/stage3d-core/evaluate/frame.mjs`。`evaluateFrame(plan,n,cards)` 接收只读计划、整数帧和离线子卡句柄表。省略表可纯查世界与切段，合成时必须绑定子卡。右手米制，Y 向上，+Z 朝观众。键间用 smoothstep，端点外保持。先求动作与父子支点，再插值镜头和灯组权重。

| 字段 | 语义 |
|---|---|
| `schema,n,primarySurface` | 唯一主表面 `Stage(stageId)` 或 `Page(instanceId,cardId,inFrame,sourceIn)`，以 `kind` 区分。 |
| `localFrame,page,labels` | Stage 前两项为 null，只呈现舞台标题。Page 从 `sourceIn + (n - inFrame)` 调 `evaluate(localFrame,immutableInputs)`，返回 `pagePrimitives,labels,protectedRects`。页面无自有时钟、外部加载或第二画布。 |
| `overlaySlot,caption,captionContext` | `null` 表示无头像，Portrait 有 `speakerId,assetHandle,safeSlot,identifiesSpeaker`。保护区为视口百分比 `[left,top,width,height]`。先保护字幕、脸、钩子、关键图文，再从右至左选槽，否则隐藏。`activeSpeakerId` 取当前字幕说话人。边位 `speakerSide` 依次取字幕、名牌轮次、说话人默认值。可见的同人 shell 或可识别的同人头像令 `hideSpeakerPlate` 为真，`speakerPlate` 为 null，保留 `caption.speakerId`。 |
| `caption.runs,speakerPlate` | 逐字屏的每个 run 在 n ≥ highlightFrame 时 highlighted。独立名牌返回 speakerId、side、progress、opacity，入场 0.2 秒从下方 14 px、0.9 倍淡入。长空白、轮外和可识别同人头像接管时为 null。短空白和 hold 尾段用同轮同侧不晚于 n 的末屏隐藏占位，若尚未出现则用该轮首屏。返台按原相位显示。 |
| `camera,lighting,positions,anchors,actions` | 单相机 `eye,aim,fovY`，灯组为昼暮夜三权重，节点与支点均为世界坐标，动作按通道索引。 |

资源包与逐字模式默认共用暖纸字幕条。基准 1920 宽字号 76 px，480 宽字号 19 px。正文居中，名牌按 side 浮在条上方。字色从 `#6b5a48` 变为 `#2a1a10`，每次 seek 根据整数帧重建。声明字体时宿主从闭包字节创建 FontFace，等待加载和 document.fonts.ready 后测量与预热。禁用字形合成，截图前通过 CDP 检查实际绘制字形，系统回退即失败。

配置 `captionSkin` 时，字幕条按当前说话人取底色、边线、硬阴影和未读、已读字色，隐藏名牌时仍生效。名牌仅显示双层花框、名字与可选角饰。按 1920 宽等比缩放，名牌默认从当前侧内收 16 px，压入条顶 14 px。右侧仅镜像角饰，可用 `mirrorRight: false` 关闭。长行按角饰外伸量加大内收，避免越出视口。角饰独立参与演员遮挡和页面保护区检查。

合成顺序为不透明主表面、可选头像、当前页 L4、唯一根 L5。关闭字幕不创建 L5。讲述卡前 `[0,ceil(2p/q))` 检查可见主角、钩子、避让、安全区与溢出。示例第 210 帧 `localFrame=0`，`caption.id=explain`，`hideSpeakerPlate=true`。第 270 帧 `localFrame=null`、同句恢复名牌。非法例为第 210 帧局部时间 210，或请求第 360 帧。

舞台扩展以 `register(context)` 获取唯一 `THREE`、受控 `rounded` 和一次性 `renderer()`。返回 `THREE,constructors,renderer,render,dispose`，三项构造器按 Mesh、BufferGeometry、WebGLRenderer 排列。宿主验证精确对象身份，负责预热、绘制顺序、栅栏与销毁。`render` 同步全量覆盖本帧，返回脸部投影和可见性，`dispose` 可重复。此入口属受审可信代码，无安全沙箱承诺。

## GpuEvidence/v1

必含 `schema,host,gl,system,hardware`。`host` 锁 OS、架构、浏览器进程、版本与启动意图。`gl` 记录实际舞台未掩码 vendor、renderer、WebGL2 版本、上下文属性、扩展和试绘。`system` 保留同进程 browser target 的设备、驱动、特性、辅助属性及 GPU 进程号。可放行例为双方 Apple M5 Metal，WebGL 和合成均 `enabled`，独立 GPU 进程稳定，`trial` 为 `{"pass":true,"format":"RGBA16F","samples":4,"color":[1,0.5,0.25,0.25],"depth":128}`。样本数须逐格式查询并经混合、深度采样和 resolve 读回。任一侧 SwiftShader、WARP、软件适配器、掩码、身份冲突或上下文丢失均不能记为硬件通过。

## FrameSync/v1

合法首请求如 `{"schema":"FrameSync/v1","job":"run-a","sequence":1,"n":210}`。每个根只注册一个同 ID 暂停时间线。`bridge.seek(n)` 生成单调序号，同步派发 `hf-seek` 并登记 `waitUntil`，`detail.time` 仅比对，不二次量化。超时或被取代的请求不得回写。相同 n 也使用新序号。序号 2 已提交后拿序号 1 确认即为非法。串行抓取由 `Page.captureScreenshot` 输出整页 PNG，抓后复核同一三元组。宿主离线 `gsap` 运行时（`bridge.motion` / `__timelines[id]`）固定关闭 `gsap.ticker` 实时时钟并强制所有注册时间轴保持 `paused: true`，在 `hf-seek` 校验并呈现阶段按 `n * q / p` 同步精确求值，保证冷启与乱序重放零像素差。

仅诊断模式启用 World、Page、L4、L5 帧码。横坐标起点依次为 0、340、680、1020，每格 6×10，白黑前导后接 n 的 53 位二进制。A 页无 Page 码，B 页无 World 码。`tests/host/host_j1_j3.test.mjs` 解码真实像素，同时检查可访问字幕、动态子卡、乱序重放和超时竞争。

## ProjectionReport/v1

宿主每次提交返回 `state.projectionReport`。离线审阅在 `images[].projectionReport` 返回同一结构。字段有 frame、actors、props、dom、exemptions。矩形统一为相对视口的百分比 xywh。页面帧的世界对象数组为空。分层舞台另保留 `projection.face/visible` 供旧调用者读取。

演员记录 id、speakerId、isLead、bodyRect、headRect、faceRect、eyeRect、faceHeightPct、calibrated、visible、visibilityRatio、occlusions 和绘制顺序 order。道具记录 id、bodyRect、order。当前说话人对应的演员优先作主角，缺省用首位演员。F 取额头与下巴中点间投影距离占画高的百分比，避免旋转后外接框虚增。无标定时用 faceBox。眼区和脸区各取九个采样点，按绘制顺序、当前图集帧、透明度和遮罩求可见比例，小道具另探测相交区中心。该比例为离散采样估计。

开场主角标定后要求 F≥14%，旧样例 F≥10%。全片检查所有在画演员的脸与眼，保护字幕预留区、钩子、标题、品牌及前景物体间的可读性。两演员包围盒交宽达到较窄者 10% 且交高达到较矮者 20% 时判站位冲突。错误含帧号、对象对、部位、原因和交集；已获准的遮挡记入 exemptions。

### Paper-stage / FrameState v1

Work 增强计划专用的 paper 包含 speakerId、weights、active、actors、props、shot。
n 为全局帧，呼吸、摆动、口型、眨眼、贴片混合步和弧度制 flipY / popUp 直接求值。
内置灯笼矢量样例无壳时沿用 DOM。资源页只提交页面与合成 pass。A 面在同一暂停时间线内完成世界、GPU fence、DOM 实测、全员投影检查和 confirm。
脸高按真实额头和下巴两点的投影距离除以画高，框为视口百分比 xywh。
独立深度与 ID 附件成对测量自身和全场的覆盖像素。眼区、开场主角和必读对象不接受遮挡豁免。

final 使用真实 4× RGBA16F、DEPTH_COMPONENT24、2048/1024 双影、12 步体积光和最多 5 px 离焦。
preview 仅内部降半分辨率，保留 DOM 和检测分辨率。挂载返回 paperEvidence 和硬件试绘结果。
仅离线 inspection 挂载接受 A 面诊断，禁止叠加帧码。albedo、direct、indirect、shadow、
contact、depth、volumetric、coc 的 rgba 从本上下文读回，顶行优先。final 为正常整页捕获。

### Page 与 SurfaceLease

每个剪辑实例只持有一套冻结输入。prepare(handles,range,signal) 异步绑定离线测量句柄与本地半开帧段，
evaluate(localFrame,immutableInputs) 直接求值。textureFrame(localFrame,view) 同步借出该状态的
满幅纹理，目前 view 仅允许 full。dispose() 可重复。缓存只保留本次挂载、本实例、本输入的最近帧。

页面状态保留 pagePrimitives、labels、protectedRects，另给 transforms、texts、evidenceRefs、assetUses。
texts 每项含 textId、source、role、span、bounds、readIntent、size、weight。span 为局部阅读区间，
bounds 是实测百分比 xywh。未另给阅读窗时按实例范围登记，在当前状态只列出已绘制的文字。
机理板按键间 smoothstep 移动同一 ID，连线取当前轮廓端点。模拟页始终给出 simulated 和 cursor。

借出值含 texture、width、height、origin=top-left、colorSpace=srgb、alpha=false、release()。
同一 OffscreenCanvas 2D 栅格先经唯一 renderer 写入等大隔离目标，按像素中心取第零层，只翻转一次 Y，
直接传输 sRGB 字节。第二次提交呈现主表面，品牌、头像、双角壳与字幕不进入借出的纹理。宿主逐次恢复目标、
视口、裁剪、清屏和阴影状态，fence 后归还。worldSubmissions、pagePasses、compositePasses
分别累计，诊断模式 verifiedPageBytes 给出借出源与隔离目标逐字节核对的长度。

FrameState 可含 shell 数组，每侧给出 speakerId、side、rect、progress、roll、speaking 和 face。
双角壳由 WebGL 与 DOM B 面共享的统一顶层 `#shell` 合成层呈现，按设备像素 1:1 确定性绘制且不新增第二 `<canvas>`。
宿主每帧将与保留区门禁一致的安全区 CSS 变量（`--mv-safe-{top,right,bottom,left,width,height}`、
`--mv-subtitle-{top,height,inset}`、`--mv-brand-{bottom,right}`、`--mv-shell-{left,right,top,bottom}`）注入根容器与 DOM B 面 `#page`。
纸雕舞台与两角读取同一全局帧面部状态。可见同人接管身份时 hideSpeakerPlate 为真，第三人发言恢复
唯一字幕层名牌。WebGL 与 DOM B 面均执行一致的双下角、品牌、字幕保留区与保护区/必读字越界门禁。
页内文字与双角壳名牌在声明离线字体时通过不可见字形探针对照 CDP 字体清单。

## 空间运镜与屏面交棒

stageFrame 通过二分查询暂停表得到，等于 n 减去 [0,n) 内暂停总长。
动作、道具、环境光、基础镜头和常驻呼吸使用 stageFrame。语音、口型、眨眼、表情、追光、双角壳和字幕使用 n。
matrices 保存按父先子后顺序求出的列主序世界矩阵。boards[id] 的 hinged-board 给出 base、lid、yaw、open，
flat-screen 给出底边中心的 base 和 yaw。FramePlan.stage.boards[id].receiverY 存在时，
flat-screen 的底边中心取这个世界 Y。两种道具的 surfaces[name] 都给出中心 C、向右 R、向上 U、
法线 N、米制 size 和左上起顺时针的 corners。transition 含 swap、u 和路径，
portal 另含 carrier、source、localFrame、progress。
s−1 与 s 同取入页 sourceIn，r−1 与 r 同取紧邻出页末帧。无预卷和后卷时屏内一直保持该端点。
disc 的 faces[0..1] 各自保存源和冻结帧。壳跨 B 段按全局帧继续，portal 交棒端点透明。

相机每帧先恢复 up 再 lookAt。水平推拉以 D=W/(2 tan(fov/2)) 保持焦平面视宽，
W 与水平视场角用对数单调三次插值。sight 用左上原点像素和轴向深度返回 position 与 scale=depth/D。
flat-screen 的 approach 将机位限制在 C+DN 上，视线对准 C，up 取 U，镜头竖移为零。
端点 D 由屏面高度和竖直视场角确定。reverse 的 path 使用同一入场定义，progress 反向采样。
安装舞台时逐帧检查背景边界、透明度及近裁四角的扫掠包络。渲染回执 projection.screen 给出
source、localFrame、N、front、像素 Q、行主序 H、最大角点误差 error、遮挡比 occlusion 和 locked。
背面和退化投影的 H 为 null。前景按独立屏面 ID 与深度保留，世界光学处理完成后再逆采样。
同尺寸、角点误差不超过 0.25 px 且全屏无遮挡才走全屏页的同一 texelFetch 分支。
每个 seek 先串行写隔离目标，fence 后归还租约，全部 waitUntil 完成并再次确认请求有效时才呈现。
可设置 B100_REVIEW 为外部目录运行 `node --test tests/host/space.test.mjs` 导出校准图与测量记录。

### A 面空间辅讲与前景轻浮层状态

- **屏面与道具状态**：当铰链板屏面配置了 `feeds` 或 `defaultContent` 时，`FrameState.boards[id].surfaces[name].content` 报告当前帧模式（`portal`、`feed`、`default` 或 `idle`）、`feedId`、`kind`、`localFrame` 与淡入系数 `fade`；未绑定屏面内容时省略该字段以保持向后兼容。道具 `.show` 与 `.highlight` 通道在 `FrameState.actions` 中求值为 `[0,1]` 标量并在 `paper.props[id]` 中反映可见性与高亮状态；乱序和冷跳 `hf-seek` 均保证 RGBA 零像素差。
- **前景轻浮层与避让门禁**：A 面轻浮层挂载于唯一 `<main>` 内的 `<section id="assist-overlays">`（位于 `<canvas>` / `#page` 之上、`#portrait` / `#shell` / `.brand` / `#labels` / `#caption` 之下，B 面与 Portal 帧自动隐藏），共享 `--mv-safe-*` / `--mv-subtitle-*` / `--mv-brand-*` / `--mv-shell-*` 安全区 CSS 变量，且不新增第二 `<canvas>`。所有入退场、进度条、气泡错峰与指向线绘制均注册在宿主冻结的单一暂停 GSAP 时间线 `assist-overlays` 上，随 `hf-seek` 同步精确求值。每次 `motion.seek` 完成后实测轻浮层真实 DOM 边界框并送入 `checkComposition`：除记录在 `ProjectionReport.dom` 与 `ProjectionReport.overlays` 外，强制拦截视口越界/内容溢出、与字幕/品牌/双角壳/头像/标题/其他轻浮层的碰撞、与全员脸眼头区的遮挡以及 `pointer-callout` 尖端落入眼区。

### B 面实 DOM GSAP 通道与转场快照交棒

实 DOM B 面页（7 个语义模板及 `custom-gsap`）在落定帧直接渲染于 `#page` 内，位于统一顶层 `#shell`、`.brand` 与 `#caption` 下方，隐藏 WebGL `<canvas>`，严禁创建第二 `<canvas>`。所有可微调节点带 `data-node-id`，由暂停态 GSAP 时间轴在 `hf-seek` 中按 `localFrame * q / p` 同步确定性求值，并立即休眠 `gsap.ticker` 防漂移；随后在 `getBoundingClientRect()` 测量与 `checkComposition()` 前应用 `layoutOverrides`（经独立 CSS `translate`、`fontSize`、`spacing` 与 GSAP `transform` 正交叠加），统一核验字幕、品牌、双角壳保留区及文本溢出。声明离线字体时，CDP 检查覆盖 `#page` 内所有 HTML 与 SVG 文本节点。

`custom-gsap` 模块必须实现离线确定性挂载契约：`mount({ container, gsap, beats, safeZone, assets, fps })` 返回含 `seek(frame)` 及可选 `dispose()`/`destroy()` 的句柄；模块经离线准入门禁校验（零外链/网络 API、零媒体/嵌入标签、零远程字体、零路径穿越与时钟漂移 API）。

Portal 入屏/返台与 Disc 翻转窗口期间，宿主通过无第二 `<canvas>` 的离线 SVG `<foreignObject>` + 内联 `@font-face` + 安全区 CSS 变量栅格化出与落定 DOM 等像素的 `SurfaceLease` 绑定至 3D 屏面或翻转盘；转场结束落定后无缝切回真实 DOM。

### B 面视频类高清离线帧包直出与定格缩放标注

`evidence-inset` 页面同时支持 `EvidenceClip/v2`（高清按需离线帧包）与旧版 `EvidenceClip/v1`（图集切块），全程零 `<video>`/`<audio>` 元素、零第二 `<canvas>`，并共享 `web/stage3d-core/evaluate/frame.mjs` 中的 `evidenceFrame`、`evidencePlayback`、`evidenceCamera` 与 `evidenceProject` 确定性求值函数。

- **按需离线直出与零载荷爆炸**：`stage_bundle` 对 `WorkStore` 持有的 `EvidenceClip/v2` 帧资产输出轻量描述符（`{kind, sha256, size, file}`），宿主 `web/host/cdp.mjs` 在 `mountPage` 前将全部 v2 帧载荷剥离出挂载 JSON，仅在某帧 `hf-seek` 命中未缓存帧时通过 CDP 绑定按需读取单帧并校验 SHA-256 与 RGB8 PNG 头，页面内维护有界 LRU `ImageBitmap` 缓存（上限 24 帧，淘汰即 `close()`）。大帧包不膨胀 Python↔Node IPC 或 CDP 挂载载荷，冷跳、乱序、倒放与复播均零像素差。
- **视频像素坐标严格绑定（零漂移）**：ROI 推拉平移镜头以对数缩放与平滑中心计算统一仿射变换 `(tx, ty, scale)`；视频底图、聚光灯 `evenodd` 压暗挖空与 6 类矢量标注（`box`、`circle`、`arrow`、`callout`、`loupe`、`step-badge`）共享同一 `evidenceProject(camera, vx, vy)` 变换并在同一次 `SurfaceLease` 栅格化中合绘，`loupe` 直接从高清源帧位图采样，浮动卡片与放大镜自动避让品牌门牌、双角壳与字幕安全区，同时将标注文字登记到 `state.texts` 接受 CDP 离线字形核验。`FrameState.page.evidence` 记录 `schema`、`sourceFrame`、`playbackMode`、`speed`、`videoSize`、`camera`、`activeSpotlights` 与 `activeAnnotations`。

### B 面物理纸艺 3D 案例引擎与单期自定义 3D 模块

B 面三维案例页（`papercraft-board`、`papercraft-notebook`、升级版 `diorama-3d` 与 `custom-stage3d`）复用宿主的唯一 `THREE` 实例、唯一 WebGL2 渲染器、`rig` 纸艺双影光照与 `inkFactory` 材质，并由暂停态锁定 GSAP 时间线（在挂载期预缓存关键帧并在每次 `hf-seek` 同步精确求值后立即休眠 `gsap.ticker`）驱动物理弹性回弹、曲面翻页顶点形变、折纸弹起、荧光笔笔触、3D 盖印、零件爆炸分离与 3D 空间引线投影，确保顺排、乱序与冷跳重放 RGBA 零像素差。

每帧经共享 4×MSAA 离屏 `WebGLRenderTarget` 借出标准 `SurfaceLease` 并由唯一 `pagePass` 合成，天然兼容 Portal 屏面交棒、Disc 翻转盘、诊断逐字节校验、顶层双角壳 `#shell` 与品牌/字幕保留区门禁；3D 空间引线标注卡片在投影后自动避让品牌门牌、双角壳与字幕条，并在声明离线字体时接受 CDP 字形覆盖验证。

`custom-stage3d` 模块须实现离线确定性挂载契约：`mount({ THREE, scene, group, camera, lights, paints, gsap, beats, events, safeZone, props, assets, models, config, fps, width, height, setView, projectPoint, createTextTexture, createPaperStrip, createPushpin, createDeskSurface, createMiniature, createTimeline })` 返回含 `seek(localFrame, ctx)` 及可选 `dispose()`/`destroy()` 的句柄；除复用 `scene-module` 离线零外网与时钟确定性门禁外，规划期与运行时均阻断 `WebGLRenderer`/`OffscreenCanvas`/`getContext`/`createElement`/`document`/`window` 调用。
