// Test visible input area, after browser toolbars, in CSS pixels. Pass the HTML file for offline QA.
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium, expect, webkit } from "@playwright/test";

const input = process.argv[2] ? pathToFileURL(resolve(process.argv[2])) : new URL("../public/run-bti/index.html", import.meta.url);
const screenshots = process.env.RUN_BTI_SCREENSHOTS;
const browser = process.env.RUN_BTI_BROWSER === "webkit" ? await webkit.launch() :
  await chromium.launch({ channel: process.env.RUN_BTI_BROWSER_CHANNEL || "chrome" });
try {
  async function assertFocusedControlFits(control, context) {
    // WebKit commits visual scrolling asynchronously after keyboard focus and zoom.
    await control.evaluate(el=>el.scrollIntoView({block:"center",behavior:"instant"}));
    await expect.poll(() => control.evaluate(el => {
      const rect = el.getBoundingClientRect();
      return el.contains(document.activeElement) && rect.top >= -1 && rect.bottom <= innerHeight+1;
    }), {message:context}).toBe(true);
  }
  async function assertChoicesFit(page, context) {
    const problems = await page.evaluate(() => {
      const issues = [];
      if (scrollY !== 0 || document.documentElement.scrollWidth > innerWidth ||
          document.documentElement.scrollHeight > innerHeight + 1) issues.push("page needs scrolling");
      const viewportHeight = window.visualViewport?.height || innerHeight;
      for (const element of document.querySelectorAll(".fp-question .fp-option,.fp-other-note:not([hidden]) input,.fp-quiz [data-fp]")) {
        const rect = element.getBoundingClientRect();
        const center = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
        if (rect.top < 0 || rect.bottom > viewportHeight + 1 || rect.left < 0 || rect.right > innerWidth + 1 ||
            rect.width < 43.9 || rect.height < 43.9 || !element.contains(center)) {
          issues.push([element.textContent || element.title, rect.x,rect.y,rect.width,rect.height].join(" "));
        }
      }
      return issues;
    });
    assert.deepEqual(problems, [], context);
  }
  async function assertComposition(page, width, height, number) {
    await page.locator(".rb-quiz-scene.rb-scene-ready").waitFor();
    const result = await page.evaluate(async () => {
      const box = selector => {
        const element = document.querySelector(selector);
        const r = element.getBoundingClientRect();
        return {x:r.x,y:r.y,width:r.width,height:r.height,bottom:r.bottom,right:r.right};
      };
      const quiz = document.querySelector(".fp-quiz");
      const picture = new Image();
      picture.src = quiz.querySelector(".rb-scene-picture").getAttribute("href");
      await picture.decode();
      const progress = quiz.querySelector('label[for="lap-page-progress"]');
      const region = document.createRange();
      region.selectNodeContents(progress.lastChild);
      const digits = region.getBoundingClientRect();
      const illustration = box(".fp-stage-illustration");
      const counterCovered = digits.right > illustration.x && digits.left < illustration.right &&
        digits.bottom > illustration.y && digits.top < illustration.bottom;
      return {
        layout:quiz.dataset.layout, counterCovered, scene:box(".rb-quiz-scene"), bird:box(".rb-bird-hop use"),
        loaded:picture.naturalWidth > 0 && (!window.RBAssets || picture.src.startsWith("data:")),
        form:box(".fp-question-set"), next:box('[data-fp="next"]'),
        animated:quiz.querySelector(".rb-quiz-scene").getAnimations({subtree:true}).length,
      };
    });
    const tag = width + "×" + height + " / screen " + number;
    assert.ok(["scale","choices","many"].includes(result.layout), tag + " identifies its layout");
    assert.ok(result.loaded, tag + " loads the painted character from this edition");
    assert.equal(result.counterCovered, false, tag + " leaves all progress digits visible");
    const {bird,scene,form,next} = result;
    assert.ok(scene.width >= 80 && scene.height >= 50 && bird.width >= 40 && bird.height >= 40,
      tag + " keeps the painted character recognizable even in compact layouts");
    assert.ok(scene.x >= 0 && scene.right <= width+1 && scene.y >= 0 && scene.bottom <= height+1, tag + " keeps the illustration in view");
    assert.equal(result.animated, 0, tag + " respects reduced motion");
    if (height >= 780) {
      assert.ok(bird.width >= 64 && bird.height >= 64, tag + " gives the character readable space");
      const middle = (form.y + form.bottom) / (2 * height);
      assert.ok(middle >= 0.32 && middle <= 0.80, tag + " balances questions in the visible screen");
      assert.ok(next.bottom >= height * 0.80, tag + " keeps navigation within reach");
    }
  }
  for (const [width,height] of [[320,480],[360,540],[393,625],[390,844],[430,932],[1280,800]]) {
    const small = await browser.newPage({viewport:{width,height},reducedMotion:"reduce"});
    await small.goto(input.href);
    assert.ok(await small.locator('[data-fp="start"]').evaluate(el=>el.getBoundingClientRect().bottom<=innerHeight+1),"start fits "+width+"×"+height);
    await small.locator('[data-fp="start"]').click();
    let count=0;
    while (await small.locator('[data-fp="next"]').count()) {
      assert.ok(++count<=31);
      await assertChoicesFit(small, width+"×"+height+" / screen "+count);
      await assertComposition(small, width, height, count);
      const other = small.locator(".fp-option").filter({has:small.locator('input[value="other"]')});
      if (await other.count()) {
        await other.click();
        await assertChoicesFit(small, width+"×"+height+" / free text "+count);
        await assertComposition(small, width, height, count);
        if (width===320 && await small.locator('[data-note="motives"]:visible').count()) {
          // With large type and a keyboard-sized viewport the page must reflow naturally.
          await small.setViewportSize({width,height:280});
          const enlarged=await small.addStyleTag({content:"html {font-size:200% !important}"});
          const note=small.locator('[data-note="motives"]');
          await note.fill("친구랑 산책할 겸 나가고 싶어");
          await assertFocusedControlFits(note,"the keyboard leaves the active text input reachable");
          assert.equal(await small.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
          const next = small.locator('[data-fp="next"]');
          await next.focus();
          await assertFocusedControlFits(next,"the keyboard leaves the next button reachable");
          await enlarged.evaluate(el=>el.remove());
          await small.setViewportSize({width,height});
        }
      }
      if (width === 320) {
        const enlarged = await small.addStyleTag({content:"html {font-size:200% !important}"});
        assert.ok(await small.evaluate(()=>document.documentElement.scrollWidth <= innerWidth),
          "large text reflows without horizontal scrolling on page " + count);
        for (const field of await small.locator(".fp-question").all()) {
          const last = field.locator("input:is([type=radio],[type=checkbox])").last();
          await last.focus();
          const label = last.locator("..");
          await assertFocusedControlFits(label,"keyboard focus can reach each group with large text on page "+count);
        }
        await enlarged.evaluate(el=>el.remove());
        await small.evaluate(()=>scrollTo(0,0));
      }
      await small.locator('[data-fp="next"]').click();
    }
    assert.equal(count,15);
    console.log(JSON.stringify({width,height,screens:count,allOptionsAndNavigationInView:true}));
    await small.close();
  }
  // Observe the animation immediately after input. Both keyboard and pointer should get
  // the same gesture, and the page must remain interactive before the animation ends.
  const motion = await browser.newPage({viewport:{width:390,height:844},reducedMotion:"no-preference"});
  await motion.goto(input.href);
  await motion.locator('[data-fp="start"]').click();
  await motion.locator('[data-fp="next"]').focus();
  await motion.keyboard.press("Enter");
  const scene = motion.locator(".rb-quiz-scene.rb-scene-ready");
  await scene.waitFor();
  const arrival = await scene.evaluate(el => el.getAnimations({subtree:true}).map(animation => animation.effect.getTiming()));
  assert.ok(arrival.some(({duration,iterations}) => duration >= 300 && iterations === 1), "first visit has a perceptible one-shot entrance");
  await scene.evaluate(el => Promise.all(el.getAnimations({subtree:true}).map(animation=>animation.finished)));
  const geometry = await scene.boundingBox();
  let gesture;
  for (const value of ["2","0","unknown"]) {
    const option = motion.locator(".fp-question").first().locator('input[value="'+value+'"]');
    if (value === "2") {
      await option.focus();
      await motion.keyboard.press("Space");
    } else {
      await option.locator("..").click();
    }
    assert.ok(await option.isChecked(), "answer can be selected during the illustration");
    const feedback = await scene.locator(".rb-bird-response").evaluate(el => el.getAnimations()
      .filter(animation=>animation.playState === "running")
      .map(({effect})=>({timing:effect.getTiming(),frames:effect.getKeyframes().map(frame=>frame.transform)})));
    assert.ok(feedback.some(({timing})=>timing.duration >= 160 && timing.iterations === 1), value+" receives brief visible feedback");
    if (gesture) assert.deepEqual(feedback, gesture, "all answers get the same movement");
    else gesture = feedback;
    if (value === "2") {
      const phases = await scene.evaluate(el => {
        const animation = el.querySelector(".rb-bird-response").getAnimations()[0];
        const positions = () => [...el.querySelectorAll("use")].map(part => {
          const r = part.getBoundingClientRect();
          return [r.x,r.y,r.width,r.height];
        });
        animation.pause();
        animation.currentTime = 0;
        const rest = positions();
        animation.currentTime = animation.effect.getTiming().duration * .45;
        const peak = positions();
        animation.play();
        return {rest,peak};
      });
      assert.deepEqual(phases.peak[0],phases.rest[0],"the track prop stays planted");
      assert.ok(phases.peak[1].some((value,i)=> Math.abs(value-phases.rest[1][i]) >= 1),
        "the painted character visibly moves in response to a keyboard choice");
    }
    await scene.evaluate(el => Promise.all(el.getAnimations({subtree:true}).map(animation=>animation.finished)));
    assert.deepEqual(await scene.boundingBox(),geometry,"the response gesture preserves the page layout");
  }
  await motion.emulateMedia({reducedMotion:"reduce"});
  await motion.locator(".fp-question").first().locator('input[value="1"]').locator("..").click();
  assert.equal(await scene.evaluate(el=>el.getAnimations({subtree:true}).length), 0, "reduced motion also suppresses response gestures");
  await motion.close();
  const page = await browser.newPage({ viewport: { width: 360, height: 800 }, reducedMotion: "reduce" });
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.addInitScript(() => {
    window.notesStarted = 0;
    if (!window.OscillatorNode) return;
    const start = OscillatorNode.prototype.start;
    OscillatorNode.prototype.start = function (...args) {
      window.notesStarted++;
      return start.apply(this, args);
    };
  });
  if (screenshots) await mkdir(screenshots, {recursive:true});
  async function capture(name) {
    if (!screenshots) return;
    await page.screenshot({path:join(screenshots, name + ".png"), animations:"disabled"});
  }
  async function readScreen() {
    return page.evaluate(() => {
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      const words = [];
      while (walker.nextNode()) {
        const node = walker.currentNode, parent = node.parentElement;
        if (!parent || parent.closest("script,style,noscript,[aria-hidden=true],.fp-sr")) continue;
        const closed = parent.closest("details:not([open])");
        if (closed && !closed.querySelector(":scope > summary")?.contains(parent)) continue;
        const word = node.textContent.replace(/\s+/g, " ").trim();
        if (!word) continue;
        const range = document.createRange();
        range.selectNodeContents(node);
        if (range.getBoundingClientRect().width > 1) words.push(word);
      }
      return words.join(" ");
    });
  }
  await page.goto(input.href);
  await page.locator('[data-fp="start"]').waitFor();
  const cover=page.locator(".fp-cover figure img");
  assert.equal(await cover.evaluate(img=>img.getAttribute("src")===window.RBScene.assetURL("art/club-anime-cover.webp")),true);
  assert.equal(await cover.getAttribute("alt"),"현관에서 운동화 끈을 묶는 러너");
  await cover.evaluate(img=>img.decode());
  await capture("01-home");
  let chars = [...await readScreen()].length, taps = 0, screens = 0;
  await page.locator('[data-fp="start"]').click();
  taps++;
  const requested = {strength:"endurance", goal:"speed"};
  while (await page.locator('[data-fp="next"]').count()) {
    assert.ok(++screens < 20);
    assert.equal(await page.locator(".lap-mate, img[src*='/mini-']").count(), 0);
    await assertChoicesFit(page, "360×800 / screen "+screens);
    chars += [...await readScreen()].length;
    if (screens === 2) {
      await capture("02-choices");
    }
    for (const field of await page.locator(".fp-question").all()) {
      const first = field.locator("input:is([type=radio],[type=checkbox])").first();
      const name = await first.getAttribute("name");
      const side = name.split("-")[0];
      const value = requested[name] || (name.includes("-") ? (["distance","numbers"].includes(side) ? "2" : "0") : await first.inputValue());
      await field.locator("label").filter({has:page.locator('input[value="' + value + '"]')}).click();
      taps++;
    }
    await page.locator('[data-fp="next"]').click();
    taps++;
  }
  assert.equal(screens,15);
  await page.locator(".fp-result-top").waitFor();
  assert.match(await page.locator(".fp-result-top").innerText(), /황제펭귄/);
  const facts = await page.locator(".lap-finish-facts").innerText();
  assert.match(facts, /오래 달리는 건 자신 있어\. 다음엔 속도를 내 보고 싶어/);
  const portrait = page.locator(".fp-result-top img.rb-original-portrait");
  assert.equal(await portrait.evaluate(img=>img.getAttribute("src")===window.RBScene.assetURL("art/club-animal-distance-numbers.webp")),true);
  await portrait.evaluate(img=>img.decode());
  await capture("03-result");
  await page.setViewportSize({width:320,height:480});
  const map = page.locator(".fp-answer-map");
  const distance = map.locator('[data-fp-question="distance-2"]');
  await distance.focus();
  await page.keyboard.press("Enter");
  assert.match(await map.locator("#fp-answer-distance").innerText(), /한 바퀴 더/);
  assert.equal(await distance.getAttribute("aria-expanded"),"true");
  assert.ok(await map.locator(".fp-answer-cell").evaluateAll(buttons=>buttons.every(button=>{
    const rect=button.getBoundingClientRect();
    return rect.width>=44 && rect.height>=44;
  })));
  assert.equal(await map.locator(".fp-like-track i").first().evaluate(el=>getComputedStyle(el).animationName),"none");
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await capture("03a-chart-answer");
  await page.keyboard.press("Enter");
  await page.setViewportSize({width:360,height:800});
  const decoded = await page.evaluate(async () => {
    const keys = Object.keys(window.RBPairsModel.characters);
    const files = keys.map(key => "art/club-animal-" + key.replace("+","-") + ".webp");
    await Promise.all(files.map(async path => {
      const img = new Image();
      img.src = window.RBScene.assetURL(path);
      await img.decode();
      if (img.naturalWidth < 320 || img.naturalHeight < 320) throw new Error(path);
      if (window.RBAssets && !img.src.startsWith("data:")) throw new Error("External image in offline file: " + path);
    }));
    return files.length;
  });
  assert.equal(decoded, 32);
  const sound = page.locator('#mast [data-fp="sound"]');
  assert.equal(await page.evaluate(() => window.notesStarted), 0);
  const hasAudio = await page.evaluate(() => Boolean(window.AudioContext || window.webkitAudioContext));
  if (browser.browserType().name() === "chromium") assert.ok(hasAudio);
  await sound.click();
  if (hasAudio) {
    await page.waitForFunction(() => window.notesStarted > 0 && window.RBLapSound.enabled);
    await sound.click();
  }
  assert.equal(await sound.getAttribute("aria-pressed"), "false");
  const muted = await page.evaluate(() => {
    const before = window.notesStarted;
    window.RBLapSound.play("finish");
    return before === window.notesStarted && !window.RBLapSound.enabled;
  });
  assert.equal(muted, true);
  assert.deepEqual(errors, []);
  const estimate = Math.ceil(chars / 500 * 60 + taps);
  console.log(JSON.stringify({width:360,height:800,screens,characters:chars,taps,mandatoryAnimationWait:0,estimatedSeconds:estimate}));
  assert.ok(estimate <= 240, "required reading and taps should fit the four-minute budget");
} finally {
  await browser.close();
}
