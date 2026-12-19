(() => {
  const el = (id) => document.getElementById(id);
  const { frames, images, cast, width, phases } = JSON.parse(el("book").textContent);
  const count = frames.length;
  const pad = (i) => String(i).padStart(2, "0");
  const name = (id) => cast[id].name;
  let index = 0;
  let timer = 0;
  const back = [];
  const position = new Map(frames.map((f, i) => [f.eventId, i]));
  const chapters = new Map();
  const text = (key, content) => {
    el(key).textContent = content || "";
  };
  function button(label, fn) {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = label;
    b.onclick = fn;
    return b;
  }
  function stop() {
    clearTimeout(timer);
    timer = 0;
    text("auto", "▶　连播");
  }
  function move(i, linked = false) {
    stop();
    if (linked) back.push(index);
    else back.length = 0;
    render(i);
  }
  function jump(label, id) {
    return button(label, () => {
      el("drawer").close();
      move(position.get(id), true);
    });
  }
  function art(frame) {
    const root = el("art");
    root.replaceChildren();
    const isCover = index === 0;
    const panels = frame.panels.filter((panel) =>
      images[panel.image?.id] || panel.character && images.cast
    );
    root.className = "pieces" + panels.length;
    let names = [];
    for (const { image, character } of panels) {
      const piece = document.createElement("div");
      piece.className = "piece";
      const picture = images[image?.id] ? image.id : "cast";
      if (images[picture]) {
        piece.style.backgroundImage = "url(" + images[picture] + ")";
        if (picture === "cast" && character) {
          const { left, right } = cast[character], span = right - left;
          piece.style.backgroundSize = (width / span * 100) + "% auto";
          piece.style.backgroundPosition = (left / (width - span) * 100) + "% 0";
          piece.classList.add("portrait");
        }
      }
      if (character) names.push(name(character));
      root.append(piece);
    }
    if (!panels.length) {
      const card = document.createElement("div");
      card.className = "ledger";
      const seal = document.createElement("strong");
      seal.textContent = frame.layout === "evidence" ? "证" : frame.phase === "reveal" ? "票" : "剧";
      const line = document.createElement("span");
      line.textContent = frame.layout === "evidence" || frame.phase === "reveal"
        ? frame.caption
        : frame.title;
      card.append(seal, line);
      root.append(card);
    }
    if (panels.length > 2 || isCover || frame.layout === "evidence") names = [];
    text("names", names.join("　 /　"));
    text("artTitle", isCover ? frame.caption : frame.phase === "closed" ? "终" : "");
    text("stamp", phases[frame.phase] + "　/　" + pad(index + 1));
  }
  function exhibits() {
    return frames.slice(0, index + 1).filter((f) => f.exhibit);
  }
  function render(i) {
    index = Math.max(0, Math.min(i, count - 1));
    const frame = frames[index];
    for (const [phase, b] of chapters) b.setAttribute("aria-current", String(frame.phase === phase));
    el("spread").className = frame.layout + (index === 0 ? " cover" : "") +
      (frame.privateTo ? " private" : "");
    text("by", frame.title);
    text(
      "scope",
      frame.privateTo ? "仅 " + frame.privateTo.map(name).join("、") + " 可见" : "全场可见",
    );
    text("words", frame.layout === "dialogue" ? "「" + frame.caption + "」" : frame.caption);
    text("detail", frame.detail);
    text("pageNo", pad(index + 1));
    text("count", new Set(exhibits().map((f) => f.exhibit)).size);
    el("location").value = index + 1;
    el("location").style.setProperty("--fill", (index / (count - 1 || 1) * 100) + "%");
    el("prev").disabled = index === 0;
    text("next", index === count - 1 ? "回到开幕　↺" : "下一格　›");
    art(frame);
    el("references").replaceChildren();
    for (const s of frame.sources) el("references").append(jump("↖ " + s.label, s.eventId));
    if (back.length) {
      el("references").append(button("↩ 返回第 " + (back.at(-1) + 1) + " 格", () => {
        stop();
        render(back.pop());
      }));
    }
    history.replaceState(null, "", "#" + (index + 1));
  }
  function auto() {
    if (timer) {
      stop();
      return;
    }
    if (index === count - 1) move(0);
    text("auto", "Ⅱ　暂停");
    function tick() {
      if (index === count - 1) {
        stop();
        return;
      }
      timer = setTimeout(() => {
        render(index + 1);
        tick();
      }, frames[index].durationMs);
    }
    tick();
  }
  el("evidence").onclick = () => {
    stop();
    const list = el("items");
    list.replaceChildren();
    if (!exhibits().length) list.textContent = "这一格还没有能查看的证物。";
    for (const f of exhibits()) {
      const section = document.createElement("section");
      const title = document.createElement("h3");
      title.textContent = f.caption;
      const detail = document.createElement("p");
      detail.textContent = f.detail;
      section.append(
        title,
        detail,
        jump("第 " + (position.get(f.eventId) + 1) + " 格 · " + f.title, f.eventId),
      );
      for (const [j, event] of frames.slice(0, index + 1).entries()) {
        if (event.sources.some((s) => s.eventId === f.eventId)) {
          section.append(jump("第 " + (j + 1) + " 格 · " + event.title + "引用", event.eventId));
        }
      }
      list.append(section);
    }
    el("drawer").showModal();
  };
  const views = el("switch");
  if (views) {
    views.onchange = () => {
      const route = new URL("/studio", location.href);
      route.searchParams.set("id", new URL(location.href).searchParams.get("id"));
      route.searchParams.set("view", views.value);
      route.searchParams.set("at", frames[index].eventId);
      location.assign(route);
    };
  }
  el("location").max = count;
  el("location").oninput = (e) => move(Number(e.target.value) - 1);
  el("prev").onclick = () => move(index - 1);
  el("next").onclick = () => move((index + 1) % count);
  el("auto").onclick = auto;
  el("art").onclick = () => move((index + 1) % count);
  text("total", pad(count));
  const names = Object.entries(phases);
  for (const [key, phase] of names) {
    const offset = frames.findIndex((f) => f.phase === key);
    const b = button(phase, () => move(offset));
    b.disabled = offset === -1;
    chapters.set(key, b);
    el("acts").append(b);
  }
  document.addEventListener("keydown", (e) => {
    if (el("drawer").open || e.target.matches("input,select") || e.ctrlKey || e.metaKey || e.altKey) {
      return;
    }
    if (e.key === "ArrowRight") move(index + 1);
    else if (e.key === "ArrowLeft") move(index - 1);
    else if (e.code === "Space") {
      e.preventDefault();
      auto();
    }
  });
  let start;
  el("spread").addEventListener("touchstart", (e) => start = e.touches[0]);
  el("spread").addEventListener("touchend", (e) => {
    if (!start) return;
    const dx = e.changedTouches[0].clientX - start.clientX;
    if (Math.abs(dx) > 58 && Math.abs(dx) > Math.abs(e.changedTouches[0].clientY - start.clientY) * 2) {
      move(index + (dx < 0 ? 1 : -1));
    }
    start = null;
  });
  function followAnchor() {
    const anchor = location.hash.slice(1);
    move(anchor === "latest" ? count - 1 : position.get(anchor) ?? (parseInt(anchor, 10) || 1) - 1);
  }
  addEventListener("hashchange", followAnchor);
  followAnchor();
})();
