# 迷雾剧场 · 雾港剧院

雾里的旧码头有一座剧院。谢幕以后，四个人要决定今晚相信谁。每次开演都可以换一个案子，将来还可以让真人和 AI 轮流扮演同一人物，散场后留下这局独有的漫画。

**0.0 定角与定案** 已有四张常驻角色卡、两件标准案件、八份本案身份和离线校验。现在可以翻阅节目册、查看导演底稿、跑证据推导和结算样例。完整对局、SQLite 恢复、按事件生成漫画从 0.1 开始。当前没有调用模型、安装应用或申请 BuckyOS 权限。

## 先看节目册

在仓库根目录运行，使用 Deno 2.9.2 验证过，无需安装第三方包。若本机没有独立的 Deno，可以使用 BuckyOS 随附的版本。

```bash
export PATH="${BUCKYOS_ROOT:-/opt/buckyos}/libexec/buckyos-tool/runtime:$PATH"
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
deno task dev
```

`check` 检查类型、代码规范和格式。`test` 离线验证信息分配、取证、时间推导、投票和公开页面。`dev` 在本机 [127.0.0.1:18787](http://127.0.0.1:18787/) 提供公开节目册，按 Ctrl+C 退出。该命令适用于没有设置 `BUCKYOS_SERVICE_PORT` 的本地终端。脚本宿主入口预留在 [app/main.ts](app/main.ts) 和 [app/buckyos_script.json](app/buckyos_script.json)，尚未联调安装。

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
- [人物设定与美术记录](docs/characters.md) 保留同题试词、造型说明、[四人原稿](art/cast-original.png)和[六格分镜](art/storyboard.png)。节目册复用一张合图，尚未分绘透明底立绘与表情。
- [开发路线](docs/roadmap.md) 包含 0.1 的第一场排演和 BuckyOS 验证目标。早期[投票试演](docs/samples/last-vote.html)和[分镜样片](docs/samples/fogport-scenes.html)是预写演示，含剧透。
- [内容定义](app/domain/content.ts)、[对局与回放类型](app/domain/session.ts)、[离线校验与结算](app/domain/review.ts)和[测试](tests/)是实现入口。修改角色或案件只改 `app/content/fogport/` 对应文件，重新执行检查、测试与预览。生成文件不进 Git。
