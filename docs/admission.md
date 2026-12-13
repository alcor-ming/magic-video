# 公开准入与安装代只读契约

从隔离根运行，Python 3.12+，仅用标准库。由调用方交付可信的安装根、清单和独立保管的人工记录。构建只消费通过检查的内存字节。公开侧不检出、扫描或加载私有根，待提交对象、安装清单、日志、截图与最终解包产物都要纳入待审树。

## 目录与权限

`core.store.catalog.resolver.install(roots, records, generation_id, policy_version, public_build=False)` 返回只读 `Catalog`。`roots` 按域指向各自独立的实体目录。公开构建传 `public_build=True` 和唯一的 `public` 根。创作侧只提供当前组合和当前作品的根。根的上级路径由安装方控制。

`records` 是对象数组，每项由 `/` 分隔的相对 `path` 和 `contracts.assets.model.ResolvedAsset` 字段组成。必填 `uri, domain, pack_id, version, sha256, size, kind, source, author, license, owner`。`size` 是字节数，`sha256` 是小写十六进制。位图另填 `dimensions: [宽, 高]` 和 `color`。`allowedPurposes, restrictions, dependencies, derivedFrom` 缺省为空数组。`variants` 从显式版本、语言和画幅组合键映射到完整 URI。选择该 URI 后单独解析，禁止拼路径猜测。

`asset://public/stage/terrace` 的每段只含小写 ASCII 字母、数字和段内单短横线。`public` 只引用本域，`overlay` 可引用本域与 `public`，`work` 可显式引用当前组合。索引拒绝重复 ID、包版本冲突、名称别名和特殊文件。在 macOS 用目录描述符逐级打开，逐项比对 `lstat` 与 `fstat`，同一描述符限长读入并核验。每根最多 8192 项、单文件 64 MiB、合计 256 MiB。Windows 原生句柄验收另归 J16。

`resolve(uri, context, purpose)` 返回已冻结的 `ResolvedAsset`。`dependencies` 和 `derivedFrom` 都参加拓扑排序，限制取并集，用途取交集。`deny:<用途>` 删除对应授权，`no-distribution`、未知权属与非公开域禁止 `public-pack-distribute`。`final-render` 单独授权。授权按代、策略版本、域、URI、用途隔离。`resolve_closure(uris, context, purpose)` 返回 URI 到 `/assets/<sha256>` 的只读表。宿主仅按此表映射 `context.content[uri]`，不得向浏览器交付整个目录或本机路径。

## 四道门

```sh
python3 -m distribution.admission PUBLIC_ROOT MANIFEST.json --approvals APPROVALS.json
```

清单与核准数组放在候选树外。`--gate allowlist|static|binary|approval|all` 默认 `all`，单门重建所需的前置输入。`distribution.admission.gates.admit(root, manifest, approvals)` 成功返回已核验的只读路径表。失败抛 `contracts.generation.canonical.ContractError`，CLI 非零退出并仅报告错误码。

1. `allowlist_gate(root, manifest)` 以 `public-pack-distribute` 核验完整正向清单、实物、来源和依赖权限。`kind` 可直接用小写扩展名。漏列、点文件和错域拒收。可在本机传 `local_fingerprints` 给 `admit`。`private_hit` 只返回布尔值，命中仅报 `local-match`，摘要表不进入清单或日志。
2. `static_gate(entries)` 是零外部依赖的确定性静态防泄漏门，检查失败即拒收（Fail-Closed）。检查路径、声明和 UTF-8 文本，拦截私有域、本机路径、未许可外部 URL、WHATWG 网络路径与控制字符变体，拒收未审内嵌 `data:` 和 source map。
   扫描 HTML、CSS、JS、Python、Shell、YAML、TOML 常见静态字面量及 YAML 块标量，归一化转义、实体、百分号及全角字符。仅 `urls` 或重复的 `--url` 显式许可完整外部 URL。每个文本最多 2 MiB，最多三层内联文本。`.yaml`/`.yml` 遵循 [Show 契约](../contracts/show/README.md) 的 YAML 1.2 安全子集原则，严格执行 Fail-Closed，接受空格缩进的块映射与块序列、单行流集合、单行 JSON 双引号字符串、单行单引号字符串、单行普通标量及标准 `|`/`>` 块标量，遇到制表符、标签 `!`、锚点或别名 `&`/`*`、指令 `%`、显式键 `?`、多行流集合、多行普通或引号标量、重复键及任何未解析语法均报 `unsupported-yaml`。
   静态门不承担图灵完备脚本的恶意代码沙箱职责，无法穷尽动态拼接、`eval`、`atob`、变量展开或冷门多语言解析器对同一输入的不同解释。
   恶意构造由 Gate 1 正向清单、代码审查、Gate 4 人工预览核准和运行时离线资产闭包共同防御。宿主仅按 `resolve_closure` 映射交付资产，不暴露本机目录，不开放未许可外网访问。
3. `binary_gate(entries)` 复查文件头、扩展名及归档内每一层的静态内容。只接收白名单文本、非隔行 8 位 PNG、基线单扫描 JPEG、受限 SVG、标准 PCM WAV、图集和单卷 ZIP。图集 `.atlas` 或 `.atlas.json` 含 `image` 相对路径及 `frames` 到 `[x,y,width,height]` 的映射。`distribution.admission.archive.Limits` 默认限 800 万像素、ZIP 三层、512 项、单项 16 MiB、累计展开 64 MiB、压缩比 100、十秒。只接收常规文件的 stored/deflate 连续记录，核对本地头、中央目录、CRC 和尾部，拒绝扩展字段、注释、加密与数据描述符。全程不落盘解压。
4. `approval_gate(expanded, approvals)` 对图片、矢量、样音、图集、JSON 与示例逐项核准，归档成员使用 `outer.zip!/inner.zip!/art.svg`。`ApprovalRecord` 含 `path, sha256, preview_sha256, reviewer, timestamp, status, owner, no_private`。预览摘要针对 `preview(path, data)` 生成的确定性 HTML 字节，封装图片、音频或转义文本。审阅者检查真实预览和权属后记录带时区 ISO 时间、`APPROVED`、匹配的所有者和 `no_private=true`。路径或内容变化须重新核准。工具不代签，也不根据哈希推断身份。

## 规则编译

```sh
python3 -m core.domain.policy --rules
python3 -m core.domain.policy --rules --card card.json --personal personal.json --work work.json --explain preview.scale
```

`core.domain.policy.compiler.compile_rules(product=None, *, card=None, personal=None, work=None)` 默认读 `policy/product.json`。各层按四类数组传递，行使用全局唯一的 `id`，同一层不得双写。按产品、卡、个人、作品顺序执行，不依赖逐文件基线摘要。

- `boundaries` 的 `allow` 只缩小，`deny` 为增量并集且优先，`required` 只能变严。放宽报 `boundary-relaxed` 并携带 `rule_id, layer`。
- `defaults` 只允许覆盖声明为 `overridable` 的 `value`，严格区分 `int, float, bool, str`，检查 `min, max, enum`。同一 `exclusive` 组只允许一个布尔能力为真。
- `slots` 仅可向 `open` 槽提交新 `binding`。实现 ID 唯一，接口一致，`major` 落在 `majors` 闭区间，`provides` 覆盖 `requires`，`depends` 指向已绑定槽位且无环。`asset` 显式指向原域 URI。
- `sections` 按名称排序，同名按层追加 `scene, text`。结构化 `claims` 按硬规则 ID 声明边界。显式声明的 `deny` 必须包含全部生效禁项，`allow` 只能缩小，`required` 只能收紧。冲突记入 `contradictions`，不改变生效边界。自然语言只供阅读，不参与执法。`EffectiveRules.explain(key)` 返回各层原值、操作、裁决和理由，未知键报 `unknown-rule`。

## Wave 3 交接

`contracts.assets.model.ResolvedAsset`、`contracts.policy.model.EffectiveRules`、`contracts.generation.view.GenerationView` 和同模块 `WorkPin` 均为冻结数据类。嵌套映射和序列复制为只读映射及元组。`canonical_json()` 输出排序紧凑 JSON 字符串，`digest` 为其 UTF-8 字节的 SHA-256。

S2A2 将已核验的 `generation_id, policy_version, runtime_id, pack_pins, assets, rules` 传给 `GenerationView`。包锁从包 ID 映射到实际包摘要，`assets` 从 URI 映射到已解析的安装资产，作品导入留在作品域。`profile="personal"` 另传 `private_pack` 和安装端实际验证得到的 `verified_private_digest`，缺包报 `private-pack-missing`，摘要不符报 `private-pack-invalid`。公开视图拒绝个人层。

S2B1 使用 `WorkPin.bind(work_id, variant_id, view)` 固定代、策略、运行时、包、资产内容和规则摘要，同时绑定 `profile, private_pack, verified_private_digest` 和完整视图摘要 `view_digest`。重开时调用 `pin.validate(view, work_id, variant_id)`，缺原代报 `generation-missing`，任一绑定不同报 `pin-mismatch`，`rule_id` 给出字段名。禁止自动换代或切换公开与个人视图。安装事务与作品持久化各归下游所有。
