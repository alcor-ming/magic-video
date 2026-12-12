# Magic Video vNext

从语义时间线到离线成片的公开开发树。当前交付为 S00 骨架与离线门禁。后续能力、验收标准和 Windows 待验项见 [旅程总表](FEATURE_MAP.md)。

准备 POSIX `sh`、Python 3.12+ 和支持 `node --test` 的 Node.js。无需安装第三方包。在根目录执行以下命令，导出树无需 Git 元数据。

```sh
sh scripts/mh-check.sh
sh scripts/mh-check.sh --suite skeleton
```

开发前阅读 [AGENTS.md](AGENTS.md)。独立验证使用 [verify-magic-video](skills/verify-magic-video/SKILL.md)。许可见 [Apache-2.0](LICENSE)。
