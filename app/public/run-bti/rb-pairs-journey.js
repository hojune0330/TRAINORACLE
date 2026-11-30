(() => {
  "use strict";
  const model = window.RBPairsModel;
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
  window.RBPairsJourney = {changeNote};
})();
