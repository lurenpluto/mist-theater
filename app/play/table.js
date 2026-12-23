(() => {
  const el = (id) => document.getElementById(id);
  const init = JSON.parse(el("init").textContent),
    { root, cases: caseList, cast, width, history, mode, ticket } = init;
  const live = mode === "model";
  const who = (id) => cast.find((c) => c.id === id);
  const name = (id) => who(id)?.name || "观众";
  const phase = {
    opening: "开场",
    investigation: "调查",
    confrontation: "对质",
    ballot: "密投",
    closed: "散场",
  };
  const esc = (v) =>
    String(v ?? "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll(
      '"',
      "&quot;",
    );
  const pad = (n) => String(n).padStart(2, "0");
  const sheet = (id) => {
    const { left, right } = who(id).portrait;
    return `background-image:var(--cast);background-size:${
      width / (right - left) * 100
    }% auto;background-position:${left / (width - right + left) * 100}% 0%`;
  };
  const scene = (id) => id === "last-vote" ? "question" : "recorder";
  const mark = (v) => `<small class="mt-mark">${v}</small>`;
  const select = (id, label, options, selected) =>
    `<select id="${id}" aria-label="${label}">${
      options.map(([value, text]) =>
        `<option value="${esc(value)}" ${value === selected ? "selected" : ""}>${esc(text)}</option>`
      ).join("")
    }</select>`;
  const stage = el("stage");
  let state = init.state,
    story = caseList[0],
    seat = "xiaoman",
    busy = false,
    running = false,
    timer,
    tab = state?.brief ? "身份" : "证词",
    position = -1;
  const url = state ? root + "?id=" + state.id : root;
  const notice = (msg) => el("error").textContent = msg;
  async function post(data) {
    const res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json", "x-mist-ticket": ticket },
      body: JSON.stringify(data),
    });
    if (!res.headers.get("content-type")?.includes("application/json")) {
      throw Error("本场连接已失效，请刷新页面后继续。");
    }
    const result = await res.json();
    if (!res.ok) throw Error(result.error);
    return result;
  }
  const grades = [["low", "低"], ["medium", "中"], ["high", "高"]];
  const rating = (level) => grades.find(([id]) => id === level)?.[1];
  const actors = { level: "medium", overrides: {}, dynamic: false, budget: 36 };
  let expanded = false, first;
  function settings() {
    const castOptions = cast.filter((c) => c.id !== seat).map((c) =>
      `<label>${c.name}${
        select(
          "level-" + c.id,
          c.name + "的档位",
          [["", "跟随全局"], ...grades],
          actors.overrides[c.id] ?? "",
        )
      }</label>`
    ).join("");
    return `<section class="mt-actors" aria-label="AI 演员设置">
      <div class="mt-level"><strong>演员智能</strong>
      <div class="mt-grades" role="group" aria-label="全局档位">${
      grades.map(([level, title]) =>
        `<button data-level="${level}" aria-pressed="${actors.level === level}">${title}</button>`
      ).join("")
    }</div>
      <span id="level-msg"></span>
      <button class="mt-link" id="adjust" aria-expanded="${expanded}" aria-controls="personal">${
      expanded ? "收起设置 ↑" : "分席与预算 ↓"
    }</button></div>
      <div id="personal" ${expanded ? "" : "hidden"}>
      <div class="mt-roles">${castOptions}
      <label>请求上限${
      select("budget", "本局模型请求上限", [24, 36, 48, 64].map((n) => [n, n + " 次"]), actors.budget)
    }</label></div>
      <div class="mt-switch"><label><input type="checkbox" id="dynamic" ${
      actors.dynamic ? "checked" : ""
    }> 按阶段调度</label>
      <span>开场用低档，对质和密投用高档。设为低档的演员不升档。</span></div>
      <p>各档由 AI 中心选模，可能使用同一模型。查证续答和失败的请求计入上限，费用按实际用量结算。</p>
      <button class="mt-link" id="preview">仅检查系统路由</button> <span role="status" id="routes"></span></div>
      <div class="mt-limit" id="limit"></div></section>`;
  }
  function preferences() {
    return {
      ...actors,
      overrides: Object.fromEntries(Object.entries(actors.overrides).filter(([id]) => id !== seat)),
    };
  }
  function updateSettings() {
    for (const button of stage.querySelectorAll("[data-level]")) {
      button.setAttribute("aria-pressed", String(button.dataset.level === actors.level));
    }
    el("level-msg").textContent = ({
      low: "最近三条行动 · 不查证",
      medium: "跟随系统 · 按需查证",
      high: "完整可见历史 · 最多查证两次",
    })[actors.level];
    const summary = Object.entries(preferences().overrides).map(([id, value]) =>
      name(id) + " " + rating(value) + "档"
    );
    if (actors.dynamic) summary.push("按阶段调度");
    el("limit").textContent = [...summary, "本局最多 " + actors.budget + " 次请求"].join("　·　");
  }
  function bindSettings() {
    updateSettings();
    for (const button of stage.querySelectorAll("[data-level]")) {
      button.onclick = () => {
        actors.level = button.dataset.level;
        updateSettings();
      };
    }
    el("adjust").onclick = () => {
      expanded = !expanded;
      el("personal").hidden = !expanded;
      el("adjust").textContent = expanded ? "收起设置 ↑" : "分席与预算 ↓";
      el("adjust").setAttribute("aria-expanded", String(expanded));
    };
    for (const { id } of cast) {
      if (id === seat) continue;
      const sel = el("level-" + id);
      sel.onchange = () => {
        if (sel.value) actors.overrides[id] = sel.value;
        else delete actors.overrides[id];
        updateSettings();
      };
    }
    el("budget").onchange = () => {
      actors.budget = Number(el("budget").value);
      updateSettings();
    };
    el("dynamic").onchange = () => {
      actors.dynamic = el("dynamic").checked;
      updateSettings();
    };
    el("preview").onclick = async () => {
      if (busy) return;
      busy = true;
      const button = el("preview"), status = el("routes");
      button.disabled = true;
      el("enter").disabled = true;
      status.textContent = "正在检查…";
      try {
        const data = await post({ action: "preview" });
        status.textContent = data.ready === 5
          ? "三档与查证均可用 · " + data.distinct + " 条模型路由，未发起推理"
          : "可用 " + data.ready + " / 5 · " + data.unavailable.join("、") + " 未确认";
      } catch (e) {
        status.textContent = e.message;
      } finally {
        busy = false;
        button.disabled = false;
        el("enter").disabled = false;
      }
    };
  }
  function lobby() {
    stage.innerHTML = `<section class="mt-head"><div class="mt-inline">${
      caseList.map((c, i) =>
        `<button data-case="${c.id}" aria-pressed="${story === c}"><i>0${
          i + 1
        }</i>　${c.title}</button>`
      ).join("")
    }</div>${mark(live ? "AICC × xLLM　·　真实推理" : "离线试玩　·　规则搭档")}</section>
 <div class="mt-poster" style="--scene:var(--${scene(story.id)})">
 <div>${
      mark(story.location)
    }<h1>${story.title}</h1><p>${story.premise}</p><strong>${story.question}</strong></div></div>
 <section class="mt-head"><h2>选择你的角色</h2><button class="mt-ghost" data-seat="" aria-pressed="${!seat}">${
      seat ? "旁观整场　›" : "◆　已选观众席"
    }</button></section>
 <div class="mt-cast">${
      cast.map((c) =>
        `<button class="mt-person" data-seat="${c.id}" aria-pressed="${seat === c.id}" style="${
          sheet(c.id)
        }"><span>${seat === c.id ? "◆　我的席位" : c.job}</span><b>${c.name}</b><small>${
          c.traits.join("  /  ")
        }</small></button>`
      ).join("")
    }</div>
 ${live ? settings() : ""}
 <section class="mt-entry"><div><strong>${
      seat ? name(seat) + "　·　" + who(seat).job : "观众席　·　四人自动出演"
    }</strong><p>${seat ? "开场发言后，每人两轮调查。对质结束，四人密投。" : "仅可见公开行动和结局。"}${
      live ? " 继续演出将消耗 BuckyOS 模型额度。" : " 每步自动存档，可随时回来。"
    }</p></div>
 <label>先调查 ${
      select("first", "先调查", cast.map((c) => [c.id, c.name]), first ?? seat ?? "wei")
    }</label>
 <button class="mt-gold" id="enter">${seat ? "入座" : "观演"}　→</button></section>
 ${
      history.length
        ? `<h2 class="mt-history">我的场次</h2>${
          history.map((h) =>
            `<a class="mt-item" href="${root}?id=${esc(h.id)}"><b>${esc(h.title)}</b><span>${
              esc(h.script)
            } · ${phase[h.phase]} ${h.revision}</span><small>${
              new Date(h.startedAt).toLocaleString("zh-CN", {
                month: "numeric",
                day: "numeric",
                hour: "2-digit",
                minute: "2-digit",
              })
            }　${h.phase === "closed" ? "重读" : "续演"} →</small></a>`
          ).join("")
        }`
        : ""
    }`;
    if (live) bindSettings();
    el("first").onchange = () => first = el("first").value;
    el("enter").onclick = async () => {
      if (busy) return;
      busy = true;
      el("enter").disabled = true;
      try {
        const { id } = await post({
          action: "create",
          caseId: story.id,
          seat,
          first: el("first").value,
          ...(live ? { actors: preferences() } : {}),
          mode,
        });
        location.assign(root + "?id=" + id);
      } catch (e) {
        busy = false;
        notice(e.message);
        el("enter").disabled = false;
      }
    };
  }
  const key = state && "mist-desk/" + state.id + "/" + (state.seat ?? "public");
  let pins = [], links = [];
  if (key) {
    try {
      const memo = JSON.parse(localStorage.getItem(key));
      if (Array.isArray(memo?.pins) && Array.isArray(memo?.links)) {
        pins = memo.pins.slice(0, 2);
        links = memo.links.filter((v) => v?.length === 4 && Array.isArray(v));
      }
    } catch {
      notice("浏览器禁止读取笔记，推理桌标记仅在当前页面有效。");
    }
  }
  function save() {
    try {
      localStorage.setItem(key, JSON.stringify({ pins, links }));
    } catch {
      notice("笔记未能写入浏览器。");
    }
  }
  function picture(f) {
    const panels = f.panels.slice(0, 2);
    const art = state.caseId === "last-vote" ? "cast" : "recorder";
    return `<div class="mt-shot" style="--scene:var(--${art})">${
      panels.length && f.panels.length < 3
        ? panels.map((p) => {
          const asset = p.image?.id;
          const pose = asset && asset !== "cast" && stage.style.getPropertyValue("--" + asset)
            ? `background-image:var(--${asset})`
            : p.character
            ? sheet(p.character)
            : "";
          return `<div style="${pose}"></div>`;
        }).join("")
        : ""
    }</div>`;
  }
  function frame() {
    const f = state.frames[position];
    const scope = f.privateTo
      ? f.privateTo.length === 1 ? "仅你可见" : "私下 · " + f.privateTo.map(name).join(" / ")
      : "全场可见";
    const target = state.board.claims.find((c) => c.eventId === f.eventId)?.target;
    el("panel").innerHTML = `<div class="mt-print">${picture(f)}<div class="mt-words"><div>${
      mark(scope)
    }<h2>${esc(f.title)}${target ? " → " + target : ""}</h2></div>
 <div><strong>${esc(f.caption)}</strong>${f.detail ? `<p>${esc(f.detail)}</p>` : ""}</div>${
      f.sources.map((s) => jump(s.eventId, "↖ " + s.label)).join("")
    }</div></div>
 <div class="mt-flip"><button data-index="${position - 1}" aria-label="上一格" ${
      position ? "" : "disabled"
    }>‹</button>
 <small>${pad(position + 1)} / ${pad(state.frames.length)}</small>
 <input aria-label="浏览本场分镜" id="seek" type="range" min="0" max="${
      state.frames.length - 1
    }" value="${position}">
 <button data-index="${position + 1}" aria-label="下一格" ${
      position === state.frames.length - 1 ? "disabled" : ""
    }>›</button>
 <button data-index="${state.frames.length - 1}">最新</button></div>`;
    el("seek").onchange = (e) => flip(Number(e.target.value));
  }
  function flip(i) {
    if (!state.frames[i]) return;
    position = i;
    frame();
  }
  function jump(id, label) {
    return id ? `<button class="mt-link" data-jump="${esc(id)}">${esc(label)}</button>` : "";
  }
  const cards = () => [...state.board.documents, ...state.board.claims];
  function clip(c) {
    const title = c.title || c.speaker + (c.target ? " → " + c.target : "");
    return `<div class="mt-note"><div>${
      mark(c.key + " · " + (c.public ? "公开" : c.held ? "持有原件" : "私下"))
    } <b>${esc(title)}</b></div><p>${esc(c.text || c.record)}</p>
 ${c.history?.length ? `<small>${esc(c.history.join(" → "))}</small>` : ""}
 <div class="mt-inline">${jump(c.eventId, "回到现场")}<button class="mt-link" data-pin="${c.key}">${
      pins.includes(c.key) ? "◆ 移除" : "＋ 钉住"
    }</button>${
      state.citations.some((r) => r.key === c.key) && state.moves?.some((m) => m.kind === "speak")
        ? `<button class="mt-link" data-cite="${c.key}">引用 ↗</button>`
        : ""
    }</div></div>`;
  }
  function desk() {
    const { brief, board } = state;
    const tabs = [...brief ? ["身份"] : [], "证词", "物证", "时间线", ...brief ? ["约定"] : [], "对照"];
    const by = (k) => cards().find((c) => c.key === k);
    const rows = [];
    if (tab === "身份") {
      rows.push(
        `<div class="mt-note">${mark("私愿")}<h3>${esc(brief.wish)}</h3></div><div class="mt-note">${
          mark("你的秘密")
        }<p>${esc(brief.secret)}</p></div><div class="mt-note">${mark("亲历")}${
          brief.observations.map((t) => `<p>${esc(t)}</p>`).join("")
        }</div>`,
      );
    }
    if (tab === "证词") rows.push(...board.claims.toReversed().map(clip));
    if (tab === "物证") rows.push(...board.documents.toReversed().map(clip));
    if (tab === "时间线") {
      rows.push(
        ...board.timeline.map((r) =>
          `<div class="mt-note">${mark(r.at)} <b>${esc(r.label)}</b><p>${esc(r.text)}</p>${
            jump(r.eventId, "回到现场")
          }</div>`
        ),
      );
    }
    if (tab === "约定") {
      rows.push(
        ...board.deals.toReversed().map((d) =>
          `<div class="mt-note">${mark(d.trust || "保密约定")} <b>${d.from} → ${d.to}</b><p>${
            esc(d.title)
          } · ${d.status}</p>${jump(d.id, "查看提议")}</div>`
        ),
      );
    }
    if (tab === "对照") {
      rows.push(`<p class="mt-tip">从证词或物证里钉住两张卡，再记录关系。标记仅保存在此浏览器。</p>`);
      rows.push(...pins.map(by).filter(Boolean).map(clip));
      if (pins.length === 2) {
        rows.push(
          `<div class="mt-note">${
            select("relation", "两条记录的关系", ["矛盾", "印证", "存疑"].map((s) => [s, s]))
          }<input id="memo" aria-label="判断依据" placeholder="写下判断依据（可选）" maxlength="90"><button id="link">记下判断</button></div>`,
        );
      }
      links.forEach(([a, b, type, note], i) => {
        if (by(a) && by(b)) {
          rows.push(
            `<div class="mt-note">${jump(by(a).eventId, a)}　${esc(type)}　${
              jump(by(b).eventId, b)
            }<p>${esc(note)}</p><button class="mt-link" data-drop="${i}">删除</button></div>`,
          );
        }
      });
    }
    const scroll = el("mt-list")?.scrollTop;
    el("board").innerHTML = `<div class="mt-head"><h2>推理桌</h2>${
      mark((state.seat ? name(state.seat) : "观众") + "视角")
    }</div>
 <div class="mt-tabs">${
      tabs.map((t) =>
        `<button data-tab="${t}" aria-pressed="${t === tab}">${t}${
          t === "对照" && pins.length ? "·" + pins.length : ""
        }</button>`
      ).join("")
    }</div>
 <div id="mt-list">${
      rows.join("") ||
      `<p class="mt-tip">${
        ({
          证词: "还没有听到发言。",
          物证: "还没有见过物证。",
          时间线: "暂无线索提到具体时间。",
          约定: "调查时用原件换取保密承诺。对方接受后才会拿到原件，仍可违约公开。",
        })[tab]
      }</p>`
    }</div>`;
    el("mt-list").scrollTop = scroll || 0;
  }

  const group = (m) =>
    m.kind === "speak" ? m.private ? "私聊" : "发言" : ({
      pass: "沉默",
      offer: "提议",
      give: "私交",
      nominate: "提名",
      investigate: "调查",
      accept: "回应",
      decline: "回应",
      publish: "出示",
      vote: "密投",
    })[m.kind];
  function choices(initial) {
    const moves = state.moves;
    const options = moves.filter((m) => group(m) === el("group").value);
    el("choice").innerHTML = select("move", "具体行动", options.map((m) => [m.code, m.label]), initial);
    el("move").onchange = update;
    update();
  }
  function update() {
    const m = state.moves.find((m) => m.code === el("move").value);
    const say = m.kind === "speak";
    el("talk").hidden = !say;
    el("line").required = say;
    el("line").disabled = !say;
    const old = el("cite")?.value;
    el("ref").innerHTML = select("cite", "引用记录", [
      ["无", "不引用"],
      ...state.citations.filter((c) => !c.private || m.private && c.target === name(m.target)).map(
        (c) => [c.key, c.key + " · " + c.label],
      ),
    ], old);
    el("confirm").textContent = m.kind === "vote"
      ? "投出密票"
      : say
      ? m.private ? "发送私语" : "公开发言"
      : "确认" + group(m);
    el("impact").textContent = m.label.startsWith("违约") ? "对方会知道你违背了保密承诺。" : ({
      offer: "对方接受才会拿到原件。",
      give: "对方立即拿到原件。",
      accept: "仍能出示，违约将记为失信。",
      publish: "全场都能看到这份证物。",
      vote: "个人选票仅自己可见。",
      pass: "用掉这次行动机会。",
      investigate: "仅你能看到调查结果。",
      nominate: "全场将表决这个提名。",
    })[m.kind] || (m.private ? "只有对方听得到。" : "在场所有人都听得到。");
  }
  function cite(k) {
    const c = state.citations.find((c) => c.key === k);
    const m = state.moves.find((m) =>
      m.kind === "speak" && (!c.private || m.private && name(m.target) === c.target)
    );
    if (!m) return notice("这条私聊只能在与对方私谈时引用。");
    if (c.private || el("talk").hidden) {
      el("group").value = group(m);
      choices(m.code);
    }
    el("cite").value = k;
    el("line").focus();
  }
  function control() {
    const action = el("action");
    if (state.phase === "closed") {
      const ending = state.frames.filter((f) => f.phase === "reveal" || f.title === "开票结果");
      const summary = state.usage?.map((row) =>
        `<p>${name(row.seat)}　${row.calls} 次请求 · ${row.checks} 次查证 · ${
          row.tokens?.toLocaleString("zh-CN") ?? "未知"
        } Token</p>`
      ).join("");
      action.innerHTML = `<h2>本场落幕</h2>${
        ending.filter((f) => f.title !== "揭晓").map((f) =>
          `<p>${jump(f.eventId, f.title)}　${esc(f.caption)}</p>`
        ).join("")
      }<div class="mt-inline">${
        state.seat ? `<a class="mt-gold" href="${url}&read=${state.seat}">我的漫画 →</a>` : ""
      }<a href="${url}&read=public">观众漫画 →</a><a href="${root}">再演一场</a></div>${
        summary
          ? `<details class="mt-tip"><summary>已采纳行动的用量</summary>${summary}<small>未完成的请求仍可能计费。实际费用请查看 AI 中心。</small></details>`
          : ""
      }`;
      return;
    }
    if (!state.moves) {
      if (state.actors && state.actors.spent >= state.actors.budget) {
        running = false;
        action.innerHTML = "<h2>本场已达请求上限</h2><p>进度已保存，可以翻阅本场漫画。</p>";
        return;
      }
      const phrase = busy ? running ? "正在行动…" : "这一步结束后暂停" : running ? "演出中" : "已暂停";
      action.innerHTML = `<div class="mt-head"><h2>${name(state.actor)}${
        state.activeLevel ? " · " + rating(state.activeLevel) + "档" : ""
      } · ${phrase}</h2><button class="mt-gold" id="auto" ${busy && !running ? "disabled" : ""}>${
        running ? "暂停" : "继续演出　▶"
      }</button></div><p class="mt-tip">${
        live ? "每步可能消耗模型额度。暂停会等当前行动结束。" : "搭档按本席掌握的线索行动。"
      } ${state.seat ? "轮到你时会自动停下。" : "私下行动不展示内容。"}</p>`;
      el("auto").onclick = () => {
        if (running) {
          running = false;
          clearTimeout(timer);
          control();
        } else if (!busy) {
          running = true;
          step();
        }
      };
      return;
    }
    const groups = [...new Set(state.moves.map(group))];
    const chosen = groups.includes("回应") ? "回应" : groups[0];
    action.innerHTML = `<form id="turn"><div class="mt-head"><h2>轮到你了</h2>${
      mark(
        name(state.seat) + " · " + phase[state.phase] + (state.round ? " " + state.round + "/2" : ""),
      )
    }</div>
 <div class="mt-choice">${
      select("group", "行动类型", groups.map((g) => [g, g]), chosen)
    }<div id="choice"></div></div>
 <div id="talk"><input id="line" maxlength="80" autocomplete="off" aria-label="台词" placeholder="写一句你的台词，最多 80 字" pattern="[^<>]*"><div class="mt-choice">${
      select("face", "表情", state.expressions.map((e) => [e, e]))
    }<div id="ref"></div></div></div>
 <div class="mt-head"><small id="impact"></small><button class="mt-gold" id="confirm"></button></div></form>`;
    el("group").onchange = () => choices();
    choices();
    el("turn").onsubmit = (e) => {
      e.preventDefault();
      if (busy) return;
      const say = !el("talk").hidden;
      const answer = {
        move: el("move").value,
        line: say ? el("line").value : "",
        cite: say ? el("cite").value : "无",
        expression: el("face").value,
      };
      running = true;
      step(answer);
    };
  }
  async function step(answer) {
    if (busy || !running || state.phase === "closed") return;
    notice("");
    busy = true;
    if (answer) el("confirm").disabled = true;
    else control();
    try {
      const was = state.frames.length;
      state = await post({ revision: state.revision, action: answer ? "submit" : "next", answer });
      if (state.moves || state.phase === "closed") running = false;
      if (state.frames.length !== was) position = -1;
      busy = false;
      play();
      if (running) timer = setTimeout(() => step(), live ? 400 : 1000);
      else if (state.moves || state.phase === "closed") chime();
    } catch (e) {
      running = busy = false;
      if (answer && el("confirm")) el("confirm").disabled = false;
      else control();
      notice(e.message);
    }
  }
  let sound;
  function chime() {
    if (!sound || el("sound").getAttribute("aria-pressed") !== "true") return;
    const start = sound.currentTime;
    for (const [i, note] of (state.phase === "closed" ? [523, 659, 784] : [659, 880]).entries()) {
      const osc = sound.createOscillator(), gain = sound.createGain(), when = start + i * .12;
      osc.frequency.value = note;
      gain.gain.setValueAtTime(.0001, when);
      gain.gain.exponentialRampToValueAtTime(.045, when + .012);
      gain.gain.exponentialRampToValueAtTime(.0001, when + .64);
      osc.connect(gain).connect(sound.destination);
      osc.start(when);
      osc.stop(when + .65);
    }
  }
  function play() {
    for (const [id, data] of Object.entries(state.images)) {
      stage.style.setProperty("--" + id, "url(" + data + ")");
    }
    if (!el("board")) {
      stage.innerHTML =
        `<div class="mt-head mt-status"><a href="${root}">‹ 选角</a><h2>${state.opening.title}</h2><span id="progress"></span><button id="sound" class="mt-link" aria-label="回合提示音" aria-pressed="false">♪ 关</button><a href="${url}&read=${
          state.seat ?? "public"
        }#latest">漫画 ↗</a></div>
 <div id="actor-status" class="mt-limit"></div>
 <section class="mt-table"><div><div id="panel"></div><div id="action"></div><div id="since"></div></div><aside id="board"></aside></section>
 <p class="mt-tip">${state.opening.question}　·　${state.opening.majority} 票通过　·　${
          live ? "真实推理，提交后会继续调用模型" : "离线试玩"
        }　·　每步自动存档</p>`;
    }
    if (state.actors) {
      const a = state.actors;
      el("actor-status").textContent = cast.filter((c) =>
        c.id !== state.seat
      ).map((c) => c.name + " " + rating(a.overrides[c.id] ?? a.level)).join("　") +
        (a.dynamic ? "　·　按阶段调度" : "") + "　·　请求 " + a.spent + " / " + a.budget;
    }
    el("progress").textContent = phase[state.phase] + (state.round ? " " + state.round + "/2" : "") +
      "　" + state.revision + " / " + state.total;
    if (position < 0) {
      position = state.phase === "closed"
        ? state.frames.findLastIndex((f) => ["查明真相", "误判", "表决未通过"].includes(f.title))
        : state.frames.length - 1;
    }
    frame();
    desk();
    control();
    const last = state.frames.findLastIndex((f) => f.speaker && f.speaker === state.seat);
    const recent = state.frames.slice(last + 1).filter((f) => f.speaker);
    el("since").innerHTML = state.moves && recent.length
      ? '<div class="mt-tip">上次行动后</div>' +
        recent.map((f) => jump(f.eventId, (f.privateTo ? "私下 · " : "") + f.title + "　" + f.caption))
          .join("")
      : "";
  }
  stage.onclick = (e) => {
    const button = e.target.closest("button");
    if (!button || busy && !state) return;
    const d = button.dataset;
    if (button.id === "sound") {
      const on = button.getAttribute("aria-pressed") !== "true";
      if (!globalThis.AudioContext) return notice("当前浏览器不支持提示音。");
      sound ??= new AudioContext();
      if (on) void sound.resume();
      button.setAttribute("aria-pressed", String(on));
      button.textContent = on ? "♪ 开" : "♪ 关";
      chime();
    }
    if ("case" in d) {
      story = caseList.find((c) => c.id === d.case);
      lobby();
    }
    if ("seat" in d) {
      seat = d.seat || null;
      lobby();
    }
    if ("index" in d) flip(Number(d.index));
    if (d.jump) {
      flip(state.frames.findIndex((f) => f.eventId === d.jump));
      el("panel").scrollIntoView({ block: "nearest" });
    }
    if (d.tab) {
      tab = d.tab;
      desk();
      el("mt-list").scrollTop = 0;
    }
    if (d.pin) {
      pins = pins.includes(d.pin) ? pins.filter((k) => k !== d.pin) : [...pins, d.pin].slice(-2);
      if (pins.length === 2) tab = "对照";
      save();
      desk();
      if (tab === "对照") el("mt-list").scrollTop = 0;
    }
    if ("drop" in d) {
      links.splice(Number(d.drop), 1);
      save();
      desk();
    }
    if (button.id === "link") {
      links.unshift([...pins, el("relation").value, el("memo").value]);
      pins = [];
      save();
      desk();
    }
    if (d.cite) cite(d.cite);
  };
  if (state) play();
  else lobby();
})();
