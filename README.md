# 迷雾剧场 · 雾港剧院

雾里的旧码头有一座剧院。谢幕以后，四个人要决定今晚相信谁。每次开演都可以换一个案子，将来还可以让真人和 AI 轮流扮演同一人物，散场后留下这局独有的漫画。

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

排演室是本机制作工具，有权查看全部身份和密票。请在未设置 `BUCKYOS_SERVICE_PORT` 的终端使用。若由脚本宿主设置了服务端口，[应用入口](app/main.ts)只开放公开节目册。0.1 尚未联调安装、接入真人身份或调用模型。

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
```

`check` 检查类型、代码规范和格式。`test` 离线验证信息分配、证据、投票、断点恢复、故障回滚、视角与网页边界。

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
