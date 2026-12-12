---
name: verify-magic-video
description: 为 Magic Video vNext 的 Poteto 证据门独立实跑绑定旅程，生成无身份回执供 Mac 受控执行者提交。
---

# 独立验证

## 绑定目标

1. 仅由异营非作者验证。核对 Poteto 卡 `schema: 2`、目标线 `vnext`、`targetVersion`、`change` 的 `id/base/tree/riskPolicyHash` 及 `requiredJourneys`。在对应冻结树的隔离副本实跑。目标变化时作废旧证据，重新绑定。
2. 在 [FEATURE_MAP.md](../../FEATURE_MAP.md) 逐项匹配必验 ID、归属卡、套件目录和可观察结果。跨卡时运行基础套件及本卡注明的附加套件，同一套件可一次覆盖多个 ID。按当前绑定选择，表中的规划状态不能免验。缺映射、缺目录、缺可执行测试、跳过必验行为或输出不符均判 `FAIL`。
3. 不使用生产内容、外部服务或作者的运行结果。以独立命令和原始输出证明结果。物理设备不可用时记录 `INCONCLUSIVE` 和缺口。J15、J16 分别要求原生 Windows GPU 和 NTFS 收据，Mac 结果不能替代。

## 执行与判定

从导出树根目录先运行全检，再逐个执行选中的目录名。例如 J0 用 `skeleton`，J1 用 `host`，J2 在 S2B1 还需 `contract` 和 `work`。每次记录命令、退出码、标准输出和错误输出。

```sh
sh scripts/mh-check.sh
sh scripts/mh-check.sh --suite skeleton
```

通式为 `sh scripts/mh-check.sh --suite <name>`，对应 `tests/<name>/`。`run.sh` 优先，否则分别执行 `test_*.py` 和 `*.test.mjs`。Python 测试目录带 `__init__.py` 供 `unittest discover -t .` 导入。全检只发现已提供的套件，必须核对各旅程的实际断言和产物。任一必验命令非零即 `FAIL`。

J0 还需 Mac 受控执行者在无 `.git`、已清除 `GIT_*` 的隔离导出树中运行生效仓外配置的 `checks[0].argv`。分别留存旧树、新树各自全检通过，混杂树、缺标记、伪标记（坏 schema）、缺入口各自拒绝的六份证据。不得改写配置或用仓内套件冒充仓外分派结果。

## 交接证据

在获准的独立产物目录保留日志、对照图或测量报告。每段至少一个可读常规文件，每个 ≤10 MiB，不用目录、链接或敏感数据。大文件按可核验区间拆分。使用 Mac 提交时可读的绝对路径，保留到确认收存。

输出 `evidence.json`。下例是结构模板，替换版本、绑定四字段、旅程和实测内容。卡的 schema 与身份均不写入文件。每个 `kind` 至多一段，`verify` 的 `journeys` 只列本次有证据的 ID。结论可用 `PASS`、`PASS+NOTES`、`FAIL` 或 `INCONCLUSIVE`。未执行时 `exitCode` 为 `null`，写明阻塞，禁止填成功值。

```json
{
  "targetVersion": 1,
  "change": {"id": "<id>", "base": "<base>", "tree": "<tree>", "riskPolicyHash": "<riskPolicyHash>"},
  "sections": [{
    "kind": "verify",
    "journeys": ["J0"],
    "verdict": "INCONCLUSIVE",
    "command": "<逐条实跑命令>",
    "expected": "<旅程必证结果与预期退出码>",
    "actual": "<逐项观测值、退出码和未决项>",
    "exitCode": null,
    "environment": "<系统、架构、工具版本及适用的后端>",
    "artifacts": ["<日志绝对路径>"]
  }]
}
```

若另派 `interrogate`，独立交接同形回执。通过须提供 `safetyFact` 和 `safetyProof`。失败须附 `findings`，逐条写 `reproCommand`、`expected`、`actual`、`verifiedByOrchestrator`，至少一条由编排方实际复现后确认。

将文件和产物交给 Mac 受控执行者。验证者不写看板。仅受控执行者核实身份与最新绑定后执行以下命令，身份参数由其成组注入。

```sh
mh board verify "$card" "$change" --file "$evidence" \
  --verifier-thread "$thread" --verifier-run "$run" --by "$camp:$model"
```
