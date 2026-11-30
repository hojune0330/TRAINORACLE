/* Result and shared cards use the same commissioned, uncropped animal portrait. */
(() => {
  "use strict";
  const directions = window.RBPairsModel.activityLabels;
  function select(result, name) {
    const choice = result.choices?.find(choice => choice.key === name || choice.name === name);
    const key = choice?.key || result.defaultKey;
    const sides = String(key).split("+").filter(side => Object.hasOwn(directions, side));
    let direction = sides.length === 1 ? sides[0] : null;
    if (sides.length === 2) {
      const gaps = sides.map(side => result.axes?.find(axis => axis.direction === side)?.gap);
      if (gaps.every(Number.isFinite)) {
        if (gaps[0] !== gaps[1]) direction = sides[gaps[0] > gaps[1] ? 0 : 1];
      } else if (sides.includes(result.art)) direction = result.art;
    }
    const character = Object.hasOwn(window.RBPairsModel.characters, key) ? window.RBPairsModel.characters[key] : null;
    const image = character ? "art/club-animal-" + key.replace("+", "-") + ".webp" : null;
    const caption = sides.length === 2 && direction ? "가장 뚜렷한 성향 · " + directions[direction] : "";
    const alt = [character?.art, caption].filter(Boolean).join(". ");
    return {key, sides, direction, image, caption, alt};
  }

  const urlFor = path => window.RBScene?.assetURL?.(path) || window.RBAssets?.[path] || path;
  const cache = new Map();
  function load(path) {
    if (!path) return Promise.resolve(null);
    const url = urlFor(path);
    if (!cache.has(url)) cache.set(url, new Promise(resolve => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => { cache.delete(url); resolve(null); };
      image.src = url;
    }));
    return cache.get(url);
  }
  function draw(ctx, plate, image, x, y, width, height) {
    if (!plate.image || !image) return;
    const scale = Math.min(width / image.naturalWidth, height / image.naturalHeight);
    const w = image.naturalWidth * scale, h = image.naturalHeight * scale;
    ctx.drawImage(image, x + (width - w) / 2, y + (height - h) / 2, w, h);
  }
  function mount(host, plate) {
    host.replaceChildren();
    host.hidden = !plate.image;
    if (!plate.image) return;
    host.classList.add("rb-pair-art");
    const img = document.createElement("img");
    img.className = "rb-original-portrait";
    img.alt = window.RBPairsModel.characters[plate.key].art;
    img.width = img.height = 512;
    img.addEventListener("error", () => {
      const retry = document.createElement("button");
      retry.type = "button"; retry.className = "rpx-btn";
      retry.textContent = "캐릭터 그림 다시 불러오기";
      retry.onclick = () => mount(host, plate);
      host.replaceChildren(retry);
    }, {once:true});
    img.src = urlFor(plate.image);
    host.append(img);
  }
  function gallery() {
    const details = document.createElement("details"), summary = document.createElement("summary");
    details.className = "fp-section fp-originals";
    summary.textContent = "러닝 캐릭터 32마리 보기";
    details.append(summary);
    details.addEventListener("toggle", () => {
      if (!details.open || details.querySelector(".fp-originals-grid")) return;
      const list = document.createElement("ul");
      list.className = "fp-originals-grid";
      for (const [key, character] of Object.entries(window.RBPairsModel.characters)) {
        const row = document.createElement("li"), button = document.createElement("button");
        const img = document.createElement("img"), label = document.createElement("span");
        const portrait = select({defaultKey:key});
        img.src = urlFor(portrait.image);
        img.loading = "lazy"; img.alt = ""; img.width = img.height = 128;
        label.textContent = character.nickname;
        button.type = "button";
        button.setAttribute("aria-haspopup", "dialog");
        button.setAttribute("aria-label", character.nickname + " 그림 크게 보기");
        button.append(img, label);
        button.addEventListener("click", () => {
          const dialog = document.createElement("dialog"), title = document.createElement("h2");
          const figure = document.createElement("figure"), close = document.createElement("button");
          dialog.className = "fp-original-dialog";
          dialog.setAttribute("aria-label", character.nickname + " 그림");
          title.textContent = window.RBPairsModel.names[key];
          close.type = "button"; close.textContent = "닫기";
          close.className = "fp-button";
          const remove = () => { dialog.remove(); button.focus({preventScroll:true}); };
          close.onclick = () => typeof dialog.close === "function" ? dialog.close() : remove();
          dialog.addEventListener("close", remove, {once:true});
          mount(figure, portrait);
          dialog.append(title, figure, close); details.append(dialog);
          if (typeof dialog.showModal === "function") dialog.showModal();
          else dialog.setAttribute("open","");
          close.focus({preventScroll:true});
        });
        row.append(button); list.append(row);
      }
      details.append(list);
    });
    return details;
  }
  window.RBPairArt = {select, load, draw, mount, gallery, shareKey:(result,name) => select(result,name).direction};
})();
