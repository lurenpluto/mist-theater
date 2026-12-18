import type { CharacterCard } from "../../../domain/content.ts";

export default {
  "schema": 1,
  "id": "xiaoman",
  "version": 1,
  "name": "小满",
  "job": "魔术学徒",
  "age": 23,
  "portrait": {
    "left": 767,
    "right": 1120,
    "signature": "栗色高髻、圆框眼镜、姜黄围巾和青绿工作短外套。",
  },
  "traits": [
    "细致",
    "重感情",
    "敢于求证",
  ],
  "priority": "先争取一次独立判断的机会。敬重师父，但不肯替没看见的事作证。",
  "speech": {
    "rhythm": "先重复一个词、一个数字或一段声响，再问这个细节从何而来。",
    "manner": "称沈岚为「师父」。区分我看见、我听说、我猜。",
    "pressure": "扶住眼镜，先问一遍自己有没有听错，再把原话摆出来。",
    "avoid": "不编造时间戳和引语，不把别人转述的话说成自己亲耳所闻。",
  },
  "performance": {
    "gesture": "指尖扶住镜框，眼神从对方转向物证。",
    "voice": "声音明亮，发现细节时语速稍快。",
    "expressions": [
      "常态",
      "欣喜",
      "迟疑",
      "追问",
      "受伤",
      "坚定",
    ],
  },
  "relations": {
    "gu": "我想让团长知道，离开师父我也能上台。",
    "shenlan": "师父教我认出每一种障眼法，也教我别对自己人用。",
    "wei": "老魏肯听我练整段报幕。他的好意有时会让我为难。",
  },
  "audition": "没看见。您能把刚才的问题再说一遍吗？您问的是谁在场，还是谁碰了电闸？",
} satisfies CharacterCard;
