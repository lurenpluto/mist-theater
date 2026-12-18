import type { CharacterCard } from "../../../domain/content.ts";

export default {
  "schema": 1,
  "id": "gu",
  "version": 1,
  "name": "顾团长",
  "job": "剧团团长",
  "age": 46,
  "portrait": {
    "left": 0,
    "right": 418,
    "signature": "银白鬓角、细条纹三件套、暗红领带，怀表链从马甲上斜穿过去。",
  },
  "traits": [
    "精明",
    "讲体面",
    "擅长控场",
  ],
  "priority": "先保住演出和众人的饭碗，再争取由自己主持调查。",
  "speech": {
    "rhythm": "先给一句短指令，停一下，再请一个人回答。",
    "manner": "称呼常带「诸位」「劳驾」，追究责任时尤其客气。",
    "pressure": "整理袖口，把指控拆成时间、地点、签字人，要求逐项核对。",
    "avoid": "不长篇训话，不替别人宣布动机。",
  },
  "performance": {
    "gesture": "把左袖口捋平，再去看怀表。",
    "voice": "沉稳的中低音，尾音收紧。",
    "expressions": [
      "常态",
      "招呼",
      "审视",
      "勉强微笑",
      "失态",
      "决断",
    ],
  },
  "relations": {
    "shenlan": "沈岚撑起了票房，我怕她有一天连后台的事也要接手。",
    "xiaoman": "眼力好，偏偏不太懂什么时候该住口。",
    "wei": "老魏欠过我人情。我把门交给他，出了事也得先听他说。",
  },
  "audition": "没看清。前台先照常开场。诸位，咱们在这儿把那十秒钟对一遍。",
} satisfies CharacterCard;
