import type { Troupe } from "../../domain/content.ts";
import gu from "./characters/gu.ts";
import shenlan from "./characters/shenlan.ts";
import xiaoman from "./characters/xiaoman.ts";
import wei from "./characters/wei.ts";

export const troupe: Troupe = {
  schema: 1,
  id: "fogport",
  version: 1,
  name: "雾港剧院",
  premise:
    "雾里的旧码头有一座剧院。前台卖的是奇迹，后台靠四个人互相托底。每晚开演前，谁都有一件不想让旁人知道的事。",
  auditionPrompt: "后台灯灭了十秒，四人都没看见谁碰了电闸。灯亮后有人问「灯灭的时候，你看见谁了？」",
  portraitSheet: { path: "art/cast.webp", width: 1536, height: 1024 },
  cast: [gu, shenlan, xiaoman, wei],
};
