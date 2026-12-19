# 托管草稿与五帧自检

## 托管草稿热更

```sh
python3 -B -m apps.creator.entry preview --dev --root "$WORK_STORE" \
  --generation "$GENERATION" --draft-root "$DRAFT_ROOT" \
  --work sample --variant wide --frames 24 --watch
```

`DRAFT_ROOT` 使用系统临时目录内的 `magic-draft-*` 物理目录。将 `show.yaml`、`alignment.yaml` 和 `draft.json` 放进 `$DRAFT_ROOT/sample/wide/`。目录和文件按实际名称核对，拒绝符号链接及大小写、Unicode 别名。

```json
{
  "schema": "ManagedDraft/v1",
  "audioId": "synth-v1",
  "resources": "resources.json",
  "assets": {
    "asset://work/actor": "assets/actor.png",
    "asset://work/square": "assets/square.ttf"
  },
  "audioFile": "draft.wav",
  "envelopeFile": "envelope.json"
}
```

`audioId` 与对齐表一致。`resources.json` 使用 `ShowResources/v1`，支持引用固定代的 `public`、`overlay` 及草稿的 `asset://work/...` 素材。局部素材放在变体的 `assets/` 下，支持 PNG、JPEG、TTF、OTF 和 WOFF2。可选 WAV 的采样率和样本数须与对齐表一致。逐字对齐、`@word` 和字体闭包沿用正式编译规则。纸雕舞台的有声角色需要 `envelopeFile`。该文件使用正式干声包络的 `voiceId`、`stepSamples` 和 `rms` 字段，`voiceId` 须与对齐表的 `audioId` 一致。包络变更会触发同帧热更。

`--generation` 接受固定代目录、安装根或其 `managed/current.json`。会话固定首次解析的代，以只读方式加载资产和宿主。加 `--dev-root` 可从当前代码工作树重打宿主并监听模块图。合成草稿继续使用 `--dev --dev-root <repo> --root <magic-synthetic-*>`。

`--watch` 在输入变化时重新捕获当前帧。无效编辑沿用上一成功构建并显示 `DRAFT · 已过期`。修复后恢复 `DRAFT`。输出始终标为 `DraftSnapshot/v1` 和 `deliveryEligible: false`，禁止用于验收和正式渲染。

## 外层音频审片

`web/dev/audio-sync.mjs` 的 `createAudioReview` 由外层调用。后端提供同步命令 `start(sample)` 和 `stop()`，可选 `position()` 返回外层播放的绝对整数样本位置。缺少位置时使用传入的毫秒时钟 `now()`。审片方用 `tick()` 推进画面，也可用 `seekSample()` 或 `seekFrame()` 精确定位。暂停和定位会取消上一代请求。宿主通过静默 seek 出帧，播放追赶时统计跳过的帧数。

直接运行 `web/dev/preview.mjs` 时可附加 `--audio-sync`。批测输出每个请求帧的 `audioSync` 状态。托管参数用 `--managed <generation> <work-store>`，位置参数中的 `devRoot` 可留空。

## 480 px 五帧自检

正式 `preview` 和 `check` 均可传 `--feed-sheet /path/to/feed-sheet.png`。`check` 先跑开场门禁。草稿预览也支持此选项，记录同一构建的带水印画面。

输出为 2400 × 298 PNG，取样时刻为 0、0.5、1、1.5、2 秒。画面以区域平均法缩至 480 × 270，每格上方标注请求时刻、量化帧号及相邻画面差异。短片超出末帧的时刻统一取末帧。旁置的 `feed-sheet.json` 包含源截图摘要、每对画面的归一化绝对像素差和 `meanFrameDiff0to2s`。输出父目录须已存在，路径须在 Work store 和安装代之外。

## 开发预览 DOM 点选微调

在 `magic preview --dev`（托管草稿或合成草稿）的草稿变体目录中，可放置并监听 `layoutOverrides.json`（`LayoutOverrides/v1`）。通过公开 CLI 附加 `--tweak` 启用交互微调：

```sh
# 单次草稿微调预览（输出带浮层截图、tweakNodes 与当前 layoutOverrides）
python3 -B -m apps.creator.entry preview --dev --tweak --json --root "$WORK_STORE" \
  --generation "$GENERATION" --draft-root "$DRAFT_ROOT" \
  --work sample --variant wide --frames 248

# 启动本机 127.0.0.1 浏览器点选微调服务（首行输出 url / browserUrl，刷新保留已落盘覆盖）
python3 -B -m apps.creator.entry preview --dev --tweak --watch --json --root "$WORK_STORE" \
  --generation "$GENERATION" --draft-root "$DRAFT_ROOT" \
  --work sample --variant wide --frames 248
```

开发浮层挂载于 `<main>` 之外的 `#mv-dev-tweak`，支持在浏览器中点选模板或自定义场景里带 `data-node-id` 的 DOM 节点，即时调整 `x`/`y` 偏移、字号 `fontSize` 与间距 `spacing`，并原子写回当前隔离草稿目录内的 `layoutOverrides.json`，同时触发同帧热更。

草稿微调严守 `DRAFT` 边界：非 `--dev` 的正式 `magic preview --tweak` 会被 `dev-isolation` 拒绝，绝不修改正式 Work store 或安装代。确认满意后，通过 `magic import --kind media --file layoutOverrides.json --uri asset://work/layout-overrides --expected-rev N`（或 `core/domain/work/overrides.py` 的 CAS 写入接口）按作品修订号正式提交。
