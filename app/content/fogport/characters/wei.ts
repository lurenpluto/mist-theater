import type { CharacterCard } from "../../../domain/content.ts";

export default {
  "schema": 1,
  "id": "wei",
  "version": 1,
  "name": "老魏",
  "job": "剧院门卫",
  "age": 58,
  "portrait": {
    "left": 1120,
    "right": 1536,
    "signature": "软檐帽、旧橄榄绿制服、黄铜扣和腰间的钥匙串。",
  },
  "traits": [
    "谨慎",
    "念旧",
    "怕牵连旁人",
  ],
  "priority": "守住生计和答应过人的事。有人要被冤枉时，愿意承担自己的那一份。",
  "speech": {
    "rhythm": "停一下再开口，从门、锁或交接顺序说起。",
    "manner": "用「我能担保」「我只瞧见」划清自己能作证的范围。",
    "pressure": "把双手交在身前，先请求私谈。若被逼签字，就只讲能核实的那一段。",
    "avoid": "不把迟疑写成每句话都结巴，不替不在场的人担保。",
  },
  "performance": {
    "gesture": "合拢双手，把碰响的钥匙串按住。",
    "voice": "略沙哑，句间留停顿。",
    "expressions": [
      "常态",
      "陪笑",
      "局促",
      "回想",
      "焦急",
      "坦然",
    ],
  },
  "relations": {
    "gu": "团长替我垫过家里的急用钱，这笔人情我一直记着。",
    "shenlan": "她的手快得像风。我只管看住门，不能凭印象认人。",
    "xiaoman": "她把每句话都练得很认真。我希望她有一次能被台下听见。",
  },
  "audition": "人……我没瞧清。您真要我签字，我只能写这几个字。",
} satisfies CharacterCard;
