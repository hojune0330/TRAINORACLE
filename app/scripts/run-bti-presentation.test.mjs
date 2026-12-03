import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import { createServer } from "node:http";
import { test } from "node:test";
import { JSDOM } from "jsdom";

const files = new URL("../public/run-bti/", import.meta.url);
const sources = await Promise.all(["rb-pairs-model.js", "rb-pairs-art.js", "rb-pairs-extras.js"].map(name => readFile(new URL(name, files), "utf8")));
const catalogSource = await readFile(new URL("rb-story-catalog.js", files), "utf8");

function setup(t, { answers = {}, state = {} , shared = null } = {}) {
  const dom = new JSDOM("<main></main>", { url:"https://example.test/run-bti/", runScripts:"outside-only" });
  t.after(() => dom.window.close());
  const w = dom.window;
  w.eval(catalogSource);
  sources.forEach(source => w.eval(source));
  const host = w.document.querySelector("main");
  const extras = w.RBPairsExtras;
  const result = w.RBPairsModel.evaluate(answers);
  extras.mount(host,{result,answers,storyState:state,shared});
  let copied = null;
  Object.defineProperty(w.navigator,"clipboard",{value:{writeText:async value => {copied=value;}}});
  function click(text, scope = host) {
    const control = [...scope.querySelectorAll("button")].find(node => node.textContent === text);
    assert.ok(control,text);
    control.click();
  }
  function share() {
    click("링크 복사");
    return extras.readShared(new URL(copied).hash);
  }
  return { w,host,extras,click,share, copiedURL:() => new URL(copied) };
}

test("the first result shows one of this runner's own likes before the nickname explanation", async t => {
  const dom = new JSDOM('<header id="mast"></header><main id="main"></main><footer id="foot"></footer><div id="toast"></div>',
    {url:"https://example.test/run-bti/",runScripts:"outside-only"});
  t.after(() => dom.window.close());
  const w = dom.window, doc = w.document;
  w.scrollTo = () => {};
  w.RBScene = {assetURL: path => path, audio:{enabled:() => false, effect:() => {}}};
  w.RBPairArt = {select() {}, mount() {}};
  w.eval(sources[0]);
  w.eval(await readFile(new URL("rb-pairs-ui.js", files), "utf8"));
  w.RBPairsUI.start();
  const model = w.RBPairsModel;
  function open(answers) {
    w.localStorage.setItem("runbti." + model.version + ".saved.example", JSON.stringify({
      id:"example", at:"2026-11-23T00:00:00.000Z", version:model.version, answers,
    }));
    doc.querySelector('[data-fp="archive"]').click();
    doc.querySelector('[data-fp="open"]').click();
  }
  function check(itemId) {
    const lines = doc.querySelectorAll(".fp-result-copy > .fp-own-answer");
    assert.equal(lines.length, itemId ? 1 : 0);
    if (!itemId) return;
    assert.equal(lines[0].querySelector("span").textContent, model.items.find(item => item.id === itemId).reading);
    assert.equal(lines[0].querySelector("small").textContent, "내가 고른 답");
    assert.equal(lines[0].dataset.fpEvidence, itemId + "=2");
  }
  const answers = {"numbers-1":0, "numbers-2":2, "numbers-3":2, "senses-1":0, "senses-2":0, "senses-3":0};
  open(answers);
  check("numbers-2");
  assert.equal(doc.querySelector("h1").textContent, model.names.numbers);
  assert.equal(doc.querySelector(".fp-name-proof").open, false);
  assert.ok(doc.querySelector(".fp-result-top [data-result-art]"));
  open({...answers, "numbers-1":2, "numbers-2":0});
  check("numbers-1");
  assert.equal(doc.querySelector("h1").textContent, model.names.numbers);

  const elephant = {"distance-1":2, "distance-2":2, "distance-3":2, "speed-1":0, "speed-2":0, "speed-3":0};
  open(elephant);
  check("distance-2");
  const commonReading = doc.querySelector(".fp-reading").textContent;
  open({...elephant, "distance-2":0});
  check("distance-1");
  assert.equal(doc.querySelector("h1").textContent, model.names.distance);
  assert.equal(doc.querySelector(".fp-reading").textContent, commonReading);

  const tied = Object.fromEntries(model.items.map(item => [item.id,
    ["distance","numbers","explore"].includes(item.sideId) ? 2 : 0]));
  open(tied);
  check("distance-2");
  const names = doc.querySelector('[data-fp-change="name"]');
  names.value = "numbers+explore";
  names.dispatchEvent(new w.Event("change", {bubbles:true}));
  check("numbers-2");

  open({"numbers-1":1, "numbers-2":2});
  check("numbers-2");
  assert.equal(doc.querySelector(".fp-result-top [data-result-art]"),null);
  open({"numbers-3":2, strength:"unknown", goal:"distance"});
  check("numbers-3");
  const lead = doc.querySelector(".fp-result-top");
  assert.match(lead.textContent,/거리 늘리기/);
  assert.equal(lead.querySelector(".fp-name-proof summary").textContent,"내 결과에 캐릭터가 없는 이유");
  assert.equal(lead.querySelector(".fp-name-proof").open,false);
  assert.doesNotMatch(lead.textContent,/유니폼|가방|아직 모르겠어|이번 답에서는 한쪽으로|쪽은 ‘그저 그래’/);
  assert.equal(lead.querySelector("[data-result-art]"),null);
  for (const ratings of [{}, {"numbers-1":"unknown"}, {"numbers-1":0, "numbers-2":1}]) {
    open(ratings);
    check(null);
    assert.equal(doc.querySelector(".fp-result-top [data-result-art]"),null);
  }
});

test("each chapter's optional story remembers the exact choice without assigning a type or coach preference", t => {
  const state = {};
  const {host, w, extras} = setup(t,{state});
  const chapters = [...host.querySelectorAll(".rpx-chapter")];
  const ids = ["rain-window","pack-light","missed-week","finish-reunion","watch-silent"];
  const name = w.RBPairsModel.evaluate({}).defaultKey;
  const retained = {};
  for (const [index,ch] of chapters.entries()) {
    const panel = ch.querySelector("details[data-episode]");
    assert.equal(panel.dataset.episode,ids[index]);
    assert.equal(panel.open,false);
    const episode = w.RBStoryCatalog.find(story=>story.id === ids[index]);
    const key = "episode-" + episode.id;
    const reply = panel.querySelector(".rpx-episode-reply");
    for (const choice of episode.choices) {
      const option = panel.querySelector('[data-value="'+choice.id+'"]');
      option.click();
      assert.equal(reply.querySelector("strong").textContent,choice.label);
      assert.ok(reply.textContent.includes(choice.then));
      assert.equal(ch.querySelector(".rpx-reading").textContent,"");
      assert.equal(reply.querySelector("[data-question]").dataset.question,key);
      assert.equal(extras.archiveStories(state)[key],choice.id);
      assert.deepEqual({...extras.profilePreferences(state)},{});
      assert.equal(w.RBPairsModel.evaluate(state).defaultKey,name);
      option.click();
      assert.equal(reply.textContent,"");
      assert.equal(key in extras.archiveStories(state),false);
    }
    panel.querySelector("[data-value]").click();
    retained[key] = episode.choices[0].id;
  }
  const reopened = setup(t,{state:{...extras.archiveStories(state)}});
  assert.deepEqual({...extras.archiveStories(state)},retained);
  assert.equal(reopened.host.querySelectorAll(".rpx-episode-own").length,5);
  assert.equal(reopened.host.querySelector('[data-episode="watch-silent"] img').getAttribute("src"),"art/club-bg-river.webp");
});

test("same riverside runners only diverge after the relevant chapter answer", t => {
  const answers = {
    goal:"speed", learning:"solo", distanceLevel:"10k", strength:"endurance",
    challenge:"finish", motives:["routine"], eagerness:"eager",
  };
  const m = setup(t).w.RBPairsModel;
  for (const item of m.items) {
    answers[item.id] = ["distance","numbers"].includes(item.sideId) ? 2
      : ["speed","senses"].includes(item.sideId) ? 0 : 1;
  }
  assert.equal(Object.keys(answers).length,31);
  const expected = m.evaluate(answers);
  const a = setup(t,{answers}), b = setup(t,{answers:{...answers}});
  function chapter(runner,index) {
    return runner.host.querySelectorAll(".rpx-chapter")[index];
  }
  function reading(runner,index) {
    return chapter(runner,index).querySelector(".rpx-reading").textContent;
  }
  function answer(runner,index,field,value) {
    const panel = chapter(runner,index), menu = panel.querySelector("select");
    menu.value=field;
    menu.dispatchEvent(new runner.w.Event("change"));
    panel.querySelector('[data-value="'+value+'"]').click();
  }
  function snapshot(runner) {
    const result = runner.w.RBPairsModel.evaluate(answers);
    return JSON.stringify([result.defaultKey,result.defaultName,result.axes.map(axis=>axis.sides.map(s=>s.mean)),
      runner.w.RBPairArt.select(result).image]);
  }
  const first = snapshot(a);
  assert.equal(expected.defaultKey,"distance+numbers");
  assert.equal(snapshot(b),first);
  assert.equal(reading(a,1),"");
  assert.equal(reading(b,1),"");
  for (const runner of [a,b]) answer(runner,1,"travelRoute","explore");
  answer(a,1,"homeRoute","compare");
  answer(b,1,"homeRoute","lit");
  const travelA=reading(a,1), travelB=reading(b,1);
  assert.match(travelA,/비교/);
  assert.doesNotMatch(travelA,/밤에도 밝/);
  assert.match(travelB,/밤에도 밝/);
  assert.doesNotMatch(travelB,/지난 기록과 비교/);
  for (const travel of [travelA,travelB]) assert.match(travel,/둘러보고|구경하고/);
  for (const runner of [a,b]) answer(runner,4,"watch","after");
  const bodyBefore=reading(b,4);
  assert.match(bodyBefore,/다 뛴 뒤/);
  assert.equal(reading(a,4),bodyBefore);
  answer(a,4,"watch","during");
  assert.match(reading(a,4),/뛰면서 숫자를 보고/);
  assert.doesNotMatch(reading(a,4),/다 뛴 뒤/);
  assert.equal(reading(b,4),bodyBefore);
  assert.equal(reading(a,1),travelA);
  assert.equal(reading(b,1),travelB);
  for (const runner of [a,b]) assert.equal(snapshot(runner),first);
});

test("independent story readings cite exactly their own answers and leave other answers visible", t => {
  const {host,click} = setup(t,{ answers:{goal:"speed",learning:"class",eagerness:"reluctant"},
    state:{summer:"less",winter:"outside",snowExperience:"no",snow:"want",rainExperience:"no",rain:"want",
      time:"evening",freeDay:"want",restPressure:"worry",athlete:"now",watch:"after"} });
  const chapters = host.querySelectorAll(".rpx-chapter");
  function proof(chapter) {
    return [...chapter.querySelectorAll(".rpx-reading-line")].map(line =>
      [...line.querySelectorAll("li")].map(li => [li.dataset.question,li.dataset.answer]));
  }
  assert.deepEqual(proof(chapters[0]),[
    [["summer","less"],["winter","outside"]],[["snowExperience","no"],["snow","want"]],
    [["rainExperience","no"],["rain","want"]],
  ]);
  assert.equal(chapters[0].querySelector('.rpx-reading > ul li[data-question="time"]').textContent.includes("저녁이나 밤"),true);
  assert.deepEqual(proof(chapters[2]),[[["athlete","now"],["eagerness","reluctant"]],[["freeDay","want"],["restPressure","worry"]]]);
  assert.deepEqual(proof(chapters[4]),[[["watch","after"],["goal","speed"]]]);
  click("여름엔 덜 뛰고 싶어",chapters[0]);
  assert.equal(proof(chapters[0]).length,2);
  assert.ok(chapters[0].querySelector('.rpx-reading > ul [data-question="winter"]'));
  assert.equal(host.querySelector('.rpx-card-shell option[value*="restPressure"]'),null);
});

test("each story illustration depicts its selected answer and clears when that answer changes", async t => {
  const { host,w } = setup(t);
  const byTopic = id => {
    const chapter=[...host.querySelectorAll(".rpx-chapter")].find(panel=>panel.querySelector('option[value="'+id+'"]'));
    const menu=chapter.querySelector("select");menu.value=id;menu.dispatchEvent(new w.Event("change"));
    return {
      choose(value) { chapter.querySelector('[data-value="'+value+'"]').click(); },
      expectNone() { assert.equal(chapter.querySelector(".rpx-scene"),null); },
      expectScene(file,alt,context,value) {
        const figures=chapter.querySelectorAll(".rpx-scene");
        assert.equal(figures.length,1);
        const image=figures[0].querySelector("img");
        assert.equal(image.getAttribute("src"),"art/"+file+".webp");
        assert.equal(image.alt,alt);
        const answer=chapter.querySelector('[data-value="'+value+'"][aria-pressed="true"]').textContent;
        assert.equal(figures[0].querySelector("figcaption").textContent,context+" · "+answer);
      },
    };
  };
  // Lock the actual reviewed pixels as well as the filenames. A replacement needs a fresh visual review.
  const reviewed = {
    "club-anime-cover":["5f6172beb6e3144f4d910ab4044de2d9385148789cf8404241164ac555966413","현관에서 운동화 끈을 묶는 러너"],
    "club-anime-drill":["3f2998c68fb5d0d3b4c9d2a0c0281df39ed1b4baccafb6aea64e61560dd452e9","트랙에 낮은 허들이 놓여 있고 러너가 한쪽 무릎을 들어 첫 허들을 넘고 있어요."],
    "club-anime-travel":["e5248ba692a6cb1cae6ec489477bfc06464040b1a535d736d6ebadb773f6e5eb","여행 가방을 펼쳐 놓고 옷 옆에 운동화 한 켤레를 넣고 있어요."],
    "club-anime-record":["378b099c5752dcb8e0312f995b31e2199eaff6e2abe5a8ec78b4b9e3420ce6db","러너가 트랙 옆 벤치에 앉아 수첩을 펼치고 손목시계를 보고 있어요."],
  };
  for (const [file,[hash]] of Object.entries(reviewed)) {
    assert.equal(createHash("sha256").update(await readFile(new URL("art/"+file+".webp",files))).digest("hex"),hash,file);
  }
  const trips=byTopic("travelRun");
  trips.expectNone();trips.choose("always");
  trips.expectScene("club-anime-travel",reviewed["club-anime-travel"][1],"여행 가방을 쌀 때","always");
  trips.choose("wish");
  trips.expectScene("club-anime-travel",reviewed["club-anime-travel"][1],"다음 여행에 해 보고 싶은 일","wish");
  trips.choose("wish");trips.expectNone();
  for (const option of ["sometimes","rest","limited","disliked"]) { trips.choose(option);trips.expectNone(); }

  const practice=byTopic("training");
  practice.choose("strength");practice.expectNone();
  practice.choose("drills");practice.expectScene("club-anime-drill",reviewed["club-anime-drill"][1],"배워 보고 싶은 동작","drills");
  practice.choose("drills");practice.expectNone();
  for (const option of ["speed","distance"]) { practice.choose(option);practice.expectNone(); }

  const record=byTopic("watch");
  record.choose("new");record.expectNone();
  record.choose("after");record.expectScene("club-anime-record",reviewed["club-anime-record"][1],"기록을 보고 싶은 때","after");
  record.choose("during");record.expectNone();
  record.choose("after");record.choose("after");record.expectNone();
  record.choose("without");record.expectNone();

  const race=byTopic("ownFinish");race.choose("finish");race.expectNone();
  const friend=byTopic("otherFinish");friend.choose("celebrate");friend.expectNone();
});

test("companion disclosure applies only to the opted-in answer, including all four choices", t => {
  const {host,extras,share} = setup(t);
  const modes = ["chat","own","quiet","solo"];
  const check = () => [...host.querySelectorAll(".rpx-link-area label")]
    .find(label => label.textContent.startsWith("동행 답도 링크에 담기"))?.querySelector("input");
  for (const mode of modes) {
    host.querySelector('.rpx-together [data-value="'+mode+'"]').click();
    assert.equal(share().company,null);
    assert.equal(check().checked,false);
    check().click();
    assert.equal(share().company,mode);
    assert.deepEqual(Array.from(share().axes),[]);
    check().click();
    assert.equal(share().company,null);
    check().click(); // A new selection must revoke the consent for this answer.
  }
  host.querySelector('.rpx-together [data-value="solo"]').click();
  assert.equal(share().company,null);
  assert.equal(check(),undefined);
  assert.equal(extras.readShared("#pairs=pairs-1~unanswered~_~_").company,null);
  assert.equal(extras.readShared("#pairs=card2~pairs-1~unanswered~_~_~typo~_"),null);
  assert.equal(extras.readShared("#pairs=card2~pairs-1~unanswered~uuuu~_~solo~speed"),null);
});

test("each of the sixteen combinations produces the corresponding optional conversation", t => {
  for (const friend of ["chat","own","quiet","solo"]) {
    const {host,click,share} = setup(t,{shared:{axes:[],defaultName:"내 러닝 취향",quote:"",company:friend}});
    const section = host.querySelector(".rpx-company-compare");
    const prompts = new Set();
    for (const mine of ["chat","own","quiet","solo"]) {
      host.querySelector('.rpx-together [data-value="'+mine+'"]').click();
      assert.equal(section.querySelector(".rpx-speech"),null);
      click("내 답도 나란히 보기",section);
      prompts.add(section.querySelector(".rpx-speech").textContent);
      assert.equal(share().company,null);
    }
    assert.equal(prompts.size,4);
  }
});

test("private art and legacy links hide relative strength, including when only the companion answer is disclosed", t => {
  // Explore is stronger than numbers; the two sides' published name has numbers first.
  const ratings = {numbers:[2,2,0],senses:[0,0,0],explore:[2,2,2],familiar:[0,0,0]};
  const { w,host,extras,share,copiedURL } = setup(t);
  const answers = Object.fromEntries(w.RBPairsModel.items.filter(item => ratings[item.sideId])
    .map(item => [item.id,ratings[item.sideId][Number(item.id.slice(-1))-1]]));
  const result = w.RBPairsModel.evaluate(answers);
  extras.mount(host,{result,answers,storyState:{company:"solo"}});
  const art=w.RBPairArt;
  assert.equal(art.select(result).direction,"explore");
  const assertBalanced = shared => {
    assert.equal(shared.art,null);
    assert.equal(art.select(shared).direction,null);
    assert.equal(art.select(shared).caption,"");
  };
  assertBalanced(share());
  assert.ok(copiedURL().hash.endsWith("~_"));
  host.querySelector('.rpx-link-area input').click();
  const companyOnly=share();
  assert.equal(companyOnly.company,"solo");
  assert.equal(companyOnly.axes.length,0);
  assertBalanced(companyOnly);
  assert.ok(copiedURL().hash.endsWith("~solo~_"));
  assertBalanced(extras.readShared(copiedURL().hash.replace(/~_$/,"~explore")));
  const legacy=extras.readShared("#pairs=pairs-1~"+result.defaultKey+"~_~_");
  assertBalanced(legacy);
  host.querySelector('input[name="sharePairResults"]').click();
  const published=share();
  assert.equal(published.art,"explore");
  assert.equal(published.axes.length,4);
  assert.equal(art.select(published).caption,art.select(result).caption);
  assert.equal(art.select(published).image,art.select(result).image);
});

test("revoking a card while a draw is pending clears every old output, including on retry failure", async t => {
  const {host,w,click,share} = setup(t,{answers:{"distance-1":1},state:{summer:"indoor"}});
  const pending = [];
  w.RBPairArt.load = () => new Promise((resolve,reject) => pending.push({resolve,reject}));
  w.RBPairArt.draw = () => {};
  w.HTMLCanvasElement.prototype.getContext = () => ({
    fillRect(){}, fillText(){}, strokeRect(){}, measureText(){return {width:30};},
  });
  w.HTMLCanvasElement.prototype.toDataURL = function() {
    return "data:image/png;base64,"+Buffer.from(this.getAttribute("aria-label")).toString("base64");
  };
  const tick = () => new Promise(resolve=>setTimeout(resolve,5));
  const shell = host.querySelector(".rpx-card-shell"), dl=shell.querySelector("a");
  const preview=()=>shell.querySelector(".rpx-preview img"), capture=shell.querySelector(".rpx-actions button");
  const changeQuote = value => {
    const menu=shell.querySelector(".rpx-controls > div select");
    menu.value=value;
    menu.dispatchEvent(new w.Event("change"));
  };
  shell.open=true;await tick();
  pending.shift().resolve(null);await tick();
  const base=dl.href;
  changeQuote("s:summer:indoor");
  pending.shift().resolve(null);await tick();
  assert.notEqual(dl.href,base);
  assert.match(share().quote,/실내/);
  changeQuote("s:summer:indoor");
  const obsolete=pending.shift();
  shell.open=false;
  click("실내에서 뛰고 싶어",host.querySelector(".rpx-chapter"));
  assert.equal(preview(),null);
  assert.equal(capture.disabled,true);
  assert.equal(dl.hasAttribute("href"),false);
  assert.equal(share().quote,"");
  shell.open=true;await tick();
  const newest=pending.pop();
  newest.reject(Error("image load failed"));await tick();
  assert.ok([...shell.querySelectorAll("button")].some(node=>node.textContent==="다시 불러오기"));
  obsolete.resolve(null);await tick();
  assert.equal(preview(),null);
  assert.equal(dl.hasAttribute("href"),false);
  assert.equal(capture.disabled,true);
  click("다시 불러오기",shell);
  pending.pop().resolve(null);await tick();
  assert.equal(dl.href,base);
  assert.equal(preview().src,base);
});

// With RUN_BTI_BROWSER=1, also exercise the public quiz, real canvas pixels and downloaded file.
if (process.env.RUN_BTI_BROWSER === "1") test("Chrome: withdrawing either a story sentence or the leading preference clears preview, download, capture and link", async () => {
  const { chromium } = await import("@playwright/test");
  const server = createServer(async (request,response) => {
    try {
      const path = new URL(request.url,"http://localhost").pathname.slice(1) || "index.html";
      const file = new URL(path,files);
      if (!file.href.startsWith(files.href) || !(await stat(file)).isFile()) throw Error();
      const contentType = file.pathname.endsWith(".js") ? "text/javascript" : file.pathname.endsWith(".css") ? "text/css" :
        file.pathname.endsWith(".webp") ? "image/webp" : "text/html";
      response.writeHead(200,{"Content-Type":contentType});response.end(await readFile(file));
    } catch { response.writeHead(404);response.end(); }
  });
  await new Promise(resolve => server.listen(0,"127.0.0.1",resolve));
  let browser;
  try {
    browser = await chromium.launch({channel:process.env.RUN_BTI_BROWSER_CHANNEL || "chrome"});
    const page = await browser.newPage({viewport:{width:360,height:800}});
    await page.context().grantPermissions(["clipboard-read","clipboard-write"]);
    await page.goto("http://127.0.0.1:"+server.address().port+"/");
    const cover = page.locator(".fp-cover figure img");
    assert.equal(await cover.getAttribute("src"),"art/club-anime-cover.webp");
    await cover.evaluate(image => image.decode());
    await page.locator('[data-fp="start"]').click();
    const ratings = {numbers:[2,2,0],senses:[0,0,0],explore:[2,2,2],familiar:[0,0,0]};
    for (let i=0;i<20 && await page.locator('[data-fp="next"]').count();i++) {
      await page.locator(".fp-question input[type=radio]").evaluateAll((inputs,rated) => {
        for (const input of inputs) {
          const [side,number] = input.name.split("-");
          if (String(rated[side]?.[Number(number)-1]) === input.value) input.click();
        }
      },ratings);
      await page.locator('[data-fp="next"]').click();
    }
    const ownAnswer = page.locator(".fp-reading + .fp-own-answer");
    assert.equal(await ownAnswer.getAttribute("data-fp-evidence"), "explore-1=2");
    assert.ok(await ownAnswer.isVisible());
    const bounds = await ownAnswer.boundingBox();
    assert.ok(bounds.y >= 0 && bounds.y + bounds.height <= 800, "own answer is in the initial viewport");
    const original = page.locator(".fp-result-top [data-result-art] img");
    assert.equal(await original.getAttribute("src"),"art/club-animal-numbers-explore.webp");
    await original.evaluate(img => img.decode());
    assert.equal(await original.evaluate(img => getComputedStyle(img).objectFit), "contain");
    for (const [width,height] of [[320,480],[360,540],[393,625],[360,800]]) {
      await page.setViewportSize({width,height});
      const firstView = await page.evaluate(async () => {
        await document.fonts.ready;
        const root = document.querySelector(".fp-result-top");
        const boxes = ["h1", ".fp-reading", ".fp-own-answer", ".rb-original-portrait"].map(sel => {
          const {left,right,top,bottom,width,height} = root.querySelector(sel).getBoundingClientRect();
          return {sel,left,right,top,bottom,width,height};
        });
        return {boxes, scroll:scrollY};
      });
      assert.equal(firstView.scroll,0,"the result opens at the top");
      for (const box of firstView.boxes) {
        assert.ok(box.left>=0 && box.right<=width && box.top>=0 && box.bottom<=height,
          width+"×"+height+" initial result "+JSON.stringify(box));
        if (box.sel === ".rb-original-portrait") assert.ok(box.width>=110 && box.height>=110,"recognizable full portrait");
      }
    }
    const gallery = page.locator("[data-character-gallery] details");
    assert.equal(await gallery.locator("img").count(),0);
    await gallery.locator("summary").click();
    await gallery.locator(".fp-originals-grid img").first().waitFor();
    assert.equal(await gallery.locator(".fp-originals-grid img").count(),32);
    await gallery.getByRole("button",{name:"황제펭귄 그림 크게 보기"}).click();
    const large = page.getByRole("dialog",{name:"황제펭귄 그림"});
    await large.locator("img").evaluate(img => img.decode());
    assert.equal(await large.locator("img").getAttribute("src"),"art/club-animal-distance-numbers.webp");
    await large.getByRole("button",{name:"닫기"}).click();
    assert.equal(await large.count(),0);
    await gallery.locator("summary").click();
    const privateSentence = await ownAnswer.locator("span").innerText();
    const shell=page.locator(".rpx-card-shell"), preview=shell.locator(".rpx-preview img");
    const dl = shell.locator("a[download]");
    const assertSavedFile = async expected => {
      const event=page.waitForEvent("download");
      await dl.click();
      const file=await (await event).path();
      assert.equal((await readFile(file)).toString("base64"),expected.split(",")[1]);
    };
    const theme=page.locator(".rpx-chapter-shell").first(), indoor=theme.locator('[data-value="indoor"]');
    await shell.locator("summary").click();
    await preview.waitFor();
    const baseline = await dl.getAttribute("href");
    assert.ok(!(await preview.getAttribute("alt")).includes(privateSentence));
    assert.equal(await shell.getByLabel("카드에 넣을 한 줄").inputValue(), "_");
    await theme.locator("summary").first().click();
    await indoor.click();
    await shell.getByLabel("카드에 넣을 한 줄").selectOption("s:summer:indoor");
    await page.waitForFunction(() => document.querySelector(".rpx-preview img")?.alt.includes("실내에서"));
    const before = await dl.getAttribute("href");
    assert.notEqual(before,baseline);
    const shared = async () => {
      await shell.getByRole("button",{name:"링크 복사"}).click();
      await shell.getByText("복사했어요.",{exact:true}).waitFor();
      return page.evaluate(async () => window.RBPairsExtras.readShared(new URL(await navigator.clipboard.readText()).hash));
    };
    assert.match((await shared()).quote,/실내/);
    await shell.locator("summary").click();
    await indoor.click();
    assert.equal(await preview.count(),0);
    assert.equal(await dl.count(),0);
    await shell.locator("summary").click();
    await preview.waitFor();
    assert.equal(await preview.getAttribute("src"),baseline);
    assert.equal((await shared()).quote,"");
    await assertSavedFile(baseline);
    await shell.getByRole("button",{name:"캡처 화면"}).click();
    assert.equal(await shell.locator("dialog img").getAttribute("src"),baseline);
    await shell.getByRole("button",{name:"돌아가기"}).click();
    // An already open dialog must also drop old pixels on a state change or programmatic update.
    await indoor.click();
    await shell.getByLabel("카드에 넣을 한 줄").selectOption("s:summer:indoor");
    await page.waitForFunction(() => document.querySelector(".rpx-preview img")?.alt.includes("실내에서"));
    await shell.getByRole("button",{name:"캡처 화면"}).click();
    await indoor.evaluate(el=>el.click());
    assert.equal(await shell.locator("dialog").count(),0);
    await preview.waitFor();
    assert.equal(await preview.getAttribute("src"),baseline);
    const visibility=shell.locator('input[name="sharePairResults"]');
    assert.equal(await visibility.isChecked(),false);
    assert.equal((await shared()).art,null);
    assert.doesNotMatch(await preview.getAttribute("alt"),/가장 뚜렷한 성향/);
    await visibility.check();
    await preview.waitFor();
    const published=await dl.getAttribute("href");
    assert.notEqual(published,baseline);
    assert.match(await preview.getAttribute("alt"),/가장 뚜렷한 성향 · 새로운 길 달리기/);
    const publicLink = await shared();
    assert.equal(publicLink.art,"explore");
    assert.equal(publicLink.axes.length,4);
    await assertSavedFile(published);
    await shell.getByRole("button",{name:"캡처 화면"}).click();
    assert.equal(await shell.locator("dialog img").getAttribute("src"),published);
    await visibility.evaluate(input=>input.click());
    assert.equal(await shell.locator("dialog").count(),0);
    await preview.waitFor();
    assert.equal(await preview.getAttribute("src"),baseline);
    assert.doesNotMatch(await preview.getAttribute("alt"),/가장 뚜렷한 성향/);
    await assertSavedFile(baseline);
    const privateLink = await shared();
    assert.equal(privateLink.axes.length,0);
    assert.equal(privateLink.art,null);
    await shell.getByRole("button",{name:"캡처 화면"}).click();
    assert.equal(await shell.locator("dialog img").getAttribute("src"),baseline);
    await shell.getByRole("button",{name:"돌아가기"}).click();
    await page.locator('[data-fp="save"]').click();
    await page.goto("http://127.0.0.1:"+server.address().port+"/#pairs=card3~w4~_~pairs-1~speed+numbers~rluu~i:numbers-2~_~_");
    const received=page.locator(".rpx-received");
    assert.match(await received.locator(".rpx-public-quote").innerText(),/친구가 고른 답/);
    await received.getByRole("button",{name:"저장한 내 결과와 보기"}).click();
    const friends=page.locator(".rpx-friends");
    assert.equal(await friends.locator("table").count(),0);
    await friends.getByRole("button",{name:"우리 둘 비교하기"}).click();
    await friends.locator(".rpx-runner img").evaluateAll(imgs=>Promise.all(imgs.map(img=>img.decode())));
    assert.equal(await friends.locator("thead th").allTextContents().then(c=>c.join("/")),"나/친구");
    assert.equal(await friends.locator(".rpx-friend-table").evaluate(el=>el.scrollWidth<=el.clientWidth+2),true);
  } finally {
    await browser?.close();
    await new Promise(resolve => server.close(resolve));
  }
});
