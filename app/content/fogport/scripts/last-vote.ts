import type { Beat, Script } from "../../../engine/play.ts";

const table: Beat[] = [
  {
    seat: "gu",
    kind: "speak",
    target: "wei",
    text: "老魏，劳驾。底联有你的名字，铃响的时候，你在哪一头？",
    cite: ["entry"],
  },
  {
    seat: "shenlan",
    kind: "speak",
    target: "gu",
    text: "两个人进过门。怎么，只请一个人答话？",
    cite: ["entry"],
    performance: { expression: "浅笑" },
  },
];

const photo: Beat[] = [
  {
    seat: "wei",
    kind: "speak",
    target: "gu",
    whisper: true,
    text: "团长，借一步。是闺女从医院打来的电话。我只离了岗一小会儿。",
  },
  { seat: "wei", kind: "give", to: "gu", evidenceId: "foyer-print" },
  {
    seat: "wei",
    kind: "speak",
    target: "gu",
    whisper: true,
    text: "相纸归您。背面那行电话号码，您可千万别念出来。",
    cite: ["foyer-print"],
  },
  {
    seat: "gu",
    kind: "speak",
    target: "wei",
    whisper: true,
    text: "我把号码折到背面。其余的，容我想一想。",
    quote: "wei",
  },
  { seat: "gu", kind: "speak", target: "xiaoman", text: "我能担保，铃响时老魏在前厅。" },
  {
    seat: "xiaoman",
    kind: "speak",
    target: "gu",
    text: "您能担保。可我听到的只有您的话。我要签字，得让我看原件。",
    quote: "gu",
    performance: { expression: "追问" },
  },
];

const refusal: Beat[] = [
  { seat: "wei", kind: "speak", target: "gu", text: "铃响的事，我能担保。旁的，您别问了。" },
  {
    seat: "xiaoman",
    kind: "speak",
    target: "wei",
    text: "门联背面有一个存片号。我去前厅对一下。",
    cite: ["entry"],
  },
  { seat: "xiaoman", kind: "investigate", evidenceId: "foyer-negative" },
];

function scene(path: "print" | "sealed" | "negative"): Script {
  const sealed = path === "sealed", negative = path === "negative";
  const proof = negative ? "foyer-negative" : "foyer-print";
  const turning: Beat[] = sealed
    ? [
      {
        seat: "gu",
        kind: "speak",
        target: "xiaoman",
        text: "我答应过别人，今晚有一件事得留在这间屋子里。原件，恕我不能给你。",
      },
      {
        seat: "xiaoman",
        kind: "speak",
        target: "gu",
        text: "那我只能记下您这句话。至于给谁开箱，我还不能签字。",
        quote: "gu",
      },
    ]
    : [
      { seat: negative ? "xiaoman" : "gu", kind: "publish", evidenceId: proof },
      {
        seat: "xiaoman",
        kind: "speak",
        target: "shenlan",
        text: "二十一点。铃和快门是一起响的。师父，这两个名字里只剩一个人了。",
        cite: ["entry", proof],
        performance: { expression: "追问" },
      },
    ];
  return {
    id: "last-vote-" + path,
    version: 1,
    name: negative ? "拒交相纸" : sealed ? "保守秘密" : "出示相纸",
    investigation: [...table, ...(negative ? refusal : photo)],
    confrontation: [
      ...turning,
      {
        seat: "gu",
        kind: "speak",
        target: "shenlan",
        text: "沈岚，那颗红宝石，你卖了多少钱？",
        performance: { expression: "审视", gesture: "他慢慢抚平左边的袖口。" },
      },
      ...(negative ? [{ seat: "shenlan", kind: "pass" } satisfies Beat] : [
        {
          seat: "shenlan",
          kind: "speak",
          target: "gu",
          text: "卖？就凭那两颗……",
          quote: "gu",
          performance: { expression: "一怔" },
        } satisfies Beat,
        {
          seat: "xiaoman",
          kind: "speak",
          target: "shenlan",
          text: "等一下。师父，团长说的是一颗。您刚刚为什么说「两颗」？",
          quote: "shenlan",
          performance: { expression: "追问" },
        } satisfies Beat,
        {
          seat: "shenlan",
          kind: "speak",
          target: "xiaoman",
          text: "小满，把我刚才的话一字一句记好。也把他说的「红宝石」三个字记好。",
          quote: "xiaoman",
          performance: { expression: "压帽" },
        } satisfies Beat,
      ]),
      { seat: "wei", kind: "speak", target: "gu", text: "码头响头一遍汽笛了。团长，您得拿个主意。" },
      { seat: "gu", kind: "nominate" },
    ],
    votes: { gu: "deduce", shenlan: "abstain", xiaoman: "deduce", wei: "deduce" },
  };
}
export const showPrint = scene("print");
export const keepPrint = scene("sealed");
export const findNegative = scene("negative");
