# S0 演出与编译契约

## Show/v1

作者只维护 `show.yaml`。`packs/public/examples/lantern-contract/show-integer.yaml` 是独立测试向量。Python 3.12 从仓根运行下列命令，追加 `--report` 可单独取报告。

```sh
sample=packs/public/examples/lantern-contract
python3 -B -m core.domain.timeline "$sample/show.yaml" "$sample/alignment.yaml" synth-v1
```

`minimal.yaml` 是一帧最小编译输入，使用以下独立对齐表，传入当前主轨不可变身份 `silent-v1`。渲染另需同名资源实现。身份由调用者从实际主轨修订取得，校正只对同一身份有效。

```yaml
audioId: silent-v1
sampleRate: 48000
samples: 1600
cues: []
```

UTF-8 YAML 1.2 子集接受每层两空格的块映射、列表、单行流式容器、单引号或 JSON 双引号字符串、简单标识符、十进制数和小写布尔量。禁止制表符、重复键、未知字段、标签、锚点、别名、隐式日期和求值。ID 匹配 `[A-Za-z][A-Za-z0-9_-]{0,63}`。资源、文本和声音片段均按 ID 映射。空间量可用小数。

| 字段 | 输入规则 |
|---|---|
| `canvas` | 正整数 `width,height`，正整数或分数 `fps`。`frames` 为正整数，`end` 为带引号的 cue 引用，两者互斥。都省略时取主轨总样本数。禁止截断主轨，延长时声音补静默，镜头与灯光保持末键，主表面须覆盖余段。 |
| `assets` | 唯一 `id` 与 `kind`，种类为 stage、actor、prop、page、portrait、text。page 另需正整数 `frames`，同帧率且不循环。 |
| `stage` | `set` 引用舞台。`nodes` 含 `id,asset,at,pivots`，道具另有 `parent` 指向 `节点.支点`。`at` 为相对父支点偏移，根使用世界坐标。`actions` 每通道唯一，支点写 `target,span,delta,after`，结束模式 hold 或 reset。发光写 `target: 节点.glow` 及 `keys`，每键含 `frame,value`，取值 0 到 1。 |
| `lighting,camera` | 严格递增的非空 `frame` 序列。灯光键带 day、dusk、night 之一的 `preset`。镜头键带 `eye,aim,fovY`，目标须为已声明支点。 |
| `edit` | 有序 `span` 必须首尾衔接。A 仅写 `surface,span`。B 加唯一实例 `id`、`page,sourceIn`，可选 `portrait` 含 `speakerId,assetHandle,identifiesSpeaker`。 |
| `speakers,captions,titles` | 说话人声明 `id,side`，方位 left 或 right。字幕列出 cue ID，允许空表与静默，拒绝同时发言。对齐表每条含唯一 `id`、去前摇与混音偏移后的整数样本 `start,end`、`speaker` 和文字句柄 `text`。舞台标题含 `span,text,role`，角色为 hook 或 label。 |

时间字段接收非负安全整数帧或 `"@cue:explain.end - 0.5s"`。语法为 `@cue:<id>.(start|end)` 后可接一次有符号偏移，`f` 仅允许整数，`s` 允许十进制定点。`@word` 预留，缺词级校正必须报错。编译器以 `Fraction` 一次求 `ceil((a/S + u/v) * p/q + k)`，共享有理边界复用量化结果，整数保持原值。先检查精确范围，再检查半开区间与碰撞。总帧数 N 可作右端，绘制仅用 `[0,N)`。播放查询 `playback_frame` 独立取 `floor(t * p/q)`。

## ShowPlan/v1

`compile_show(show_text, alignment_text, audio_id)` 返回只读映射和报告。递归映射与元组以 `json.dumps(plan, default=dict)` 导出。顶层为 `schema,id,width,height,frames,fps,assets,stage,camera,lighting,edit,speakers,captions,titles`。`fps` 为约分的 `{p,q}`。时间量均为 JS 安全整数帧。映射按键排序，节点父先子后，动作以通道索引，字幕与标题按区间排序。`assets` 按 ID 索引，`speakers` 映射方位。每段 `edit` 包含 `span,primarySurface` 及可选 `portrait`，字幕含 `id,span,speakerId,text`。无主轨原文、源码路径或第二时间字段。

最小样例的合法切段为 `{"span":[0,1],"primarySurface":{"kind":"Stage","stageId":"studio"}}`。非法 `{"span":[0,0],"primarySurface":{"kind":"Stage","stageId":"studio"}}` 为空区间。

## CompileReport/v1

`lines` 按逻辑文件名和源路径索引一基行号，`positions` 映射作者时间字段到帧号，`dependencies` 将 cue 边界反查到引用路径。三者与 `schema` 必需，报告留在编译侧。最小样例无语义依赖，`dependencies` 为 `{}`，`positions["$.edit[0].span[1]"]` 为 `1`。非法报告如 `{"schema":"CompileReport/v1","lines":[]}` 缺少字段并误用数组。

| 替换最小样例内容 | 必须失败的原字段 |
|---|---|
| `span: [0, 0]` | `$.edit[0].span[1]` 为空，建议合并 |
| `aim: actor.nose` | `$.camera[0].aim` 悬空 |
| `frame: 0.0` | 该键 `.frame` 非整数 |
| `frames: 1, frames: 2` | `$.canvas.frames` 重复 |

异常 `CompileError` 带 `source,line,path` 和原因。样例缺口及反例由 `tests/contract/test_timeline_j2.py` 固定。
