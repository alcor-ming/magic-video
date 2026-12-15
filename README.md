# Magic Video vNext

Magic Video 把 Show/v1 时间线、主轨 WAV 和校正后的字幕编译为逐帧计划。离线宿主用单实例 Three.js 和 WebGL2 合成纸板舞台、动态页面、头像与字幕。作品按修订保存，固定安装代、规则和资产。公开树只含公开代码与合成样本，禁用 Git LFS。

| 命令入口 | 动词 |
|---|---|
| `python3 -B -m apps.creator.entry`（magic，17 个） | new、variant、show、catalog、import、align、plan、preview、check、adopt、doctor、voice、prepare、cover、accept、render、archive |
| `python3 -B -m apps.admin`（magic-admin，4 个） | build、sync、status、rollback |

## 从部署到交付

1. 按[部署手册](docs/deployment.md)校验公开 R 运行时轨和 publicP 纸灯样片轨，预览并激活安装代。personal 组合还需独立确认的私包摘要。用 `distribution.runtime.install` 离线构建并封存宿主，再运行 `magic doctor`。
2. 按[创作指南](docs/creation.md)新建作品，导入文稿、时间线、音轨和标题，校正对齐。运行 plan、preview 和 check。换代时显式 adopt。
3. 按[交付指南](docs/delivery.md)审看并接受封面，执行 `check --final`，逐帧审片、审听并接受本次 review。render 生成无损 PNG 序列、主轨及收据。archive 导出至新目录后，可脱离作品和安装根执行 `magic archive --verify`。

## 离线验证

开发全检使用 Python 3.12、Node.js 24、Git、POSIX sh 和[锁定的离线依赖及硬件浏览器](docs/deployment.md)。从仓根或无 Git 元数据的导出树运行。

```sh
sh scripts/mh-check.sh --suite skeleton
sh scripts/mh-check.sh --suite deployment
sh scripts/mh-check.sh
```

[旅程与 Windows 待验项](FEATURE_MAP.md) · [Show 契约](contracts/show/README.md) · [公开准入与规则](docs/admission.md) · [安装代与恢复](docs/activation.md) · [可选服务](docs/providers.md) · [纸灯审片](docs/lantern-review.md) · [开发约定](AGENTS.md) · [独立验证](skills/verify-magic-video/SKILL.md) · [Apache-2.0](LICENSE)
