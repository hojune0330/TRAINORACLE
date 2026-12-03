import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {test} from "node:test";
import {JSDOM} from "jsdom";

function runner(t,draft) {
  const dom = new JSDOM('<header id="mast"></header><main id="main"></main><footer id="foot"></footer><div id="toast"></div>',
    {url:"https://example.test/run-bti/",runScripts:"outside-only"});
  const w=dom.window,doc=w.document;
  t.after(()=>w.close());
  w.scrollTo=()=>{};
  w.RBScene={assetURL:path=>path,audio:{enabled:()=>false}};
  w.RBPairArt={select(){},mount(){}};
  for (const file of ["rb-pairs-model.js","rb-pairs-journey.js","rb-pairs-ui.js"]) {
    w.eval(readFileSync(new URL("../public/run-bti/"+file,import.meta.url),"utf8"));
  }
  if (draft) w.sessionStorage.setItem("runbti.pairs-1.draft",JSON.stringify(draft));
  w.RBPairsUI.start();
  const click = action=>doc.querySelector('[data-fp="'+action+'"]').click();
  click(draft?"resume":"start");
  function pick(answers) {
    for (const input of doc.querySelectorAll(".fp-question input[name]")) {
      if (Object.hasOwn(answers,input.name) && input.value===String(answers[input.name])) input.click();
    }
  }
  function finish(answers) {
    let count=0;
    while (doc.querySelector('[data-fp="next"]')) {
      assert.ok(++count <= 31, "every page moves forward");
      pick(answers);
      click("next");
    }
  }
  return {w,doc,click,pick,finish};
}

test("only the question and its own response labels are shown during the quiz; all actual likes remain evidence",t=>{
  const r=runner(t);
  const answers={"distance-1":2,"distance-2":0,"distance-3":0,"speed-1":0,"speed-2":2,"speed-3":0};
  r.click("next");r.pick(answers);r.click("next");r.pick(answers);
  const options = r.doc.querySelector(".fp-ratings");
  assert.deepEqual([...options.querySelectorAll("label")].map(label=>label.textContent),Array.from(r.w.RBPairsModel.labels));
  r.click("next");
  assert.equal(r.doc.querySelector("[data-lap-branch], [data-lap-bag], .lap-rookie"),null);
  const draft=JSON.parse(r.w.sessionStorage.getItem("runbti.pairs-1.draft"));
  assert.deepEqual(Object.keys(draft.answers).filter(id=>draft.answers[id]===2).sort(),["distance-1","speed-2"]);
  r.finish(answers);
  const proof=r.doc.querySelector(".fp-own-answer");
  assert.ok(["distance-1=2","speed-2=2"].includes(proof.dataset.fpEvidence));
});

test("partial, both-liked and all-skipped answers finish all 31 questions without extra rewards or early result art",t=>{
  for (const state of ["partial","both","empty","unknown"]) {
    const r=runner(t),answers={};
    const seen=new Set();
    if (state==="partial") Object.assign(answers,{"distance-1":2,"distance-2":2,"speed-1":0,"speed-2":0});
    if (state==="both") {
      for (const side of ["distance","speed"]) for (let n=1;n<=3;n++) answers[side+"-"+n]=2;
    }
    if (state==="unknown") {
      for (const item of r.w.RBPairsModel.items) answers[item.id]="unknown";
    }
    for (let page=0;page<15;page++) {
      const quiz=r.doc.querySelector(".fp-quiz");
      for (const input of quiz.querySelectorAll(".fp-choices input")) seen.add(input.name);
      assert.equal(quiz.querySelector('img,[data-result-art],[data-lap-bag],.lap-board,[data-lap-branch]'),null);
      assert.ok(!Object.keys(r.w.RBPairsModel.characters).some(key=>quiz.textContent.includes(r.w.RBPairsModel.characters[key].nickname)));
      r.pick(answers);r.click("next");
    }
    assert.equal(seen.size,31);
    assert.ok(r.doc.querySelector(".fp-result-top"));
    if (state==="partial") assert.equal(r.doc.querySelector("h1").textContent,r.w.RBPairsModel.names.distance);
    else assert.equal(r.doc.querySelector(".fp-result-top [data-result-art]"),null);
    if (state==="unknown" || state==="empty") assert.equal(r.doc.querySelector(".fp-own-answer"),null);
  }
});

test("one revised answer changes the finish mascot while the other preferences remain true",t=>{
  const r=runner(t);
  const answers=Object.fromEntries(r.w.RBPairsModel.items.map(i=>[i.id,
    ["distance","numbers","explore"].includes(i.sideId)?2:["speed","senses","familiar"].includes(i.sideId)?0:1]));
  Object.assign(answers,{strength:"endurance",goal:"speed"});
  r.finish(answers);
  assert.match(r.doc.querySelector("h1").textContent,/황제펭귄/);
  const reading=r.doc.querySelector(".lap-finish-facts [data-fp-evidence='strength=endurance goal=speed']");
  assert.match(reading.textContent,/오래 달리는 건 자신 있어\. 다음엔 속도를 내 보고 싶어/);
  r.click("edit");r.click("next");r.click("next");
  r.pick({"distance-3":1});r.click("return-result");
  assert.match(r.doc.querySelector("h1").textContent,/기린/);
  assert.match(r.doc.querySelector(".lap-change").textContent,/펭귄/);
  assert.notEqual(r.doc.querySelector(".fp-own-answer")?.dataset.fpEvidence,"distance-3=2");
});

test("answer bars have independent denominators, label each state and open the exact question",t=>{
  const r=runner(t);
  const ratings={distance:[2,2,1],speed:[2,2,2],numbers:[2,2,0],senses:[1,0,"unknown"],
    familiar:[0,0,2],explore:[0,0,1],plan:[1,1,1],improvise:[1,1,1]};
  const answers={};
  for (const [side,values] of Object.entries(ratings)) values.forEach((value,index)=>{answers[side+"-"+(index+1)]=value;});
  r.finish(answers);
  const map=r.doc.querySelector(".fp-answer-map");
  assert.deepEqual([...map.querySelectorAll("[data-pair-state]")].map(axis=>axis.dataset.pairState),["both","direction","neither","middle"]);
  assert.match(map.querySelector('[data-pair="routes"] .fp-axis-verdict').textContent,/둘 다 별로/);
  assert.match(map.querySelector('[data-pair="planning"] .fp-axis-verdict').textContent,/모두 ‘그저 그래’/);
  assert.deepEqual([...map.querySelectorAll('[data-pair="style"] .fp-chart-side-head > span')].map(node=>node.textContent),["‘좋아’ 2/3","‘좋아’ 3/3"]);
  assert.deepEqual([...map.querySelectorAll('[data-pair="style"] .fp-like-track i')].map(bar=>parseFloat(bar.style.getPropertyValue("--fp-liked")).toFixed(1)),["66.7","100.0"]);
  assert.match(map.querySelector('[data-pair="signals"] .fp-chart-side:last-child .fp-chart-sr').textContent,
    /좋아 0개, 그저 그래 1개, 안 끌려 1개, 모르겠어 1개, 건너뜀 0개/);
  const button=map.querySelector('[data-fp-question="senses-3"]');
  const detail=r.doc.getElementById(button.getAttribute("aria-controls"));
  button.click();
  assert.equal(button.getAttribute("aria-expanded"),"true");
  assert.ok(detail.textContent.includes(r.w.RBPairsModel.items.find(item=>item.id==="senses-3").text));
  assert.ok(detail.textContent.includes("모르겠어"));
  map.querySelector('[data-fp-question="senses-2"]').click();
  assert.equal(button.getAttribute("aria-expanded"),"false");
  assert.ok(detail.textContent.endsWith("안 끌려"));
  const partial=runner(t);
  partial.finish({"distance-1":1,"distance-3":"unknown"});
  const style=partial.doc.querySelector('[data-pair="style"]');
  assert.equal(style.dataset.pairState,"insufficient");
  assert.match(style.querySelector(".fp-axis-verdict").textContent,/답이 적어요/);
  assert.deepEqual([...style.querySelectorAll(".fp-answer-cell")].map(node=>node.textContent),["그저 그래","건너뜀","모르겠어"]);
  assert.equal(style.querySelectorAll(".fp-like-track").length,1,"the unanswered side has no quantitative bar");
  assert.match(style.querySelector(".fp-unrated-side").textContent,/건너뜀 3개/);
  const empty=runner(t);
  empty.finish({});
  assert.equal(empty.doc.querySelector(".fp-answer-map"),null);
  assert.equal(empty.doc.querySelector("h1").textContent,"아직 고른 답이 없어요");
});

test("a previous run shows the changed answer and the new goal even with the same nickname",t=>{
  const r=runner(t);
  const earlier={"distance-1":2,"distance-2":2,"distance-3":1,"speed-1":0,"speed-2":0,
    "senses-3":"unknown",goal:"distance"};
  r.w.localStorage.setItem("runbti.pairs-1.saved.earlier",JSON.stringify({
    version:"pairs-1",id:"earlier",at:"2025-01-01T01:00:00.000Z",answers:earlier
  }));
  const now={...earlier,"distance-3":2,goal:"speed"};
  delete now["senses-3"];
  r.finish(now);
  const compare=r.doc.querySelector('[data-fp-change="compare"]');
  compare.value="earlier";
  compare.dispatchEvent(new r.w.Event("change",{bubbles:true}));
  assert.equal(r.w.RBPairsModel.evaluate(earlier).defaultKey,r.w.RBPairsModel.evaluate(now).defaultKey);
  const goal=[...r.doc.querySelectorAll(".fp-history tr")].find(row=>row.querySelector("th").textContent==="다음 목표");
  assert.deepEqual([...goal.querySelectorAll("td")].map(cell=>cell.textContent),["거리 늘리기","속도 내기"]);
  const changes=r.doc.querySelector(".fp-history-changes");
  assert.equal(changes.querySelector("summary").textContent,"달라진 답 2개 보기");
  assert.match(changes.textContent,/그저 그래 → 좋아/);
  assert.match(changes.textContent,/모르겠어 → 건너뜀/);
});

test("an old interleaved draft retains each choice and resumes on the new pair pages",t=>{
  const r=runner(t,{id:"old-run",version:"pairs-1",page:2,at:"2026-11-22T00:00:00.000Z",
    answers:{"distance-1":2,"speed-1":0,"numbers-1":2}});
  assert.ok(r.doc.querySelector('input[name="distance-1"][value="2"]:checked'));
  assert.equal(r.doc.querySelector("[data-lap-branch]"),null);
  r.click("next");r.click("next");
  assert.ok(r.doc.querySelector('input[name="numbers-1"][value="2"]:checked'));
});

test("a draft on the old two-question follow-up resumes at its unanswered question", t=>{
  for (const [page, answered, expected] of [[9,"distanceLevel","strength"],[10,"challenge","goal"],[11,"motives","eagerness"]]) {
    const answers={distanceLevel:"5k",challenge:"middle",motives:["health"]};
    const r=runner(t,{id:"prev-run",version:"pairs-1",lapRevision:"first-lap-1",page,at:"2026-11-25T00:00:00Z",
      answers:{[answered]:answers[answered]}});
    assert.ok(r.doc.querySelector('input[name="'+expected+'"]'));
    r.click("previous");
    assert.ok(r.doc.querySelector('input[name="'+answered+'"]:checked'));
  }
});

test("all fifteen pages have distinct illustrations independent of answers; history and resume restore a still scene", async t => {
  const reference = new Map();
  for (const rate of [null, 0, 2, "unknown"]) {
    const r = runner(t);
    const answers = rate === null ? {} : Object.fromEntries(r.w.RBPairsModel.items.map(item => [item.id, rate]));
    for (let number = 1; number <= 15; number++) {
      const scenes = r.doc.querySelectorAll(".fp-quiz-stage svg.rb-quiz-scene[data-scene]");
      assert.equal(scenes.length, 1, "one scene on page " + number);
      const artwork = scenes[0];
      const id = artwork.dataset.scene;
      assert.ok(id);
      assert.equal(artwork.getAttribute("aria-hidden"), "true");
      assert.ok(artwork.classList.contains("rb-scene-arrives"), "first visit to page " + number);
      if (rate === null) reference.set(number, id);
      else assert.equal(id, reference.get(number), "the drawing follows the page, including after a skip");
      const unchanged = artwork.innerHTML;
      r.pick(answers);
      assert.equal(artwork.innerHTML, unchanged, "choosing an answer does not award an illustration");
      if (number > 1) {
        const popped = new Promise(resolve => r.w.addEventListener("popstate", resolve, {once:true}));
        r.click("previous");
        await popped;
        assert.equal(r.doc.querySelector(".rb-scene-arrives"), null);
        r.click("next");
        assert.equal(r.doc.querySelector("[data-scene]").dataset.scene, id);
        assert.equal(r.doc.querySelector(".rb-scene-arrives"), null);
      }
      if (number === 4) {
        const draft = JSON.parse(r.w.sessionStorage.getItem("runbti.pairs-1.draft"));
        const resumed = runner(t, draft);
        assert.equal(resumed.doc.querySelector("[data-scene]").dataset.scene, id);
        assert.equal(resumed.doc.querySelector(".rb-scene-arrives"), null);
        resumed.click("previous"); resumed.click("next");
        assert.equal(resumed.doc.querySelector(".rb-scene-arrives"), null);
      }
      r.click("next");
    }
  }
  assert.equal(new Set(reference.values()).size, 15);
});
