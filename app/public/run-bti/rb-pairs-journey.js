(() => {
  "use strict";
  const model = window.RBPairsModel;
  // This sparrow is a course bystander. The artwork follows the question, including
  // on a return visit; an answer never awards a scene or reveals a result animal.
  // [scene, illustration, location, passing detail]
  const stages = [
    ["at-the-door", "laces", "paving", "grass"],
    ["track-entrance", "track", "lanes", "pennant"],
    ["back-straight", "track", "lanes", "cloud"],
    ["lace", "laces", "paving", "breeze"],
    ["water-break", "water", "park", "water"],
    ["park-fork", "route", "park", "leaves"],
    ["riverside-turn", "route", "river", "cloud"],
    ["water", "water", "river", "water"],
    ["between-laps", "notebook", "paving", "leaves"],
    ["sparrow", "bench", "park", "grass"],
    ["trackside", "track", "lanes", "breeze"],
    ["next-step", "laces", "paving", "leaves"],
    ["next-run", "notebook", "park", "pennant"],
    ["riverside-park", "route", "river", "grass"],
    ["end-of-run", "bench", "river", "breeze"],
  ];

  // Keep the middle open for the full original painting, including its feet and prop.
  const settings = {
    paving: `<path fill="#f0d8ba" d="M9 88q12-7 42-6l126 1q29 0 38 6-18 11-103 11T9 88Z"/>
      <path d="m10 90 32 1m-19 4 8-4m144 1 34-1m-20 5 6-5" stroke="#cbab90"/>`,
    lanes: `<path fill="#e9ae88" d="M4 87c9-11 32-14 58-14h98c27 0 49 4 60 14-20 10-48 13-101 13-60 0-96-4-115-13Z"/>
      <path d="M6 87q14-9 42-10m-29 16q13-9 32-10m124-7q29 2 43 11m-43-4q20 1 34 11" stroke="#fff4d8" stroke-width="2.3"/>`,
    park: `<path fill="#d9dfb7" d="M5 87q6-7 32-7l29-4 96 1q16 3 33 2 20 1 24 9-16 8-104 11Q26 100 5 87Z"/>
      <path d="M11 85q7 3 15 2m5 6 8-1m146 2 7-1m9-6 9-1" stroke="#a6bd95"/>`,
    river: `<path fill="#c8dfda" d="M2 84q14-5 45-5l116-1q36 2 58 8-12 7-65 9H55Q16 93 2 84Z"/>
      <path d="m9 86 15 1m5 3 11-1m143-1 14-1m3-5 11 1" stroke="#fff5d9" stroke-width="2"/>
      <path d="M5 90q26 9 75 9m79-1q35 0 57-8" stroke="#b7c7a7"/>`,
  };
  const details = {
    grass: `<g stroke="#7a9976" stroke-width="2.2"><path d="M23 85q-1-9-8-12m8 12q1-15 6-18m-6 18q4-8 10-9M193 88q2-7 6-9"/></g>
      <g class="rb-scene-accent" fill="#efd68b" stroke="#ab8655"><path d="M25 73q-8-3-7-7 3-3 6 1-2-7 2-7 4 1 2 7 6-5 8-1 0 4-11 7Z"/></g>`,
    pennant: `<path d="m24 86 1-28m171 29-1-21" stroke="#977a64" stroke-width="2"/>
      <g class="rb-scene-accent"><path fill="#d89981" stroke="#a37566" d="m25 59 15 3-15 6z"/><path fill="#8eb6aa" stroke="#638f83" d="m195 66 10 3-10 4z"/></g>`,
    cloud: `<g class="rb-scene-accent" fill="#fcf6e7" stroke="#c6c9af"><path d="M14 39q-3-5 3-7 1-7 8-6 5 0 7 5 7-2 9 4 1 5-7 5H18Z"/></g>
      <path d="M184 61q5-6 10-1 4-1 7 2" stroke="#b2bca9"/>`,
    breeze: `<g class="rb-scene-accent" stroke="#8fae9a"><path d="M13 59q8-4 16-2 9 2 11-3t-5-4M19 65q5-2 11-1m157-14q6-3 13-1"/></g>
      <path d="M185 83q5-6 9-5" stroke="#b0b491"/>`,
    water: `<g class="rb-scene-accent" fill="#8ac8cf" stroke="#568e9b"><path d="M22 75q-8-5-6-9 4-1 6 9Zm4-4q1-11 5-12 4 3-5 12Z"/></g>
      <g stroke="#7eafb1"><path d="M12 85q10 3 21 1m-15 4q6 2 13 0m161-4 12-1"/></g>`,
    leaves: `<g class="rb-scene-accent" stroke="#849c77" fill="#c0ce9b"><path d="M17 46q1-10 14-10-2 11-14 10Z"/><path d="m18 45 7-5M193 70q1-6 11-6-3 8-11 6Z"/></g>
      <path d="M13 57q1-4 6-6m174 26 5-3" stroke="#b4bb96"/>`,
  };
  // Trace the transparent gap at the feet and the prop on each 100-unit square.
  // The pencil, glass, shoe, trail map, cone and bench stay on the ground.
  const birdCut = {
    laces:    "M-2-2h104v53L70 61 66 64 63 62 60 58 56 67 53 78 51 82 49 92H-2Z",
    track:    "M-2-2h104v72.4H-2Z",
    water:    "M-2-2h104v59H68l-2 6-2 15v20H-2Z",
    route:    "M-2-2h104v74l-14-2-10-6-3 1-1 11-3-2-2 5-3-3-1-6-2-3-11-1-9 1-3 5-4-1-4 2-1-5-13-3H-2Z",
    notebook: "M-2-2h104v54l-21 2-9 3-3 5 1 5-1 2-3-2-2 1-2-5-3-3-12 1-11-2-2 7-3-2-2 1-1-6-12-2H-2Z",
    bench:    "M-2-2h104v50L80 50l-8 6-5 5-10 1-1 7-9 2-4-3h-8l-3 3-6-1-1-4-16-1H-2Z",
  };
  const pictureURL = illustration => {
    const path = "assets/lap/quiz-" + illustration + ".webp";
    return window.RBScene?.assetURL?.(path) || window.RBAssets?.[path] || path;
  };
  // Start loading on the welcome screen. On a slow connection the entry motion
  // starts after decode, so the illustration cannot use up its motion offscreen.
  const loaded = new Map();
  function warm(illustration) {
    if (!window.Image) return null;
    if (loaded.has(illustration)) return loaded.get(illustration);
    const image = new window.Image();
    const complete = new Promise(resolve => {
      image.onload = () => resolve(true);
      image.onerror = () => resolve(false);
    });
    image.src = pictureURL(illustration);
    const decoded = image.decode ? image.decode().then(() => true, () => complete) : complete;
    const item = {ready:false, decoded};
    decoded.then(ok => { item.ready = ok; if (!ok) loaded.delete(illustration); });
    loaded.set(illustration, item);
    return item;
  }
  function pageArt(number, animate) {
    const stage = stages[number - 1];
    if (!stage) return "";
    const [scene, illustration, location, detail] = stage;
    const id = "rb-course-" + scene;
    const cut = birdCut[illustration];
    const prepared = warm(illustration);
    if (prepared) prepared.decoded.then(ok => {
      if (!ok) return;
      document.querySelectorAll('.rb-quiz-scene[data-scene="' + scene + '"]').forEach(svg => svg.classList.add("rb-scene-ready"));
      if (stages[number]) warm(stages[number][1]);
    });
    return `<svg class="rb-quiz-scene${animate ? ' rb-scene-arrives' : ''}${prepared?.ready ? ' rb-scene-ready' : ''}" data-scene="${scene}" data-illustration="${illustration}" aria-hidden="true" focusable="false" viewBox="0 0 224 112" fill="none" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round">
      ${settings[location]}${details[detail]}
      <ellipse class="rb-scene-shadow" cx="112" cy="93" rx="46" ry="4" fill="#795e47" opacity=".13"/>
      <g class="rb-scene-loading" stroke="#b79677" stroke-width="2.4">
        <path d="m102 80 4-10 5 9m-5-9-2-6m11 1 4-10 5 9m-5-9-2-6"/>
      </g>
      <svg x="61" y="1" width="102" height="99" viewBox="0 0 100 100" overflow="visible">
        <defs>
          <image class="rb-scene-picture" id="${id}-paint" href="${esc(pictureURL(illustration))}" width="100" height="100"/>
          <clipPath id="${id}-body"><path d="${cut}"/></clipPath>
          <clipPath id="${id}-ground"><path clip-rule="evenodd" d="M-4-4h108v108H-4Z ${cut}"/></clipPath>
        </defs>
        <g clip-path="url(#${id}-ground)"><use href="#${id}-paint"/></g>
        <g class="rb-bird-response"><g class="rb-bird-hop"><g clip-path="url(#${id}-body)"><use href="#${id}-paint"/></g></g></g>
      </svg>
    </svg>`;
  }

  function acknowledge(container) {
    const bird = container?.querySelector(".rb-bird-response");
    if (!bird?.animate || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    for (const previous of bird.getAnimations()) previous.cancel();
    const keyframes = getComputedStyle(bird).getPropertyValue("--rb-response").trim();
    bird.animate([{transform:"none"}, {transform:keyframes, offset:.45}, {transform:"none"}],
      {duration:380, easing:"ease-in-out"});
  }
  const esc = value => String(value ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  function changeNote(previousKey, choice, result) {
    if (!previousKey || previousKey===choice.key || !model.characters[previousKey]) return "";
    const title = model.characters[previousKey].nickname;
    if (!model.characters[choice.key]) return '<p class="lap-change">답을 고치기 전에는 '+esc(title)+' 카드가 나왔어요.</p>';
    const retained = result.axes.filter(axis => previousKey.split("+").includes(axis.direction) && !choice.key.split("+").includes(axis.direction))
      .map(axis => model.activityLabels[axis.direction]);
    const winners = choice.key.split("+").map(id => model.activityLabels[id]);
    return '<p class="lap-change">답을 고치면서 캐릭터가 바뀌었어요.<br><b>'+esc(title)+' → '+esc(model.characters[choice.key].nickname)+'</b><br>'+
      '새 캐릭터에 담긴 답 · '+esc(winners.join(" · "))+
      (retained.length ? '<br>여전히 좋아하는 것 · '+esc(retained.join(" · ")) : '')+'</p>';
  }
  window.RBPairsJourney = {changeNote, pageArt, acknowledge};
  warm(stages[0][1]);
})();
