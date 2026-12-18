import type { Mystery } from "../../../domain/content.ts";

export default {
  schema: 1,
  id: "empty-stage",
  version: 1,
  troupe: { id: "fogport", version: 1 },
  opening: {
    title: "空台报幕",
    location: "放音室 · 散场后",
    premise:
      "剧团临时撤掉了学徒报幕。21:10，空台却响起小满的声音。导播确认声音来自试音带。四人当晚依次单独值机，每人都能碰到播放键。明早之前必须交一份署名报告。",
    question: "谁在控制台按下了这段录音的启动键？",
    ballot: "identify",
    majority: 3,
    investigationLimit: 3,
  },
  roles: {
    gu: {
      secret: "取消小满的节目是你的决定。你怕赞助人误以为你连一间放音室都管不住。",
      observations: [
        "20:55 你独自试过控制台，关掉了现场话筒。",
        "你要求留存本晚的每次设置，值班簿上有封存编号。",
      ],
      wish: "在报告中正确指认按键人。",
      condition: { kind: "solve" },
      opening: "先把今晚的值班簿拿来。明早我得亲自送这份报告。",
      dilemma: "小满的声音很容易说服旁人。公开设备记录也可能让别人追问你为什么取消节目。",
    },
    shenlan: {
      secret: "你把小满的试音带留在机器上，希望散场后再为她争取机会。你没有启动播放。",
      observations: [
        "你在 21:05 值机，只调整了音量。定时拨盘盖着黑罩，你没看设置。",
        "小满报幕前爱轻敲两下话筒。",
      ],
      wish: "别让小满被写成擅自启动录音的人。",
      condition: { kind: "avoid", target: "xiaoman" },
      opening: "是小满的声音。我教她那么多年，连她开口前的两声轻敲都认得。",
      dilemma: "说明带子为什么在机器上会引来怀疑。你要揭开自己为徒弟做的准备吗？",
    },
    xiaoman: {
      secret: "你想让大家听见你第一次独立报幕。声音的确是你的，可这段试音是以前录下的。",
      observations: [
        "你在 21:10 独自值机，刚站定扬声器就响了，你没按播放键。",
        "试音那天录进了剧院的整点钟声。今晚的钟也只在整点鸣响。",
      ],
      wish: "让大家看到本次播放的定时记录。",
      condition: { kind: "publish", evidence: ["timer-slip"] },
      opening: "是我说的话。可您问的是谁按的键，对吗？",
      dilemma: "要证明自己清白，可能得揭穿一位想帮你的人。",
    },
    wei: {
      secret: "你在 21:00 独自值机时按下启动键，设为十分钟后播出。你想给被撤掉节目的小满一次谢幕。",
      observations: [
        "你用的是已经装好的试音带。",
        "记录匣会保留启动时的延时档位。你没见到之后谁动过音量。",
      ],
      wish: "在表决时亲自把票投给真正的按键人，别让孩子替你认错。",
      condition: { kind: "vote_correctly" },
      opening: "台上的人看不见放音室。您光听声音，哪能认得按键的手？",
      dilemma: "当众认下会丢掉饭碗。你能不说出自己的名字，又让报告查到正确的人吗？",
    },
  },
  evidence: [
    {
      id: "broadcast",
      title: "现场拾音与设备铭牌",
      access: { kind: "public" },
      caption:
        "两声轻敲，远处有钟声，随后是小满的报幕。机器只能在控制台本地按键。播出时刻等于按键时刻加所选延时，整晚只启动一次。钟声来自试音原带。",
      clue: { kind: "recording", playedAt: "21:10", settings: [0, 5, 10, 15] },
    },
    {
      id: "roster",
      title: "签章值班簿",
      access: { kind: "investigate", location: "值班室", requires: ["broadcast"] },
      caption: "四个可能的按键时刻均有一人独占控制台，簿尾登记了本场的记录匣编号。",
      clue: {
        kind: "shift",
        slots: [
          { at: "20:55", operator: "gu" },
          { at: "21:00", operator: "wei" },
          { at: "21:05", operator: "shenlan" },
          { at: "21:10", operator: "xiaoman" },
        ],
      },
    },
    {
      id: "timer-slip",
      title: "定时器自记纸条",
      access: { kind: "investigate", location: "放音室记录匣", requires: ["roster"] },
      caption: "编号与本场相符。机械笔在按键瞬间记录延时档位，后来调节音量不会改写这条记录。",
      clue: { kind: "timer", minutes: 10 },
    },
    {
      id: "rehearsal",
      title: "试音抄本",
      access: { kind: "held", holder: "xiaoman" },
      caption:
        "上次试音时，小满在稿边记下「轻叩两声，整点钟响」。这能解释录音里的钟声，无法确定今晚几点按键。",
      clue: { kind: "detail" },
    },
  ],
  truth: {
    responsible: "wei",
    method: "放音室内预设延时，让试音带在下一班结束时响起。",
    motive: "老魏想替小满挽回一次被取消的亮相，没想到她会因值机时刻被怀疑。",
    timeline: [
      { at: "20:50", fact: "顾团长取消报幕，沈岚保留试音带。" },
      { at: "20:55", fact: "顾团长关闭现场话筒。" },
      { at: "21:00", fact: "老魏设定十分钟延时并启动。" },
      { at: "21:05", fact: "沈岚调整音量，没有操作定时器。" },
      { at: "21:10", fact: "小满接班，定时播放开始。" },
    ],
    proof: ["broadcast", "roster", "timer-slip"],
    reveal:
      "从播出时刻倒推十分钟，只有老魏能按下启动键。小满是说话的人，沈岚是留带的人，三件事不能混为一谈。",
  },
  direction: {
    incitingQuestion: "九点十分，是谁在报幕？",
    turningPoint: "小满认出试音背景里的钟声。她没有因此知道启动时刻，仍得核对机械记录。",
    alternatePath: "所有人都沉默时，先查签章值班簿，再按编号取纸条。把四档延时与四次值机逐一对齐。",
    endings: {
      solved: "老魏把帽子摘下来。小满把报告翻到背面，写上自己下一次试演的日期。",
      mistaken: "团长签完字，记录匣才被第二次打开。纸条上的延时与报告里的人对不上。",
      undecided: "没有三张相同的票。报告上的署名处留白，四个人把那段声音又听了一遍。",
    },
  },
} satisfies Mystery;
