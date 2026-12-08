# 历史地图桌供页

## 直接挂载

在宿主卡的 `references` 声明 `history-map/map-page`，通过 `component install history-map/map-page` 装入作品，读取已安装入口的 `meta` 和 `create`。用 1920×1080 包装层，设置 `data-hf-page` 为页面实例 ID，设置 `data-hf-page-asset="history-map/map-page"`。包装层内依次放同尺寸画布和定位到全页的 `.hf-page-overlay`。加载工程本地 `runtime/three.min.js` 和冻结外观字体，按宿主约定传 `{canvas, overlay, fontFamily, seed, quality}`。等待 `ready`，再以 `apply(t)` 定位。退出时调用 `dispose()`。

默认演示为六秒的三皇会战地图示意。先看联军向南翼推进，再看法军向普拉岑高地推进，最后看高地东侧的阵线变化。蓝色和绿色图钉表示阵营，米色纸面上的路网和高地始终保持地理关系。

可传 `spec` 替换 `hills`、`stream`、`roads`、`villages`、`pins`、`advances`、`camera` 或 `plates` 中的任意一组。地图坐标 `[x, z]` 的 x 向东，z 向南。轨迹用 `{from, to, side, at, end}`，镜头控制点用 `[px, py, pz, tx, ty, tz]`（机位和注视点），牌面用 `{id, kind, text, x, y, from, to, side?}`。`side` 取 `blue` 或 `green`，`kind` 取 `date`、`place` 或 `action`。按 `layoutAt(t)` 复核牌面，将阅读区保持在 x 120–1800、y 110–800。

## 定制完整战役页

安装 `history-map/world` 与 `history-map/plates`，把作品的事实表、地图数据、镜头、纸片和牌文放进自己的 `scenes/<battle>.js`。沿用公开 `meta` 和 `create`，给实例设置 `mode: 'page'`。可以用 `wrapHistoryPage(factory, pageMeta)` 包装工厂，再导出返回的 `meta` 和 `create`。容器写 `data-hf-page` 和 `data-hf-page-asset="project"`，字体从宿主闭包取得。等包装层可见后核对布局框，检查翻牌、缩放及字幕安全区。

逐牌登记事实表和出处，另用史实底线表核对人物在场、军服与旗帜年代、地理方向及战役时间。画面先交代地图关系，再以近景呈现动作。战斗大场面沿用卡片指南，让前、中、远景都有可信的队伍规模，分清敌我、行军方向与动作顺序。

两条路径都使用 `surface: 'composite'` 与 `textureFrame: 'none'`。D2-A 转场用平面 `via` 或整页上盘，借用含画布与纸牌的活包装节点。调用 `textureFrame()` 会抛出 `TypeError`。
