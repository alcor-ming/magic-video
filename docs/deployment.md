# 本机离线部署与回滚

从可信代码根运行命令。安装工具使用 Python 3.9+ 标准库，装配需要 Git 和 Node.js 24。准备与 [Web 锁](../web/package-lock.json) 一致的 three、esbuild 和本机平台包，可设置 `MAGIC_VIDEO_R_NODE_MODULES` 指向预备好的模块目录。未指定且没有 web/node_modules 时，[构建配方](../distribution/runtime/recipe.mjs)只用本地 npm 缓存在临时目录离线还原。按配方准备 Chrome Headless Shell 158.0.8127.88 和硬件 WebGL2。

下文用 `REPO` 表示干净的公开 Git 源，`PACKAGES` 是仓外已有空目录，`INSTALL` 是本次安装根，`WORKS` 是已有独立作品根。使用互不嵌套的实体路径，拒绝符号链接。首次安装选用新根，保留既有作品和未受管文件。

```sh
REPO="$(pwd -P)"
admin() { python3 -B -m apps.admin "$@"; }
magic() { python3 -B -m apps.creator.entry "$@"; }
runtime() { python3 -B -m distribution.runtime.install "$@"; }
runtime check-tracks --source "$REPO" --json
admin build --track R --source "$REPO" --out "$PACKAGES/R.json" --json
admin build --track publicP --source "$REPO" --out "$PACKAGES/publicP.json" --json
```

校验入口比对求值器、产品规则、Web 依赖、浏览器版本和纸灯样片，运行[四道准入门](admission.md)并重建宿主核对摘要。合成样本的预览记录标明 Codex 审阅，发布前另行完成人工核准。build 从 Git 提交读取，不接受脏树，输出文件须不存在。无 Git 的导出树可做 check-tracks 和测试，部署可直接使用已核验的包。

## 选择一种组合

public 只使用 R 与 publicP。先核对变更轨与来源收据，再加 `--apply` 激活。

```sh
admin sync --root "$INSTALL" --profile public --r "$PACKAGES/R.json" --p "$PACKAGES/publicP.json" --json
admin sync --root "$INSTALL" --profile public --r "$PACKAGES/R.json" --p "$PACKAGES/publicP.json" --apply --json
```

personal 在单独安装根装配。由授权方另行提供 privateP 包 `PRIVATE_PACKAGE` 和独立确认的 receipt.content 摘要 `PIN`，两者均留在公开树之外。缺包或摘要失配时停止。

```sh
admin sync --root "$INSTALL" --profile personal --r "$PACKAGES/R.json" --p "$PACKAGES/publicP.json" \
  --private "$PRIVATE_PACKAGE" --private-digest "$PIN" --json
admin sync --root "$INSTALL" --profile personal --r "$PACKAGES/R.json" --p "$PACKAGES/publicP.json" \
  --private "$PRIVATE_PACKAGE" --private-digest "$PIN" --apply --json
```

## 安装宿主与验收

```sh
admin status --root "$INSTALL" --json
runtime install --root "$INSTALL" --source "$REPO" --from-install --json
magic doctor --generation "$INSTALL" --root "$WORKS" --json
```

记录 status 的 pointer.currentGen 供回滚。sync 只激活安装代。安装工具按当前代 R 锁校验本机浏览器、构建离线宿主，摘要相符才将只读文件原子发布到 `INSTALL/runtime/<hostSha256>/host.mjs`。省略 `--from-install` 使用源码的 [R 锁](../tracks/R/lock.json)，适合预置宿主。重复安装相同内容不改写。遇到 runtime-mismatch、链接或未封存文件时停止，核实代码版本与目标目录，保留异常现场。仅无浏览器故障测试可用 `--skip-browser-check`。

确认 doctor 回执的 R.prebuilt 为真后，按[交付流程](delivery.md)审片、接受并导出。在独立进程执行 `magic archive --verify "$ARCHIVE" --json` 复读，保留 manifest 与 delivery 摘要。

## 更新与回滚

更新前保存原代 ID 为 `GEN`。sync 可只指定变更轨，仍先预览。R 变化时使用对应源码安装并复查宿主。作品保持原绑定，需要迁移时先 `adopt --dry-run` 评估失效范围，再显式应用。

```sh
admin rollback --root "$INSTALL" --to "$GEN" --json
admin status --root "$INSTALL" --json
magic doctor --generation "$INSTALL" --root "$WORKS" --json
```

核对 currentGen 回到指定代、序号递增。若旧宿主缺失，用对应版本的源码和当前代锁重新安装。指针或历史异常按[恢复手册](activation.md)诊断，不手改受管文件。

J15、J16 均为 DEFERRED_WINDOWS。切换前仍需原生 Windows 物理 GPU 的 ANGLE/D3D11 重放和本地 NTFS 的共享句柄、原子切换与崩溃恢复验收。详见[旅程总表](../FEATURE_MAP.md)。
