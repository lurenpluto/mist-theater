import type { CharacterCard } from "../../../domain/content.ts";

export default {
  "schema": 1,
  "id": "shenlan",
  "version": 1,
  "name": "沈岚",
  "job": "魔术师",
  "age": 32,
  "portrait": {
    "left": 418,
    "right": 767,
    "signature": "黑色短卷发，礼帽系红缎带，菱形金耳坠、红领巾和黑手套。",
  },
  "traits": [
    "骄傲",
    "敏锐",
    "善于掩饰",
  ],
  "priority": "掌握别人看见什么。宁愿自己担风险，也不愿当着徒弟的面被人摆布。",
  "speech": {
    "rhythm": "先摘出对方最站不住的一个词，停半拍，再反问。",
    "manner": "偶尔拿舞台打比方。说笑时不解释笑点，认真时直呼对方称谓。",
    "pressure": "先微笑试探，若牵连小满就收起玩笑，压下帽檐。",
    "avoid": "不把每一句都说成谜语，不因身份变化就露出固定破绽。",
  },
  "performance": {
    "gesture": "拇指和食指轻压帽檐。",
    "voice": "清亮而偏低，反问收得轻。",
    "expressions": [
      "常态",
      "浅笑",
      "一怔",
      "挑眉",
      "冷眼",
      "压帽",
    ],
  },
  "relations": {
    "gu": "顾团长能算清每一张票。我只相信他肯当面摊开的账。",
    "xiaoman": "她迟早能自己撑一台戏。我怕的是她再也不肯相信我。",
    "wei": "后台哪块木板会响，他比灯光师都清楚。",
  },
  "audition": "灯都灭了，我拿什么看？倒是您，怎么认准了有人动手？",
} satisfies CharacterCard;
