(() => {
  "use strict";
  const model = window.RBPairsModel;
  // Three quiet details from the illustrated brief. Page number alone selects the art.
  const pauseArt = {
    4: {name:"lace", drawing:`
      <ellipse cx="50" cy="43" rx="37" ry="2.4" fill="#eadac6"/>
      <path d="M20 26q4 3 10 1l7-7 9 2 9 7 16 4q9 1 11 5l-2 3H22q-6-1-6-5z" fill="#e1a484" stroke="#66483d"/>
      <path d="M17 35q12 4 26 2l37-1 2 3q0 3-5 3H24q-9 0-8-4z" fill="#fff3d9" stroke="#66483d"/>
      <path d="m35 27 8 3m-3-6 9 4m-6-7 9 4" fill="none" stroke="#fff2da" stroke-width="2.5"/>
      <g class="lap-lace" fill="none" stroke="#523930" stroke-width="1.8">
        <path d="M45 22c-11 0-16-6-12-9 5-3 10 5 12 9 1-9 8-16 12-11 4 6-6 10-12 11"/>
        <path d="M45 22q-12-5-19-1m19 1q9-6 18-4"/>
        <path d="m24 22 3-1m34-3h3" stroke="#327772" stroke-width="2.6"/>
      </g>`},
    8: {name:"water", drawing:`
      <ellipse cx="50" cy="43" rx="29" ry="2" fill="#dde9e4"/>
      <path d="M25 21V8q0-3 4-3h24q12 0 12 11v4h-8v-4q0-4-4-4H34v9" fill="#b6ccc4" stroke="#395e59"/>
      <path d="M26 9h19" fill="none" stroke="#f8f3df" stroke-width="2"/>
      <path d="M20 30h56q-3 9-14 10H34q-12-1-14-10z" fill="#c2d9d1" stroke="#395e59"/>
      <path d="M23 31h50" stroke="#7fb7ab"/>
      <path class="lap-drop" d="M61 21c-1 2-4 5-4 7a4 4 0 0 0 8 0c0-2-3-5-4-7z" fill="#71bbb7" stroke="#387878"/>
      <path d="M36 41h21" stroke="#395e59"/>`},
    10: {name:"sparrow", drawing:`
      <circle cx="83" cy="8" r="5" fill="#edbd70"/>
      <g fill="#bf966d" stroke="#715542"><rect x="12" y="33" width="76" height="4" rx="2"/><path d="m22 37-2 7m56-7 3 7" stroke-width="2.7"/></g>
      <g class="lap-sparrow" stroke="#503a31">
        <path d="m44 24-19-7 6 8-4-1 16 7 7-5z" fill="#8d664c"/>
        <path d="M38 24q1-8 11-12 2-9 12-9 12-1 16 10 3 12-10 17-17 7-29-6z" fill="#bf946a"/>
        <path d="M58 20q5-11 16-9 5 8-4 16-13 9-24 3 10-1 12-10z" fill="#f4dfba" stroke="none"/>
        <path d="M49 13q0-8 12-10 10 0 14 7-6-3-12 0-7 5-14 3z" fill="#926240" stroke="none"/>
        <path d="M59 19q-13-6-23 2l-6 4q16 7 28-1z" fill="#966847"/>
        <path d="M39 23q9 2 15-2" fill="none" stroke="#d9af7d"/>
        <path d="m75 12 7 2-7 3z" fill="#c99452"/>
        <circle cx="70" cy="12" r="1.7" fill="#3a2824" stroke="none"/><circle cx="66" cy="18" r="2" fill="#72513c" stroke="none"/>
      </g>
      <path d="m53 30-1 3h3m6-3-1 3h3" fill="none" stroke="#503a31"/>`},
  };
  function pageArt(number, animate) {
    const art = pauseArt[number];
    if (!art) return "";
    return '<svg class="lap-quiz-art' + (animate ? ' lap-arrival' : '') + '" data-pause="' + art.name +
      '" aria-hidden="true" focusable="false" viewBox="0 0 96 48" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round">' + art.drawing + '</svg>';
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
  window.RBPairsJourney = {changeNote, pageArt};
})();
