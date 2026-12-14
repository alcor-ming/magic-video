# 离线审片、交付与归档

沿用[创作入口](creation.md)和[安装代](activation.md)。下文 magic 表示从仓根运行 `python3 -B -m apps.creator.entry`。除独立复读外均加 `--generation INSTALL --root WORKS --work ID --variant ID --json`。doctor 只需两个根。每次写修订都传当前 --expected-rev，成功后使用回执的新 rev。

## 运行时

真实根由 launcher.acquire_generation 持有租约，整个命令只消费该代视图、规则、资产与许可。只有 adopt 可以明确比较已固定的旧代和目标根当前代，旧代仅短时核验，禁止用于执行。可在同一安装根 sync 后指定 --to 为该根，也可指定另一同 profile 的安装根。先 --dry-run，再 --apply。回滚后原代不可用报 generation-missing，其他绑定差异报 pin-mismatch。假代仍供原有创作测试，不能进入 final。

R 的 lock.json 固定 three、esbuild、目标平台的 @esbuild 包、browser 和 hostSha256。可直接使用经准入的 R 对象 asset://public/runtime/host。对于独立安装的离线可执行包，按 R 锁从 `INSTALL/runtime/<hostSha256>/host.mjs` 读入并校验。该包须预先提供，管理端 sync 不生成这个目录。若宿主对象已登记则只使用该对象。仅有管理端烟测所需 frame.mjs 的代无法渲染。当前宿主按 Show 资源句柄内置纸灯场景。参考[隔离安装样例](../tests/delivery/fixture.py)。正式命令不从开发树构建宿主，不下载模块。final 另验 R 求值器、已登记宿主及 Work 正式闭包的 final-render 许可。

## 从本地音轨交付

1. new 后 import script、audio、show、metadata（含 title），用 align --file 提交人工校正。plan、preview、check 可反复运行。普通 check 和降档预览都不能用作 final 证据。
2. `cover --expected-rev N` 离线绘制 1920×1080 标题图，标题最多 96 字符。输入摘要绑定标题元数据、文稿、规则和运行时。取 WORKS/ID/candidates 下 outputs 对应摘要的 PNG 审看，用 `accept --target cover --candidate "$C" --expected-rev N` 提交。可选服务走 [Provider 协议](providers.md)。
3. `check --final` 渲染一次正式画面，把每帧截图直接送入 FFmpeg，生成一份含 H.264 视频和 AAC 主音轨的 MP4。命令不推进修订。打开回执的 `videoPath`（`WORKS/ID/reviews/<review>.mp4`）人工审片，也可把同一文件交给 Gemini 原生多模态能力审查画面和声音。`evidence.display.frames` 保留每帧的时间戳、截图摘要和字体证据。确认后用 `accept --target final --review "$REVIEW" --expected-rev N`，其中 REVIEW 取自本次回执的 `review`。accept 核对 MP4 摘要和音视频元信息，复拍首帧、各切点和末帧，核对像素摘要、字体及渲染环境。接受由显式命令记录。
4. `render --expected-rev N` 核验接受状态、正式快照和同一 MP4 后签发 DeliveryReceipt/v1，全程零重渲染。收据引用 MP4、原始主轨 WAV 和正式封面 PNG。接受会推进修订，收据同时保留审片修订和交付输入修订。改灯保留对齐，换音须重新对齐，改标题需重做封面，换代须重新审片。旧交付保留历史。
5. `archive --out "$NEW"` 将当前版最近一次交付导出到新的独立目录并自动复读。目录共 11 个文件，包含 master.mp4、master.wav、cover.png、7 份收据和 manifest.json，无逐帧 PNG。单独运行 `magic archive --verify "$NEW" --json` 需要本机 ffprobe，可离线使用，无需原 Work、安装根或浏览器。失败字段定位文件，成功返回 manifest 和 delivery 摘要。P0 防误改，不能抵御同账户重写整条链。

正式画面使用 yuv420p、sRGB 和计划的有理帧率。收据以 fps.p 为时基，每帧增加 fps.q。MP4 的 AAC 主轨从样本 0 起，按计划结束样本补足静默，原 WAV 随档保留。独立短脉冲证据核对起点、各切点和末帧的帧号、时间戳与样本位置。页面强制静音，只放行确定性图解，当前不支持视频子卡。

`doctor` 在 `media` 中报告 ffmpeg、ffprobe 路径及 `available`。优先查询 `MAGIC_VIDEO_FFMPEG` 和 `MAGIC_VIDEO_FFPROBE`，只指定前者时也检查其同目录的 ffprobe（或 ffprobe.exe）。随后查询用户主目录下 `.t3/tools/ffmpeg/<target>/bin`（macOS arm64 为 `mac-arm64`，Windows x64 为 `win64`），最后从 PATH 查找。工具由操作者预先提供。

离线验证用 `sh scripts/mh-check.sh --suite delivery`。
