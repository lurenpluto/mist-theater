# 迷雾剧场 · 雾港剧院

雾里的旧码头有一座剧院。谢幕以后，四个人要决定今晚相信谁。每次开演都可以换一个案子，将来还可以让真人和 AI 轮流扮演同一人物，散场后留下这局独有的漫画。

**0.2 AI 对照** 新增[两场 AI 排演](#02-的两场-ai-排演)和本地测试包。离线可先用合成回执体验对照和漫画跳转。真实推理需要已登录的 BuckyOS 用户或应用服务。

**0.1 离线排演** 已能让四名脚本演员演完两个案件。台词和动作顺序预先编排，提名和投票由各席当时见过的证据、投票策略和规则决定。每步自动保存，散场后能从六种视角翻阅本场漫画。全过程可断网运行。

## 打开排演室

在仓库根目录运行，使用 Deno 2.9.2 验证过，无需安装第三方包。若本机没有独立的 Deno，可以使用 BuckyOS 随附的版本。

```bash
export PATH="${BUCKYOS_ROOT:-/opt/buckyos}/libexec/buckyos-tool/runtime:$PATH"
deno task dev
```

打开 [本机排演室](http://127.0.0.1:18787/)，选择《最后一票》的「出示相纸」，点击「开幕」和「演至出示前」。这时已保存 12 次行动。

1. 切换顾团长和小满视角，分别打开「证物簿」。顾团长持有相纸，小满只听到转述。选择私聊格再换到观众，画面会退到此前最近一格公开内容。
2. 用 Ctrl+C 停止服务，重新运行 `deno task dev`。在「我的存档」选择同一局的「接着演」，点「演一步」。第 13 次行动后，小满也能看见相纸，但仍看不到先前的私聊。
3. 点「演至散场」。翻到对质，点击小满引用的证物，查看原件，再跳回发言。试试左右方向键、空格、手机横滑或连播。切换阅读视角不改变行动进度。
4. 换成「保守秘密」「拒交相纸」或《空台报幕》，对比证物和票数。所有场次共用同一套[排演引擎](app/engine/engine.ts)。

排演室是本机制作工具，有权查看全部身份和密票。请在未设置 `BUCKYOS_SERVICE_PORT` 的终端使用。脚本宿主模式下，[应用入口](app/main.ts)不开放本机制作工具。安装者的 AI 排演室另行校验应用会话。

## 生成可离线打开的漫画

```bash
deno task rehearse
```

每次新建四局，用浏览器打开 `.local/replays/index.html`。每局各有观众、顾团长、沈岚、小满、老魏、导演六份自包含 HTML。只分享对应场次的 `public.html`。观众版包括最终揭晓，未包含私聊、个人密票和私人身份。其余版本含有各自可见的秘密。

| [脚本编号](app/content/fogport/productions.ts) | 场景 | 预期结果 |
| --- | --- | --- |
| `last-vote-print` | 出示相纸 | 24 步，搜查获 3 票 |
| `last-vote-sealed` | 保守秘密 | 24 步，只有 2 票，未通过 |
| `last-vote-negative` | 拒交相纸 | 19 步，改查留底，获 3 票 |
| `empty-stage-delay` | 四班值机 | 22 步，按延时倒推，4 人一致 |

命令行和排演室共用 `.local/theater.sqlite`。单独排演时，下面的第一条命令会打印完整局号。将后续命令中的 `<局号>` 替换成该值。

```bash
deno task rehearse start last-vote-print 12
deno task rehearse list
deno task rehearse resume <局号> 1
deno task rehearse resume <局号>
deno task rehearse export <局号>
```

`start` 省略步数只开场，`resume` 省略步数演至散场。`export` 从存档导出已演部分，不推进对局。单场入口为 `.local/replays/<局号>/index.html`。数据库与导出物都留在本机，不进 Git。

## 0.2 的两场 AI 排演

选择同一案件，先跑四席 AICC，再让小满改用 xLLM。小满在开幕、调查、对质、密投各行动一次，有机会用只读工具核对她看过的证物和流转记录。两场使用同一模型和席位顺序。其他三人会根据当前场次听到的不同台词自行回应。

### 先验证离线链路

```bash
deno task test:ai
deno task simulate
```

使用本机 `/opt/buckyos/libexec/buckyos-tool` 的 SDK，已在 0.7.233 上验证。模拟运行不给网络权限，合成模型回答，实际运行 xLLM 工具循环。打开命令输出的 `.local/ai-rehearsal/<批次>/index.html`，点击小满的每次行动即可翻到对应漫画格。样本预设两场都查明真相，分别模拟 17 和 21 次请求，其中第二场查证 4 次。这里只检查流程，模拟耗时不能用于评估真实推理。四条原始脚本基准仍由 `deno task rehearse` 单独运行。

### 一次登录，自动跑完

在 Linux 的剧场仓库根目录执行。测试工具直接引用同级 `../buckyos-app-cookbook` 下的 `tools/test-grant`、`tools/ai-usage` 和隐藏密码提示。使用 Node.js 24.22.0、系统分发的 BuckyOS SDK 0.7.233 验证过，无需安装 npm 包。

```bash
node tools/ai-grant.mjs auto
```

这个命令**会消耗 AI 额度**。先在内存中复跑四场脚本，核对局长与结局。确认终端打印的账号、Zone、案件与开销上限后，在本机隐藏输入一次密码。默认授权 30 分钟，跑一批《最后一票》，先全席 AICC 再换小满，最多 38 次推理。登录后保持终端开着，工具会自动触发、核验、导出漫画并尝试注销。密码和令牌不写进日志、参数或存档。

- `node tools/ai-grant.mjs demo --case both` 在无登录、无真实模型请求的条件下演示同样的控制与验收流程，写入 `.local/grant-demo/`。演示故意总投第一人，可能误判，便于区分程序正确性与推理质量。
- `node tools/ai-grant.mjs auto --case empty-stage` 单独测第二案。选 `--case both` 会在一批内顺序测两案，默认 60 分钟，每批最多 74 次推理。设置 `--batches N` 时会按批数放大额度，自动模式无需再次确认。用 `--minutes N` 调整总时限，续期不会延长该时限。
- 缺席、越权、重复采纳、回执与落盘动作不符、视角混入私密事件、预算或路由异常都会使测试停止。选错人或私愿落空照常记录。模型没有实际调用工具、未给出模型回执、Token 缺失或 Credit 无法确认时会标出复核项。

### 小满的四场对照

[查阅本轮四场实测、证物与费用核对](docs/ai-trial-2026-12-19.md)。

`--study xiaoman` 仅用于《最后一票》。小满固定用同一个 xLLM，其他三席固定用 AICC。每轮最多查证一次，只能读本席已见的证物。按需模式仍提供相同工具，由模型自己决定是否使用。调查顺序只交换小满与老魏，顾团长第二，沈岚第四。游戏不代选调查、出示或投票。

| 场次 | 小满查证 | 调查先手 | 新决策 | 复用开场 | 请求上限 |
| --- | --- | --- | ---: | ---: | ---: |
| `mixed` | 每轮要求查一次 | 老魏 | 17 | 0 | 21 |
| `on-demand` | 自行选择 | 老魏 | 14 | 3 | 18 |
| `first` | 每轮要求查一次 | 小满 | 13 | 4 | 16 |
| `on-demand-first` | 自行选择 | 小满 | 13 | 4 | 16 |

先用 `node tools/ai-grant.mjs demo --study xiaoman` 离线验证。以下命令在本机终端登录一次，允许由另一终端的 `run` 触发一批，最多 71 次真实推理。也可用 `node tools/ai-grant.mjs auto --study xiaoman` 直接跑完。二选一，都会消耗额度。

```bash
node tools/ai-grant.mjs open --study xiaoman --minutes 30 --batches 1
```

同批内，每名演员在相同策略下的开场只推理一次，之后把原回复按本场选项重新校验并落成新的事件。旧局内容不会进入下一批。四场共 68 个动作，其中 57 次新决策、11 次开场复用。核查时比对相同开场的基础输入、动作和受众，复用项不发请求、不进入账单和决策延迟。模型、路由和 SDK 在场次之间发生改变会中止测试。

打开本批 `index.html`，上表统一比较调查开始后的 13 次决策，点小满的行动跳到漫画。下方列本批实付出的请求和用量，含首次生成的开场。固定先手比较查证策略，固定策略比较先手。不同策略下小满可以说出不同的开场白。随后各人自由应答，不能把票数直接解释为某种策略的效果。已有的两场复盘工具会排除四场实验。

### 分批授权给本机助手

也可以只打开一个限时窗口，让后台按需要逐批触发。以下示例允许两批《最后一票》，总计最多 76 次推理。省略 `--batches` 只允许检查，无推理额度。授权终端保持开启。

```bash
node tools/ai-grant.mjs open --minutes 45 --batches 2
```

等终端输出 `ready` 后，在同一工作目录、同一 Linux 用户的另一个终端用实际的 16 位授权编号替换示例值。每次 `run` 只执行一批。

```bash
ID=0123456789abcdef
node tools/ai-grant.mjs status "$ID"
node tools/ai-grant.mjs check "$ID"
node tools/ai-grant.mjs run "$ID"
node tools/ai-grant.mjs stop "$ID"
node tools/ai-grant.mjs report "$ID"
```

`status` 不换会话，`check` 轮换并检查路由，`run` 先扣批次、轮换并检查，再开始测试。到期、批次耗尽、失败、主动停止或 Ctrl+C 会关闭入口。收到 `stopping` 后还要等待授权终端完成注销。用 `report` 可在开窗时通过只读状态查询显示 `active`、剩余批次和截止时间，关窗后离线读回结果，检查 `loggedOut`、预留与实际请求、Token 覆盖率、每场耗时和漫画路径。强制杀进程或断电可能没有结束回执，先核对存档和平台用量，避免重复消费。

[授权入口](tools/ai-grant.mjs)使用 Cookbook 的 `operate` 和 `control`。剧场尚未安装也能跑，调用固定的本机普通用户 Control Panel 会话，验证主体、清单、节点与 Zone，固定同一模型和清单修订。控制端只传命令和编号，不能提交自定义提示、代码、模型或路径。授权目录 `.local/test-grant/` 为 0700，控制套接字与回执为 0600。同一 Linux 用户的其他进程也能触发已授权命令。无需管理员权限，不改全局路由。该路径不验证安装后的应用身份。

每个授权编号的 `.json` 是 Cookbook 的结束回执，`-results.json` 记录[逐案校验](tools/ai-validation.mjs)。`reservedModelRequests` 是按整案上限预留的次数，`requests` 是发起的推理尝试数，实际计费以可匹配的 AICC 账单为准。工具从 SQLite 重读每次动作、核查四份密票和六种视角，用 Cookbook 重新分析各场的 `ai-usage/v1`，再与引擎计数比对。不会把登录、刷新、预检和读账单记成模型推理。

### 单独预检或排演

```bash
deno task compare --check lurenpluto
deno task compare --live lurenpluto
```

在本机交互终端输入 BuckyOS 账号密码，密码不回显。第一条只预检路由，第二条独立登录并按顺序开演《最后一票》的两场。使用普通用户的 Control Panel 会话，走本机 `127.0.0.1:3180` 网关，在退出流程中注销新建的会话。也可在命令末尾给出已获授权、仅本人可读的短期会话文件路径，例如 `.local/panel.session`，工具只读取会话，不注销已有登录。不要将密码或会话值直接写入命令、文档或聊天。会话应以当前用户为主体，目标为 `control-panel`，无需 sudo。

**费用与隐私**　`auto`、已授权窗口的 `run`、`compare --live` 以及已安装应用中的确认按钮都会启动真实推理。会把每个角色可见的案情、私愿、证物、发言提交给 Zone 当前配置的模型。按 `llm.chat` 匹配同时支持结构化输出和工具调用的精确模型，关闭联网搜索，不改全局路由。每次请求最多 512 个输出 Token，决策超时 90 秒，每案两场共限 20 分钟，不自动重试。模型可能消耗账户 Credit，调用次数上限不保证金额上限。

| 案件 | 每场决策 | 全席 AICC | 仅小满 xLLM | 整批上限 |
| --- | ---: | ---: | ---: | ---: |
| 《最后一票》 | 17 | 17 次 | 17～21 次 | 38 次 |
| 《空台报幕》 | 16 | 16 次 | 16～20 次 | 36 次 |

如需另开《空台报幕》的对照，在用户名后单独加 `--empty-stage`。首案的提名环节由顾团长的模型选择，次案允许每人直接指认或弃权。两场之间复核模型和清单版本，发生变化时停止。按 Ctrl+C 可取消，已经发出的请求仍可能产生费用。非法动作、无效回复和超时都会中止本批，保留已存动作。重新执行会新建批次，旧批次不会自动补发。可在本机排演室查看当前进度，或用 `deno task rehearse export <局号>` 导出已完成的部分。

### 读对照报告

[《最后一票》两批实测与 BuckyOS 待核对项](docs/ai-trial-2026-12-18.md)记录了普通用户会话的四场结果。可用一个或多个真实授权编号离线合并同案实测，示例中的两个变量分别填入 16 位授权编号。

```bash
node tools/ai-review.mjs last-vote "$AUTO_ID" "$OPEN_ID"
```

[复盘工具](tools/ai-review.mjs)只选校验通过的场次，核对版本、模型和路由，重新读取存档与回执，不登录、不推理。打开命令输出的 `.local/ai/review-*.html` 查看两组总量、逐幕对比和漫画。重复查证按同局已返回过的内容计数。旧记录用当时可见的证物重建，含工具摘要的记录还会核对摘要。授权进程在启动时载入代码，重新启动后新增的记录才有工具摘要和账单状态分布。合并页含小满的私密视角，保留在本机。

打开 `.local/ai/<批次>/index.html`。先看结局、密票合计、公开证据、私愿，再比较小满的四个动作、引用次数、模型调用量和耗时。表中的「同输入」只表示角色的基础提示相同。xLLM 另有工具说明和工具返回。分叉后看到的差异可能由剧情造成，单场无法证明哪种方式更善于推理。

- `trace.json` 逐次记录席位、动作类型、输入摘要、模型回执、请求耗时、工具、采纳事件与错误。任务号和服务提供者使用摘要。原始台词跟随有权限的对局记录，不写入统计文件。
- `summary.json` 分列整局和小满一席的数据。全部请求上报用量才合计 Token。供应商成本优先读完整账单金额，也可由齐全的单次报价合计。账户 Credit 来自本批请求号逐项匹配的完整账单，零扣费不能说明供应商成本为零。账单不可用或漏报时显示未知。
- 完成的场次另外生成 `aicc.json` 与 `mixed.json`。可在项目根目录运行 `node ../buckyos-app-cookbook/tools/ai-usage/cli.mjs .local/ai/<批次>/{aicc,mixed}.json` 复核计量，替换批次号后使用。
- 生产记录、报告、数据库及角色视角均含剧透或秘密。只对外分享选定场次的 `public.html`，并检查角色在公开场合主动说出的内容。

### 构建 BuckyOS 本地测试包

```bash
deno task package
PATH="/opt/buckyos/bin:$PATH" node ../buckyos-app-cookbook/tools/pikg-delivery/cli.mjs check dapp_dist/mist-theater-0.2.0.pikg
```

使用 Node.js 24 和系统随附的 Deno、CLI、SDK。按 [PIKG 清单](dapp_meta/pikg.json)只打包应用代码、美术和必要的 SDK 模块，生成未签名的测试包。应用身份为 `did:bns:mist-theater.lurenpluto`。构建不会安装、发布或发起模型请求。

宿主提供应用实例、网关、数据目录和应用令牌时，节目册出现 `/ai` 入口。安装者需持有目标为本实例的普通用户会话，通过 BuckyOS 会话 Cookie 或 Bearer 传入。演出使用单独的应用服务身份，模型路由与本机用户模式可能不同。点击确认才会启动首案，刷新场次可跟看、停止或重读，进度与统计保存在 `BUCKYOS_DATA_DIR/mist-theater`。此入口已做合成身份的离线测试，安装后的登录、计费与真实模型表现仍待 Zone 联调。

## 人物和案件手册

```bash
deno task preview
```

用浏览器直接打开下面的 HTML。图片和样式都在文件内。建议先试匿名台词，猜完再看人物。可在「人物册」切换四人、展开人物关系和演出提示，在「案件簿」切换两案。

| 本机生成文件 | 给谁看 |
| --- | --- |
| `.local/audition.html` | 同题试词。四人回答同一问题，读完再展开核对人物和说话习惯 |
| `.local/programme.html` | 玩家和观众。只有常驻人物、开场信息与公开证据 |
| `.local/mist-theater.html` | **含剧透**。制作人员可展开各席的身份、证物来源、时间线、真相和结局 |
| `.local/fogport.json` | **含剧透**。剧团与两案的完整数据快照，便于检查结构和做后续 AI 编剧实验 |

```bash
deno task check
deno task test
deno task test:ai
deno task test:grant
```

`check` 检查类型、代码规范和格式。`test` 离线验证信息分配、证据、投票、断点恢复、故障回滚、视角与网页边界。`test:ai` 和 `test:grant` 使用模拟传输，覆盖 SDK 交互与授权生命周期。

制作手册折叠的部分仍在 HTML 内。发给玩家时只选公开节目册。制作资料、源码和样片均保留在开发侧。

## 同一剧团，两个晚上

| 常驻角色 | 遇到质问时 |
| --- | --- |
| [顾团长](app/content/fogport/characters/gu.ts) | 整理袖口，先定程序，再请当事人逐条核对 |
| [沈岚](app/content/fogport/characters/shenlan.ts) | 摘出提问里站不住脚的一个词，停半拍再反问 |
| [小满](app/content/fogport/characters/xiaoman.ts) | 扶一下眼镜，追问某句话究竟是谁亲耳听到的 |
| [老魏](app/content/fogport/characters/wei.ts) | 按住钥匙串，只肯担保自己能在纸上签字的那一段 |

两件标准案共用[雾港剧团](app/content/fogport/troupe.ts)。每案四席各有一份身份、秘密、亲历信息、私愿、开场白与困境。每案全场可主动调查三次，至少三票一致才通过。案件源码含全部答案。

| 案件 | 公开问题 | 要检验的玩法 |
| --- | --- | --- |
| [《最后一票》](app/content/fogport/cases/last-vote.ts) | 暗场十秒，谁取走了匣中物？ | 证物能否私下交付、转述能否作为原话、四人是否同意搜查提名者的行李 |
| [《空台报幕》](app/content/fogport/cases/empty-stage.ts) | 空台响起了小满的声音，谁按了键？ | 对齐设备延时和独占值机时刻，分别指认一人，允许自投与弃权 |

## 继续开发

- [核心数据结构与设计约束](docs/model.md) 说明人物、案件、席位、证词、推理桌、结算与演出脚本如何关联。
- [人物设定与美术记录](docs/characters.md) 保留同题试词、造型说明、[四人原稿](art/cast-original.png)和[六格分镜](art/storyboard.png)。节目册复用合图。漫画另从六格原稿取用单格素材，尚未分绘全套透明底立绘和表情。
- [开发路线](docs/roadmap.md) 包含 0.1 的第一场排演和 BuckyOS 验证目标。早期[投票试演](docs/samples/last-vote.html)和[分镜样片](docs/samples/fogport-scenes.html)是预写演示，含剧透。
- [内容定义](app/domain/content.ts)、[对局与回放类型](app/domain/session.ts)、[离线校验与结算](app/domain/review.ts)和[测试](tests/)是实现入口。修改角色或案件只改 `app/content/fogport/` 对应文件，重新执行检查、测试与预览。生成文件不进 Git。
