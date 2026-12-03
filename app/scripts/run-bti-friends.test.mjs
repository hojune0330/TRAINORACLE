import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {test} from "node:test";
import {JSDOM} from "jsdom";

const root = new URL("../public/run-bti/",import.meta.url);
const scripts = await Promise.all(["rb-pairs-model.js","rb-pairs-art.js","rb-pairs-extras.js"]
  .map(name => readFile(new URL(name,root),"utf8")));
const catalogue = await readFile(new URL("rb-story-catalog.js",root),"utf8");

function runner(t,{stories=false}={}) {
  const page = new JSDOM("<main></main>",{url:"https://example.test/run-bti/",runScripts:"outside-only"});
  t.after(() => page.window.close());
  const w = page.window, host = w.document.querySelector("main");
  if (stories) w.eval(catalogue);
  scripts.forEach(script => w.eval(script));
  let url;
  Object.defineProperty(w.navigator,"clipboard",{value:{writeText:async value => {url=value;}}});
  const helpers = w.RBPairsExtras, model = w.RBPairsModel;
  function mount(answers, options={}) {
    helpers.mount(host,{result:model.evaluate(answers), answers, storyState:{}, ...options});
  }
  function copied() {
    [...host.querySelectorAll("button")].find(n=>n.textContent==="링크 복사").click();
    return new URL(url).hash;
  }
  return {w,host,helpers,model,mount,copied};
}

test("issued links keep their own wording when the live quiz is edited", t => {
  const {model,helpers} = runner(t);
  const old = "#pairs=pairs-1~distance~_~i:distance-2";
  const card2 = "#pairs=card2~pairs-1~distance~_~s:summer:indoor~solo~_";
  model.items.find(item=>item.id==="distance-2").reading = "바뀐 문장";
  model.names.distance = "바뀐 이름";
  assert.equal(helpers.readShared(old).quote,"여유가 있으면 한 바퀴 더 돌고 싶어.");
  assert.equal(helpers.readShared(old).defaultName,"거리 | 성큼성큼 코끼리");
  assert.equal(helpers.readShared(card2).quote,"여름 · 실내에서 뛰고 싶어");
  assert.equal(helpers.readShared(card2).companyText,"혼자 뛰고 나중에 얘기하는 게 좋아");
  assert.equal(helpers.readShared(card2).bag.length,0);
  const fromBagEdition = helpers.readShared("#pairs=card3~w2~1~pairs-1~open~_~i:numbers-1~_~_");
  assert.equal(fromBagEdition.defaultName,"내 러닝 취향");
  assert.equal(fromBagEdition.quote,"지금 뛰는 빠르기를 숫자로 보면 편해.");
  assert.equal(fromBagEdition.bag[0].text,"조금 더 멀리 가는 게 좋아.");
  assert.equal(helpers.readShared("#pairs=card3~w3~_~pairs-1~open~_~_~_~_").defaultName,model.names.open);
  assert.equal(helpers.readShared("#pairs=card3~w3~_~pairs-1~unanswered~_~_~_~_").defaultName,model.names.unanswered);
  const oldBag = helpers.readShared("#pairs=card3~w3~40~pairs-1~open~_~i:numbers-1~_~_");
  assert.equal(oldBag.quote,"지금 뛰는 빠르기를 숫자로 보면 편해.");
  assert.equal(oldBag.bag[0].text,oldBag.quote);
});

test("new link readers reproduce the current public copy exactly", t => {
  const {w,host,model,helpers,mount,copied} = runner(t);
  const answers = Object.fromEntries(model.items.map(item=>[item.id,2]));
  const checked = new Set();
  function verify(menu,option) {
    menu.value=option.value; menu.dispatchEvent(new w.Event("change"));
    assert.equal(helpers.readShared(copied()).quote,option.textContent,option.value);
    checked.add(option.value);
  }
  for (let index=0;index<6;index++) {
    for (const id of ["goal","learning","strength"]) {
      const q = model.extras.find(q=>q.id===id);
      answers[id] = q.options[index % q.options.length].id;
    }
    mount(answers);
    const menu = host.querySelector(".rpx-studio .rpx-controls > div select");
    for (const option of menu.options) {
      if (!option.value.startsWith("i:") && !option.value.startsWith("e:")) continue;
      verify(menu,option);
    }
  }
  for (const chapter of host.querySelectorAll(".rpx-chapter")) {
    const topics=chapter.querySelector("select");
    for (const topic of topics.options) {
      topics.value=topic.value; topics.dispatchEvent(new w.Event("change"));
      for (const button of chapter.querySelectorAll(".rpx-choices [data-value]")) {
        button.click();
        const quoteId="s:"+topic.value+":"+button.dataset.value;
        const menu=host.querySelector(".rpx-studio .rpx-controls > div select");
        const option=[...menu.options].find(opt=>opt.value===quoteId);
        if (["restPressure","pride","embarrassed","soreness"].includes(topic.value)) assert.equal(option,undefined,quoteId);
        else { assert.ok(option,quoteId); verify(menu,option); }
      }
    }
  }
  assert.equal(checked.size,106);
});

test("only explicitly chosen answers reach a friend and already issued links retain their answers", t => {
  const {host,helpers,model,mount,copied} = runner(t);
  const answers = {"distance-1":2,"distance-2":0,"distance-3":0,"speed-1":0,"speed-2":2,"speed-3":0};
  assert.equal(model.evaluate(answers).axes[0].state,"neither");
  mount(answers,{storyState:{pride:"yes",embarrassed:"uneasy",soreness:"continued",restPressure:"worry"}});
  const inputs = [...host.querySelectorAll("input[name=shareBag]")];
  assert.deepEqual(inputs.map(input=>input.value),["distance-1","speed-2"]);
  assert.ok(inputs.every(input=>!input.checked));
  assert.equal(helpers.readShared(copied()).bag.length,0);
  inputs[0].click(); inputs[1].click();
  const opened = copied();
  assert.match(opened,/^#pairs=card3~w4~/);
  assert.deepEqual(Array.from(helpers.readShared(opened).bag,entry=>entry.key),["distance-1","speed-2"]);
  inputs[1].click();
  assert.equal(helpers.readShared(copied()).bag.length,1);
  assert.equal(helpers.readShared(opened).bag.length,2);
  mount({"distance-1":2,"familiar-1":2},{shared:helpers.readShared(opened)});
  const compare=host.querySelector(".rpx-shared-answers");
  compare.querySelector("button").click();
  assert.match(compare.querySelector("h5 + ul").textContent,/조금 더 멀리/);
  assert.deepEqual([...compare.querySelectorAll("h5")].map(title=>title.textContent),["둘 다 좋아한 것","친구가 보낸 다른 답","내가 고른 다른 답"]);
  assert.match(compare.querySelectorAll("ul")[1].textContent,/발이 빨라지는/);
  assert.doesNotMatch(compare.textContent,/가방/);
  assert.equal(helpers.readShared(copied()).bag.length,0);
  for (const mutation of [opened.replace("~w4~","~future~"),opened.replace("~open~","~unanswered~"),
    opened.replace("~11~","~1000001~"),opened.replace("~11~","~s:embarrassed:uneasy~")])
    assert.equal(helpers.readShared(mutation),null);
});

test("the encounter collection keeps only the linked animal, once; an open name never fills a slot", t => {
  const {w,host,helpers,model,mount,copied} = runner(t);
  const answers = Object.fromEntries(model.items.map(item=>[item.id,
    ["distance","numbers","explore"].includes(item.sideId) ? 2 : 0]));
  const chosen = model.names["numbers+explore"];
  mount(answers,{selectedName:chosen});
  const friend = helpers.readShared(copied());
  assert.equal(friend.defaultKey,"distance+numbers");
  assert.match(host.querySelector(".rpx-link-area").textContent,/기린.+링크에는.+황제펭귄/);
  w.RBPairArt.mount=()=>{};
  helpers.mountReceived(host,friend);
  helpers.mountReceived(host,friend);
  helpers.mountReceived(host,helpers.readShared("#pairs=pairs-1~unanswered~_~_"));
  helpers.mountReceived(host,helpers.readShared("#pairs=pairs-1~open~_~_"));
  assert.deepEqual(Object.keys(w.localStorage),["runbti.friends.animal.distance+numbers"]);
  const grid = helpers.collectionView();
  assert.equal(grid.querySelectorAll("li").length,1);
  assert.equal(grid.querySelector("img").getAttribute("src"),"art/club-animal-distance-numbers.webp");
  assert.equal(grid.querySelectorAll(".rpx-met").length,1);
  assert.match(grid.querySelector(".rpx-met summary").textContent,/황제펭귄/);
  assert.equal(w.localStorage.getItem("runbti.friends.animal.distance+numbers"),"1");
});

test("unnamed friend cards show only public answers, and private stories cannot produce shared art", t => {
  const {w,host,helpers,mount} = runner(t);
  const state = {restPressure:"worry",soreness:"continued",pride:"yes",embarrassed:"uneasy",training:["drills","strength"]};
  mount({}, {storyState:state});
  const training = [...host.querySelectorAll(".rpx-chapter")].find(ch=>ch.querySelector('option[value="training"]'));
  assert.equal(training.querySelectorAll('.rpx-reading [data-question="training"]').length,2);
  assert.equal(host.querySelector(".rpx-chapter-sticker"),null);
  assert.deepEqual(JSON.parse(JSON.stringify(helpers.archiveStories(state))),{training:["drills","strength"]});
  assert.equal(helpers.collectionView().childElementCount,0);

  w.RBPairArt.mount=()=>{throw new Error("unnamed card must never mount character art");};
  const neutral = helpers.readShared("#pairs=card3~w2~1~pairs-1~open~nnmu~i:distance-1~_~_");
  helpers.mountReceived(host,neutral);
  assert.equal(host.querySelector("h1").textContent,"내 러닝 취향");
  assert.equal(host.querySelectorAll(".rpx-received-art,img,canvas").length,0);
  assert.equal(host.textContent.split(neutral.quote).length-1,1);
  assert.doesNotMatch(host.textContent,/유니폼|가방|표식/);
  assert.equal(host.querySelectorAll(".rpx-shared-axes div").length,4);
  const latest=helpers.readShared("#pairs=card3~w4~_~pairs-1~open~_~i:numbers-2~_~_");
  helpers.mountReceived(host,latest);
  assert.equal(host.querySelector("h1").textContent,latest.quote);
  assert.equal(host.textContent.split(latest.quote).length-1,1);
  helpers.mountReceived(host,helpers.readShared("#pairs=card3~w3~_~pairs-1~unanswered~_~_~_~_"));
  assert.match(host.textContent,/공개한 답은 없어요/);
  assert.equal(host.querySelector(".rpx-shared-axes"),null);
});

test("friend comparison waits for both people and distinguishes differences from missing answers", t => {
  const {host,helpers,mount} = runner(t);
  const answers={"distance-1":2,"distance-2":2,"speed-1":0,"speed-2":0,
    "numbers-1":2,"numbers-2":2,"senses-1":0,"senses-2":0};
  const read=states=>helpers.readShared("#pairs=card3~w4~_~pairs-1~speed+numbers~"+states+"~_~_~_");
  mount(answers,{shared:read("_")});
  const panel=()=>host.querySelector(".rpx-friends");
  assert.equal(panel().querySelector("table,button,.rpx-rings"),null);
  mount(answers,{shared:read("rluu")});
  assert.equal(panel().querySelector("table"),null);
  panel().querySelector("button").click();
  assert.deepEqual([...panel().querySelectorAll("thead th")].map(c=>c.textContent),["나","친구"]);
  assert.deepEqual([...panel().querySelectorAll(".rpx-runner img")].map(img=>img.getAttribute("src")),
    ["assets/lap/face-distance-numbers.webp","assets/lap/face-speed-numbers.webp"]);
  assert.deepEqual([...panel().querySelectorAll(".rpx-relation")].map(c=>c.textContent),["다른 점","공통점"]);
  assert.match(panel().querySelector(".rpx-public-quote").textContent,/같이 뛴다면 거리랑 속도/);
  assert.equal(panel().querySelectorAll(".rpx-rings[aria-hidden=true]").length,2);
  assert.equal(panel().querySelectorAll("button").length,1);
});

test("skipped tests offer a plain invitation and disclosed episode text survives a catalogue edit", t => {
  const {w,host,helpers,mount} = runner(t);
  mount({});
  assert.ok(host.querySelector(".rpx-studio").hidden);
  assert.equal(host.querySelector(".rpx-invitation").hidden,false);
  assert.equal(host.querySelector(".rpx-card-shell a[download]"),null);
  const hash="#pairs=card3~w4~_~pairs-1~unanswered~_~s:episode-pack-light:wear-shoes~_~_";
  const old=helpers.readShared(hash);
  assert.equal(old.quote,"이야기에서 고른 답 · 러닝화는 기차 탈 때부터 신어");
  assert.equal(helpers.readShared(hash.replace("~w4~","~w3~")),null);
  w.eval(catalogue);
  const labels=w.RBStoryCatalog.find(x=>x.id==="pack-light").choices;
  assert.ok(labels.some(c=>old.quote.endsWith(c.label)));
  labels.find(c=>c.id==="wear-shoes").label="바뀐 행동";
  assert.equal(helpers.readShared(hash).quote,old.quote);
  helpers.mountReceived(host,old);
  assert.equal(host.querySelector(".rpx-received .rpx-caption").textContent,"친구가 고른 답");
  assert.equal(host.querySelector(".rpx-received h1").textContent,old.quote);
  assert.equal(host.querySelector(".rpx-received-art"),null);
});

test("each active story can share exactly its selected answer without the other answers in its chapter", t => {
  const {w,host,helpers,mount,copied} = runner(t,{stories:true});
  const scenes=["rain-window","pack-light","missed-week","finish-reunion","watch-silent"];
  for (const id of scenes) {
    for (const choice of w.RBStoryCatalog.find(s=>s.id===id).choices) {
      mount({},{storyState:{["episode-"+id]:choice.id,soreness:"continued"}});
      const quote=host.querySelector(".rpx-studio .rpx-controls > div select");
      const ID="s:episode-"+id+":"+choice.id;
      assert.deepEqual([...quote.options].map(option=>option.value),["_",ID]);
      assert.equal(helpers.readShared(copied()).quote,"");
      quote.value=ID; quote.dispatchEvent(new w.Event("change"));
      const shared=helpers.readShared(copied());
      assert.equal(shared.quote,"이야기에서 고른 답 · "+choice.label);
      assert.equal(shared.defaultKey,"unanswered");
      assert.equal(shared.axes.length,0);
    }
  }
});
