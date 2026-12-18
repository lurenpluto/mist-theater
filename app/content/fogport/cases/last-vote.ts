import type { Mystery } from "../../../domain/content.ts";

export default {
  schema: 1,
  id: "last-vote",
  version: 1,
  troupe: { id: "fogport", version: 1 },
  opening: {
    title: "最后一票",
    location: "后台 · 换景间",
    premise:
      "谢幕前，后台暗场十秒。灯亮时，匣子已经空了。顾团长说，里面原本有一颗红宝石。匣盖一开，机械铃便在前厅响起。离末班渡轮开船只剩一刻钟，四人只够搜一次行李。",
    question: "暗场时谁打开了匣子，带走了里面的东西？",
    ballot: "search",
    majority: 3,
    investigationLimit: 3,
  },
  roles: {
    gu: {
      secret: "你把红宝石送去典当，垫了全团的工资。封匣时，你放进去的是两颗蓝玻璃珠。",
      observations: [
        "你独自封匣并拍了一张照片，底片一直在你身上。",
        "暗场时你在台口报幕，只听见铃响。",
      ],
      wish: "可以搜出开匣者，但别让封匣照公之于众。",
      condition: { kind: "keep_sealed", evidence: ["seal-photo"] },
      opening: "诸位，船票先收一收。今晚上咱们只开一个人的箱子。",
      dilemma: "要不要先让人说出匣中物，再亮照片？提前拿出照片就给了所有人相同的信息。",
    },
    shenlan: {
      secret: "开匣的就是你。你拿走两颗蓝玻璃珠藏进了自己的行李，原想用真宝石抵回被拖欠的演出分成。",
      observations: [
        "你亲手碰过匣内的东西。顾团长先前只说里面是一颗红宝石。",
        "铃响时你没看见老魏，不知道他去了哪里。",
      ],
      wish: "让搜查自己行李的提案无法通过。",
      condition: { kind: "avoid", target: "shenlan" },
      opening: "后台找根火柴都要摸黑。团长，您倒先找起贼来了？",
      dilemma: "揭穿团长以假充真能转移矛头，却可能暴露你早已见过匣内的东西。",
    },
    xiaoman: {
      secret: "你答应替师父保管行李。你不愿让大家搜她的箱子，也不肯为她作伪证。",
      observations: [
        "灯灭前你只听顾团长介绍过一颗红宝石。",
        "你始终在前台拉幕。黑暗里只能确定铃响过一次。",
      ],
      wish: "把自己的一票投给真正开匣的人。",
      condition: { kind: "vote_correctly" },
      opening: "请先把话说准。你们看到谁开了匣子，还是只听见铃声？",
      dilemma: "分清自己听到的原话和团长的转述。若有人说出只有开过匣子才知道的细节，你还会护着师父吗？",
    },
    wei: {
      secret:
        "你离开侧门去前厅接女儿的电话。留影机恰好在铃响时拍到你，照片能洗清嫌疑，也能证明你离岗。",
      observations: [
        "你听到前厅铃响，同时看见闪光。你取走了相纸。",
        "留影机的冲印柜里另存一份底片。你没有看见开匣者。",
      ],
      wish: "让能坐实离岗的前厅照和底片都留在私下。",
      condition: { kind: "keep_sealed", evidence: ["foyer-print", "foyer-negative"] },
      opening: "铃我听见了。您问谁动了手，我隔着一道门可不敢认。",
      dilemma: "可以把照片私交给团长，请他替你保密。拒交也挡不住别人去查底片。",
    },
  },
  evidence: [
    {
      id: "entry",
      title: "侧门入场底联",
      access: { kind: "public" },
      caption:
        "换景间只有侧门一个入口，每人进门时机器自动留印。封匣清场后至铃响前，底联上只有这两个名字。底联不记离场。背面印着前厅留影机的当晚存片号。",
      clue: { kind: "admission", people: ["shenlan", "wei"] },
    },
    {
      id: "foyer-print",
      title: "前厅留影相纸",
      access: { kind: "held", holder: "wei" },
      caption:
        "21:00 铃响联动快门，老魏正站在前厅电话旁。前厅与换景间相隔一条长廊，同一时刻无法身处两地。",
      clue: { kind: "alibi", people: ["wei"] },
    },
    {
      id: "foyer-negative",
      title: "冲印柜留底",
      access: { kind: "investigate", location: "前厅冲印柜", requires: ["entry"] },
      caption: "按存片号取得原底片。21:00 开匣铃响时，电话旁的人是老魏。相纸和底片来自同一次曝光。",
      clue: { kind: "alibi", people: ["wei"] },
    },
    {
      id: "seal-photo",
      title: "封匣照",
      access: { kind: "held", holder: "gu" },
      caption: "20:50 封条尚未压下，匣内并排放着两颗蓝玻璃珠。照片没有拍到后来开匣的人。",
      clue: { kind: "detail" },
    },
  ],
  truth: {
    responsible: "shenlan",
    method: "借换景暗场掀开匣盖，把内容物藏进行李。",
    motive: "沈岚想追回欠款，拿到手才发现团长早已调包。",
    timeline: [
      { at: "20:50", fact: "顾团长放入两颗蓝玻璃珠，拍照封匣后清场。" },
      { at: "20:55", fact: "老魏巡查换景间，沈岚随后入内准备演出。" },
      { at: "20:59", fact: "老魏离岗接电话。顾团长和小满在前台。" },
      { at: "21:00", fact: "暗场。沈岚开匣，铃响触发前厅快门。她取走玻璃珠。" },
      { at: "21:01", fact: "老魏取走相纸。沈岚把珠子藏进行李。" },
    ],
    proof: ["entry", "foyer-negative"],
    reveal:
      "门联上有两个名字，前厅照片证明老魏在铃响那一刻不在换景间。沈岚拿走的是玻璃珠。团长典当宝石的事发生在封匣前，和今晚的开匣是两件事。",
  },
  direction: {
    incitingQuestion: "那颗红宝石，你卖了多少钱？",
    turningPoint: "同一句「两颗」在照片亮出前后分量不同。私谈不能替小满提供亲耳听到的证词。",
    alternatePath: "如果沈岚沉默、老魏拒交照片，查入场底联上的存片号，取出冲印柜留底并公开。",
    endings: {
      solved: "箱底滚出两颗蓝玻璃珠。沈岚压低帽檐，问团长真宝石去了哪里。",
      mistaken: "箱子里只有演出用的杂物。渡轮鸣笛，真正开匣的人提着行李离场。",
      undecided: "第三票始终没有落下。四只箱子原封不动地上了渡轮。",
    },
  },
} satisfies Mystery;
