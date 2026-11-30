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
  assert.match(r.doc.querySelector(".lap-finish-facts").textContent,/오래 달리기/);
  assert.match(r.doc.querySelector(".lap-finish-facts").textContent,/속도 내기/);
  r.click("edit");r.click("next");r.click("next");
  r.pick({"distance-3":1});r.click("return-result");
  assert.match(r.doc.querySelector("h1").textContent,/기린/);
  assert.match(r.doc.querySelector(".lap-change").textContent,/펭귄/);
  assert.notEqual(r.doc.querySelector(".fp-own-answer")?.dataset.fpEvidence,"distance-3=2");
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
