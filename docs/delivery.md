# 离线审片、交付与归档

沿用[创作入口](creation.md)和[安装代](activation.md)。下文 magic 表示从仓根运行 `python3 -B -m apps.creator.entry`。除独立复读外均加 `--generation INSTALL --root WORKS --work ID --variant ID --json`。doctor 只需两个根。每次写修订都传当前 --expected-rev，成功后使用回执的新 rev。

## 运行时

真实根由 launcher.acquire_generation 持有租约，整个命令只消费该代视图、规则、资产与许可。只有 adopt 可以明确比较已固定的旧代和目标根当前代，旧代仅短时核验，禁止用于执行。可在同一安装根 sync 后指定 --to 为该根，也可指定另一同 profile 的安装根。先 --dry-run，再 --apply。回滚后原代不可用报 generation-missing，其他绑定差异报 pin-mismatch。假代仍供原有创作测试，不能进入 final。

R 的 lock.json 固定 three、esbuild、目标平台的 @esbuild 包、browser 和 hostSha256。可直接使用经准入的 R 对象 asset://public/runtime/host。对于独立安装的离线可执行包，按 R 锁从 `INSTALL/runtime/<hostSha256>/host.mjs` 读入并校验。该包须预先提供，管理端 sync 不生成这个目录。若宿主对象已登记则只使用该对象。仅有管理端烟测所需 frame.mjs 的代无法渲染。当前宿主按 Show 资源句柄内置纸灯场景。参考[隔离安装样例](../tests/delivery/fixture.py)。正式命令不从开发树构建宿主，不下载模块。final 另验 R 求值器、已登记宿主及 Work 正式闭包的 final-render 许可。

## 从本地音轨交付

1. new 后 import script、audio、show、metadata（含 title），用 align --file 提交人工校正。plan、preview、check 可反复运行。普通 check 和降档预览都不能用作 final 证据。
2. `cover --expected-rev N` 离线绘制 1920×1080 标题图，标题最多 96 字符。输入摘要绑定标题元数据、文稿、规则和运行时。取 WORKS/ID/candidates 下 outputs 对应摘要的 PNG 审看，用 `accept --target cover --candidate "$C" --expected-rev N` 提交。可选服务走 [Provider 协议](providers.md)。
3. `check --final` 按实际画布逐帧取证，不推进修订。按 evidence.display.frames 中的 sha256 顺序查看 objects 路径下的 PNG，配合已校正的唯一 WAV 审听。确认后用 `accept --target final --review "$REVIEW" --expected-rev N`。REVIEW 必须取自本次回执的 review 字段。接受和渲染均重解析 FormalSnapshot/v1 并在同一 final 实现上逐帧复核，检查计划、镜头、字体和字形计数、资源、规则、WorkPin、主轨、封面、宿主、渲染器、GPU、sRGB 与像素尺寸。人工决定由显式命令记录，不证明操作者身份。
4. `render --expected-rev N` 核验当前修订的接受状态并提交 DeliveryReceipt/v1。收据以对象摘要引用无损 PNG 序列、原始主轨 WAV 和正式封面 PNG。接受本身会推进修订，所以同时保留审片修订和交付输入修订。改灯保留对齐，换音须重新对齐，改标题需重做封面，换代须重新审片。旧交付保留历史。
5. `archive --out "$NEW"` 从当前版最近一次已提交交付导出到新的独立目录，拒绝覆盖。包含逐帧 PNG、master.wav、cover.png、正式快照、审片和接受收据、交付收据、规则、WorkPin 与 ArchiveManifest/v1。封存后自动复读。单独运行 `magic archive --verify "$NEW" --json` 无需原 Work、安装根、浏览器或网络。失败字段定位文件，成功返回 manifest 和 delivery 摘要。P0 防误改，不能抵御同账户重写整条链。

封装格式为带整数时间戳清单的帧序列和一条 PCM WAV。视频以 fps.p 为时基，每帧增加 fps.q，音频从样本 0 起，零编码前摇和延迟，主轨提前结束时清单标明尾部静默。独立短脉冲信号在起点、各切点和末帧比对实际帧号、时间戳与样本位置，不叠加到成品。页面强制静音，只放行确定性图解，当前不支持视频子卡。没有 ffmpeg、混音或压缩视频导出步骤。

离线验证用 `sh scripts/mh-check.sh --suite delivery`。
