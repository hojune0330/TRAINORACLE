(() => {
  "use strict";
  const model = window.RBPairsModel;
  const params = () => new URLSearchParams(location.search);
  function ownsRoute() {
    return params().get("edition") !== "athlete" && !params().has("legacy") &&
      !params().has("test") && !params().has("story") && !params().has("crew") &&
      !/^#(?:card|moment)=/.test(location.hash);
  }
  const extraById = new Map(model.extras.map(item => [item.id, item]));
  const itemById = new Map(model.items.map(item => [item.id, item]));
  // The concrete moment each preference can show below its general description.
  const sceneBySide = { distance:"distance-2", speed:"speed-1", numbers:"numbers-2", senses:"senses-1",
    familiar:"familiar-3", explore:"explore-1", plan:"plan-2", improvise:"improvise-3" };
  const journey = window.RBPairsJourney;
  const lapRevision = "questions-2";
  const preferencePages = model.axes.flatMap(axis => {
    const six = [1,2,3].flatMap(index => axis.sides.map(side => itemById.get(side.id + "-" + index)));
    return [six.slice(0,3), six.slice(3)];
  });
  const pages = [
    [extraById.get("learning")],
    ...preferencePages,
    ...["distanceLevel", "strength", "challenge", "goal", "motives", "eagerness"].map(id => [extraById.get(id)]),
  ];
  function draftPage(draft) {
    if (draft.lapRevision === lapRevision) return draft.page;
    if (draft.lapRevision === "first-lap-1" && draft.page < 9) return draft.page;
    if (draft.page >= 9) {
      // Earlier editions grouped several follow-up questions on one screen.
      const oldGroups = draft.lapRevision === "first-lap-1"
        ? [["distanceLevel","strength"], ["challenge","goal"], ["motives","eagerness"]]
        : [["distanceLevel","strength","challenge","goal"], ["motives","eagerness"]];
      const group = oldGroups[draft.page - 9];
      if (!group) return 0;
      const first = group.find(id => !Object.hasOwn(draft.answers || {}, id)) || group[0];
      return pages.findIndex(items => items[0].id === first);
    }
    if (draft.page === 0) return 0;
    // The previous edition interleaved the four pairs. Resume at the first
    // new pair page containing an item the runner had not yet reached.
    const oldOrder = [1,2,3].flatMap(n => model.axes.flatMap(axis => axis.sides.map(side => side.id+"-"+n)));
    const visited = new Set(oldOrder.slice(0, (draft.page-1)*3));
    return pages.findIndex((items,index) => index>0 && items.some(item => !visited.has(item.id)));
  }
  const escape = value => String(value ?? "").replace(/[&<>"']/g, ch =>
    ({"&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;"}[ch]));
  const asset = path => escape(window.RBScene.assetURL(path));
  const read = (type, key) => {
    try { return JSON.parse(window[type].getItem(key)); } catch { return null; }
  };
  const write = (type, key, value) => {
    try {
      if (value === null) window[type].removeItem(key);
      else window[type].setItem(key, JSON.stringify(value));
      return true;
    } catch { return false; }
  };
  const archivePrefix = "runbti." + model.version + ".saved.";
  const draftKey = "runbti." + model.version + ".draft";
  const legacyURL = new URL(location.href);
  legacyURL.searchParams.set("legacy", "archive");
  legacyURL.hash = "";
  function safeAnswers(raw) {
    const clean = {};
    for (const item of model.items) {
      const value = raw?.[item.id];
      if ([0, 1, 2, "unknown"].includes(value)) clean[item.id] = value;
    }
    for (const item of model.extras) {
      const allowed = item.options.filter(option => !option.sensitive);
      if (item.multiple) {
        const selected = allowed.filter(option => Array.isArray(raw?.[item.id]) && raw[item.id].includes(option.id));
        if (selected.length) clean[item.id] = selected.map(option => option.id);
      } else if (allowed.some(option => option.id === raw?.[item.id])) {
        clean[item.id] = raw[item.id];
      }
    }
    return clean;
  }
  function validRecord(record) {
    return record && record.version === model.version && typeof record.id === "string" &&
      /^[a-z0-9-]{1,80}$/.test(record.id) && typeof record.answers === "object" &&
      record.answers !== null && !Array.isArray(record.answers) &&
      typeof record.at === "string" && Number.isFinite(Date.parse(record.at));
  }
  function validPage(page) { return Number.isInteger(page) && page >= 0 && page < pages.length; }
  function records() {
    try {
      return Object.keys(localStorage).filter(key => key.startsWith(archivePrefix))
        .map(key => read("localStorage", key)).filter(validRecord)
        .sort((a, b) => b.at.localeCompare(a.at));
    } catch { return []; }
  }
  const dateLabel = at => new Intl.DateTimeFormat("ko-KR", {
    year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit",
  }).format(new Date(at));
  const newId = () => Array.from(crypto.getRandomValues(new Uint32Array(3)), n => n.toString(36)).join("-");
  function button(action, label, primary = false) {
    return '<button type="button" class="fp-button' + (primary ? ' fp-primary' : '') +
      '" data-fp="' + action + '">' + escape(label) + '</button>';
  }
  function start() {
    document.body.classList.add("fp-app");
    const main = document.querySelector("#main");
    const mast = document.querySelector("#mast");
    const foot = document.querySelector("#foot");
    const scene = window.RBScene;
    const extras = window.RBPairsExtras;
    let received = extras?.readShared() || null;
    let view = "", current = null, page = 0, storyState = {}, personalName = "";
    let selectedComparison = "", previousName = "", noticeTimer;
    const sessions = new Map(); // Per-tab history only. Raw private answers never enter history.state.
    let draftId = "";
    const restoredDraft = read("sessionStorage", draftKey);
    if (validRecord(restoredDraft) && validPage(restoredDraft.page)) {
      current = {...restoredDraft, answers:safeAnswers(restoredDraft.answers)};
      page = draftPage(restoredDraft);
      current.furthestPage = validPage(current.furthestPage) ? Math.max(page, current.furthestPage) : page;
      draftId = current.id;
    }
    function snapshot() {
      if (current) sessions.set(current.id,{current, page, storyState, personalName, previousName});
    }
    function restore(id) {
      const saved = sessions.get(id);
      if (!saved) return false;
      ({current,page,storyState,personalName,previousName} = saved);
      selectedComparison = "";
      return true;
    }
    function notify(message) {
      const toast = document.querySelector("#toast");
      toast.textContent = message;
      clearTimeout(noticeTimer);
      noticeTimer = setTimeout(() => { toast.textContent = ""; }, 2800);
    }
    function soundButton() {
      const enabled = window.RBLapSound?.enabled ?? scene.audio.enabled();
      const label = enabled ? "소리 끄기" : "소리 켜기";
      return '<button class="fp-text lap-nav-icon" data-fp="sound" title="'+label+'" aria-label="'+label+'" aria-pressed="' + enabled +
        '"><svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+
        '<path d="M3 10h4l5-4v12l-5-4H3z"/>'+(enabled?'<path d="M15 9c2 2 2 4 0 6m3-9c4 3 4 9 0 12"/>':'<path d="m16 10 5 5m0-5-5 5"/>')+'</svg></button>';
    }
    function frame(next, markup, focus = true) {
      view = next;
      const isQuiz = view === "quiz";
      window.RBLapSound?.scene(next === "quiz" || next === "result" ? next : "home");
      document.body.classList.toggle("fp-taking", isQuiz);
      mast.hidden = isQuiz;
      foot.hidden = isQuiz;
      mast.innerHTML = '<div class="fp-top"><button class="fp-brand" data-fp="home" aria-label="런비티아이 홈">' +
        '<i aria-hidden="true"></i>런비티아이</button><nav aria-label="메뉴">' +
        '<button class="fp-text" data-fp="archive">내 보관함</button>' + soundButton() + '</nav></div>';
      const serviceLink = /^https?:$/.test(location.protocol) && params().get("edition") === "train"
        ? '<a href="../?oracleV2=1">트레인오라클로 돌아가기</a>' : "";
      foot.innerHTML = '<div class="fp-bottom"><button class="fp-text" data-fp="home">테스트 홈</button>' + serviceLink + '</div>';
      main.innerHTML = markup;
      if (focus) {
        main.focus({preventScroll:true});
        window.scrollTo(0, 0);
      }
    }
    function remember(viewName, push = true) {
      const previous = history.state;
      const state = {fpView:viewName, fpId:current?.id || "", fpPage:page, lapRevision,
        wasQuiz:push && previous?.fpView === "quiz" && previous.fpId === current?.id && previous.fpPage === page-1};
      try { history[push ? "pushState" : "replaceState"](state, ""); } catch { /* Offline viewers may disable history. */ }
    }
    function saveDraft() {
      if (!current || current.finished) return;
      draftId = current.id;
      snapshot();
      write("sessionStorage", draftKey, {id:current.id, version:model.version, at:current.at, page, lapRevision,
        furthestPage:current.furthestPage, answers:safeAnswers(current.answers)});
    }
    function home(focus = true) {
      if (current?.id !== draftId && draftId) { snapshot(); restore(draftId); }
      const resume = current && !current.finished;
      const previews = ["explore", "distance", "senses", "speed", "plan"].map(key =>
        '<img alt="" width="70" height="70" src="' + asset("art/club-animal-" + key + ".webp") + '">').join("");
      frame("home", '<section class="fp-cover"><div class="fp-cover-copy">' +
        '<div class="fp-team" aria-hidden="true">' + previews + '</div>' +
        '<h1>달릴 때 나는 <br>어떤 러너일까?</h1>' +
        '<p class="lap-intro">나와 잘 맞는 달리기 스타일을 찾아봐요.</p>' +
        '<div class="fp-cover-actions">' +
        button(resume ? "resume" : "start", resume ? (page + 1) + "번째 화면부터 이어하기" : "내 러닝 성향 알아보기", true) +
        (resume ? button("restart", "처음부터 다시 하기") : "") + '</div>' +
        '<div class="fp-meta">' + pages.length + '단계, 총 ' + pages.flat().length + '문항 / 약 4분</div></div>' +
        '<figure><img width="1200" height="800" src="' + asset("art/club-anime-cover.webp") +
        '" fetchpriority="high" alt="현관에서 운동화 끈을 묶는 러너"></figure></section>', focus);
    }
    function begin() {
      snapshot();
      current = {version:model.version,id:newId(),at:new Date().toISOString(),answers:{},finished:false};
      page = 0;
      personalName = "";
      previousName = "";
      selectedComparison = "";
      storyState = {};
      remember("quiz");
      saveDraft();
      quiz(true);
      window.RBLapSound?.play("start");
    }
    function choices(item) {
      if (itemById.has(item.id)) {
        return model.labels.map((label, index) => ({id:index === 3 ? "unknown" : index, label}));
      }
      return item.options;
    }
    const noteLabels = {strength:"어떤 걸 자신 있어 해?", goal:"어떤 목표가 있어?", motives:"또 어떤 이유로 뛰어?"};
    function question(item, answers) {
      const multi = item.multiple === true;
      const rating = itemById.has(item.id);
      const options = choices(item);
      const selected = answers[item.id];
      return '<fieldset class="fp-question'+(multi?' fp-multiple':'')+'"><legend>' + escape(item.text) +
        (multi ? ' <small>여러 개 선택 가능</small>' : '') + '</legend>' +
        '<div class="fp-choices' + (rating ? ' fp-ratings' : '') + '">' +
        options.map(option => {
          const checked = (multi ? Array.isArray(selected) && selected.includes(option.id) : option.id === selected);
          return '<label class="fp-option"><input type="' + (multi ? 'checkbox' : 'radio') + '" name="' +
            item.id + '" value="' + escape(option.id) + '"' + (checked ? ' checked' : '') +
            '><span>'+escape(option.label)+'</span></label>';
        }).join("") + '</div>' + (noteLabels[item.id] ?
          '<label class="fp-other-note"' + ((multi ? selected?.includes("other") : selected === "other") ? '' : ' hidden') +
          '><span class="fp-sr">' + noteLabels[item.id] + ' 나만 볼 한 줄 (선택)</span><input type="text" maxlength="100" data-note="' + item.id +
          '" value="' + escape(current.notes?.[item.id] || "") + '" placeholder="나만 볼 한 줄 쓰기 (선택)" autocomplete="off"></label>' : '') + '</fieldset>';
    }
    function quiz(animate = false) {
      const items = pages[page];
      const isMatrix = Boolean(items[0].axisId);
      const layout = isMatrix ? "scale" : items[0].multiple ? "many" : "choices";
      const compactSet = !isMatrix && choices(items[0]).length <= 4;
      frame("quiz", '<section class="fp-quiz" data-page="' + (page + 1) + '" data-layout="' + layout +
        '"'+(compactSet ? ' data-short-set' : '')+'><div class="fp-quiz-head"><header class="fp-progress">' +
        '<button data-fp="previous" class="fp-text lap-nav-icon" aria-label="이전" title="이전"><svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 12H4m7-7-7 7 7 7"/></svg></button><h1 class="fp-sr">러닝 성향 테스트</h1>' +
        '<label for="lap-page-progress"><span class="fp-sr">검사 진행 </span>' + (page + 1) + '/' + pages.length + '단계</label>' +
        soundButton()+'</header>' +
        '<progress id="lap-page-progress" value="' + (page + 1) + '" max="' + pages.length +
        '" aria-valuetext="' + pages.length + '화면 중 ' + (page + 1) + '번째"></progress></div>' +
        '<div class="fp-quiz-stage"><div class="fp-stage-illustration" aria-hidden="true">' +
        (journey?.pageArt?.(page + 1, animate) || '') + '</div><div class="fp-quiz-form">' +
        (page === 1 ? '<p class="fp-guide">처음이라면 해 보고 싶은 정도로 골라요.</p>' : '') +
        '<div class="fp-question-set'+(isMatrix?' fp-scale-set':'')+'">'+
        items.map(item => question(item, current.answers)).join("") +
        '</div></div></div><div class="fp-quiz-foot">' + (current.finished && page < pages.length - 1 ? button("return-result", "결과로 돌아가기") : '') +
        button("next", page === pages.length - 1 ? "내 결과 보기" : "다음", true) +
        '</div></section>');
    }
    function setAnswer(input) {
      if (view !== "quiz" || !current) return;
      const item = pages[page].find(row => row.id === input.name);
      if (!item) return;
      const option = choices(item).find(row => String(row.id) === input.value);
      if (!option) return;
      if (item.multiple) {
        const id = option.id;
        const values = new Set(current.answers[item.id] || []);
        if (input.checked) {
          if (id === "unknown") values.clear();
          else values.delete("unknown");
          values.add(id);
        } else values.delete(id);
        current.answers[item.id] = [...values];
        for (const other of input.closest("fieldset").querySelectorAll('input[type="checkbox"]')) other.checked = values.has(other.value);
      } else current.answers[item.id] = option.id;
      const field = input.closest("fieldset").querySelector(".fp-other-note");
      if (field) {
        field.hidden = item.multiple ? !current.answers[item.id].includes("other") : option.id !== "other";
        if (field.hidden) {
          if (current.notes) delete current.notes[item.id];
          field.querySelector("input").value = "";
        }
      }
      if (input.checked) journey?.acknowledge?.(input.closest(".fp-quiz")?.querySelector(".fp-stage-illustration"));
      if (current.finished) snapshot(); else saveDraft();
    }
    function proof(ids, answers) {
      const list = ids.map(id => {
        const item = itemById.get(id);
        const value = answers[id];
        if (!item) return "";
        const label = answerLabel(value);
        return '<li><span>' + escape(item.text) + '</span><b>' + escape(label) + '</b></li>';
      }).join("");
      return '<ul class="fp-proof">' + list + '</ul>';
    }
    function ownAnswerLine(choice, answers, asTitle) {
      // Nickname evidence already comes in strength order; an open result can still have an individual like.
      const first = itemById.get(choice.evidence[0]) || model.items.find(item => answers[item.id] === 2);
      if (!first) return "";
      const scene = itemById.get(sceneBySide[first.sideId]);
      const claim = (scene && model.likedClaim(scene, answers)) || model.likedClaim(first, answers);
      const tag = asTitle ? "h1" : "p";
      return '<' + tag + ' class="fp-own-answer" data-fp-evidence="' + escape(claim.evidence[0].id) + '=2">' +
        '<small>내가 고른 답</small><span>' + escape(claim.text) + '</span></' + tag + '>';
    }
    function nameProof(result, choice, answers) {
      if (!choice.evidence.length) return "";
      return '<details class="fp-name-proof"><summary>이 캐릭터가 나온 이유</summary><p>' + escape(model.resultReason(result, answers, choice.key)) +
        '</p>' + proof(choice.evidence, answers) + '</details>';
    }
    const axisHeadings = {style:"거리와 속도", signals:"달리면서 확인하는 것", routes:"코스 고르기", planning:"계획 세우기"};
    function axisVerdict(axis) {
      if (axis.direction) return "‘" + model.activityLabels[axis.direction] + "’를 더 좋아해요";
      if (axis.state === "both") return "둘 다 좋아해요";
      if (axis.state === "neither") return "둘 다 별로 끌리지 않아요";
      if (axis.state === "insufficient") return "아직 비교할 답이 적어요";
      return axis.sides.every(side => side.count === side.sum && !side.likes && !side.lows)
        ? "양쪽 모두 ‘그저 그래’를 골랐어요" : "더 좋아하는 쪽이 뚜렷하지 않아요";
    }
    function answerLabel(value) {
      if (value === "unknown") return model.labels[3];
      return model.labels[value] ?? "건너뜀";
    }
    function sideChart(side, answers) {
      const items = model.items.filter(item => item.sideId === side.id);
      const id = "fp-answer-" + side.id;
      const unknown = items.filter(item => answers[item.id] === "unknown").length;
      const counts = [
        ["좋아", side.likes], ["그저 그래", side.count - side.likes - side.lows], ["안 끌려", side.lows],
        ["모르겠어", unknown], ["건너뜀", items.length - side.count - unknown]
      ];
      if (!side.count) {
        const note = counts.slice(3).filter(([, count]) => count).map(([word, count]) => word + " " + count + "개").join(" · ");
        return '<details class="fp-unrated-side"><summary>' + escape(model.activityLabels[side.id]) + '<small>' + note +
          '</small></summary>' + proof(items.map(item => item.id), answers) + '</details>';
      }
      const segments = items.map((item, i) => {
        const value = answers[item.id];
        const word = answerLabel(value);
        return '<button type="button" class="fp-answer-cell" data-fp-question="' + item.id + '" data-rating="' +
          (value ?? 'skip') + '" aria-expanded="false" aria-controls="' + id + '" aria-label="' +
          escape((i + 1) + '번째 질문, ' + word + ', 질문 보기') + '"><span>' + escape(word) + '</span></button>';
      }).join("");
      return '<div class="fp-chart-side" role="group" aria-labelledby="' + id + '-label"><div class="fp-chart-side-head">' +
        '<b id="' + id + '-label">' + escape(model.activityLabels[side.id]) + '</b><span>‘좋아’ ' + side.likes + '/' + items.length + '</span></div>' +
        '<div class="fp-like-track" aria-hidden="true"><i style="--fp-liked:' + ((side.likes / items.length) * 100) + '%"></i></div>' +
        '<span class="fp-chart-sr">' + counts.map(([word, count]) => word + " " + count + "개").join(", ") + '</span>' +
        '<div class="fp-answer-bar">' + segments + '</div><div id="' + id + '" class="fp-cell-detail" aria-live="polite"></div></div>';
    }
    function axisPanel(axis, answers) {
      if (axis.sides.every(side => !side.count)) {
        const questions = model.items.filter(item => item.axisId === axis.id);
        const unknown = questions.filter(item => answers[item.id] === "unknown").length;
        return '<section class="fp-axis fp-axis-empty" data-pair="' + axis.id + '" data-pair-state="insufficient"><h3>' +
          axisHeadings[axis.id] + '</h3><details><summary>' + (unknown ? '모르겠어 ' + unknown + '개' : '') +
          (unknown && unknown < questions.length ? ' · ' : '') + (unknown < questions.length ? '건너뜀 ' + (questions.length - unknown) + '개' : '') +
          '</summary>' + proof(questions.map(item => item.id), answers) + '</details></section>';
      }
      return '<section class="fp-axis" data-pair="' + axis.id + '" data-pair-state="' + axis.state + '"><h3>' +
        axisHeadings[axis.id] + '</h3><p class="fp-axis-verdict">' + escape(axisVerdict(axis)) + '</p>' +
        axis.sides.map(side => sideChart(side, answers)).join("") + '</section>';
    }
    function openChartAnswer(event) {
      const button = event.target.closest("[data-fp-question]");
      if (!button) return;
      const side = button.closest(".fp-chart-side");
      const heading = side.querySelector(".fp-cell-detail");
      const open = button.getAttribute("aria-expanded") === "false";
      side.querySelectorAll(".fp-answer-cell").forEach(cell => cell.setAttribute("aria-expanded", String(open && cell === button)));
      const item = itemById.get(button.dataset.fpQuestion);
      heading.textContent = open ? item.text + "　" + answerLabel(current.answers[item.id]) : "";
    }
    const factTitles = {strength:"자신 있는 것", goal:"다음 목표", learning:"배우고 싶은 방식",
      motives:"요즘 뛰는 이유", eagerness:"달릴 날을 기다리는 마음", distanceLevel:"쉬지 않고 뛰어 본 거리", challenge:"힘들어지는 구간"};
    function factLabel(id, answers, notes = {}) {
      const item = extraById.get(id);
      const values = Array.isArray(answers[id]) ? answers[id] : [answers[id]];
      const picked = item.options.filter(option => values.includes(option.id) && option.id !== "unknown");
      return picked.map(option => {
        if (option.id !== "other") return option.label;
        const note = typeof notes[id] === "string" ? notes[id].trim() : "";
        return note;
      }).filter(Boolean).join(" · ");
    }
    function fact(id, answers, notes) {
      const label = factLabel(id, answers, notes);
      return label ? '<div class="fp-fact" data-fp-evidence="' + id + '"><dt>' + factTitles[id] + '</dt><dd>' + escape(label) + '</dd></div>' : "";
    }
    function strengthAndGoal(answers, notes) {
      const strength = {endurance:"오래 달리는 건", speed:"속도를 내는 건", steady:"고른 페이스로 뛰는 건", consistency:"꾸준히 나가는 건"}[answers.strength];
      const goal = {distance:"더 멀리 뛰어 보고 싶어.", speed:"속도를 내 보고 싶어.", consistency:"꾸준히 뛰고 싶어.",
        finish:"대회를 완주하고 싶어.", technique:"뛰는 자세를 익히고 싶어."}[answers.goal];
      if (strength && goal) {
        const next = answers.strength === "speed" && answers.goal === "speed" ? " 다음 목표로도 속도 내기를 골랐어." : " 다음엔 " + goal;
        return '<div class="fp-fact fp-personal-reading" data-fp-evidence="strength=' + escape(answers.strength) + ' goal=' +
          escape(answers.goal) + '"><dt>자신 있는 것과 다음 목표</dt><dd>' + strength + ' 자신 있어.' + next + '</dd></div>';
      }
      return fact("strength", answers, notes) + fact("goal", answers, notes);
    }
    function compareBlock(result) {
      const previous = records().filter(row => row.id !== current.id && row.at < current.at);
      if (!previous.length) return "";
      const earlier = previous.find(row => row.id === selectedComparison);
      const then = earlier && model.evaluate(earlier.answers);
      const changes = earlier ? model.items.filter(item => earlier.answers[item.id] !== current.answers[item.id]) : [];
      return '<section class="fp-section"><h2>지난 답과 나란히 보기</h2><label class="fp-select-label">비교할 날짜 ' +
        '<select data-fp-change="compare"><option value="">날짜 선택</option>' + previous.map(row =>
          '<option value="' + escape(row.id) + '"' + (row === earlier ? ' selected' : '') + '>' +
          escape(dateLabel(row.at)) + '</option>').join("") + '</select></label>' +
        (then ? '<table class="fp-compare fp-history"><caption class="fp-chart-sr">지난 답과 이번 답 비교</caption><thead><tr><th scope="col">주제</th><th scope="col">지난 답</th><th scope="col">이번 답</th></tr></thead><tbody>' +
          result.axes.map((axis, i) => '<tr><th scope="row">' + axisHeadings[axis.id] + '</th><td>' +
            escape(axisVerdict(then.axes[i])) + '</td><td>' + escape(axisVerdict(axis)) + '</td></tr>').join("") +
          ["strength","goal","learning"].map(id => {
            const before = factLabel(id, earlier.answers, earlier.notes), now = factLabel(id, current.answers, current.notes);
            return before && now ? '<tr><th scope="row">' + factTitles[id] + '</th><td>' + escape(before) + '</td><td>' + escape(now) + '</td></tr>' : '';
          }).join("") + '</tbody></table>' + (changes.length ? '<details class="fp-history-changes"><summary>달라진 답 ' +
            changes.length + '개 보기</summary><ul class="fp-proof">' + changes.map(item => '<li><span>' + escape(item.text) +
            '</span><b>' + escape(answerLabel(earlier.answers[item.id])) + ' → ' + escape(answerLabel(current.answers[item.id])) +
            '</b></li>').join("") + '</ul></details>' : '') : '') + '</section>';
    }
    const drawnMaps = new Set();
    function resultView(focus = true) {
      const answers = current.answers;
      const result = model.evaluate(answers);
      const canonical = model.choiceFor(result, personalName);
      personalName = canonical.key;
      const character = model.characters[canonical.key];
      const ownLine = ownAnswerLine(canonical, answers, !character);
      const mainFacts = strengthAndGoal(answers, current.notes) + fact("learning", answers, current.notes);
      const otherFacts = ["motives","eagerness","distanceLevel","challenge"].map(id=>fact(id,answers,current.notes)).join("");
      const markedUnknown = model.items.filter(item => answers[item.id] === "unknown");
      const hasInput = result.anyAnswered || markedUnknown.length > 0 || model.extras.some(item =>
        item.multiple ? Array.isArray(answers[item.id]) && answers[item.id].length > 0 : Boolean(answers[item.id]));
      const bothLiked = !character && result.axes.some(axis => axis.state === "both");
      const reading = character?.reading || (hasInput && (!ownLine || bothLiked) ? model.resultReason(result, answers, canonical.key) : "");
      const head = '<section class="fp-result-top"><div class="fp-result-copy">' +
        (character ? '<p class="fp-eyebrow">내 러닝 캐릭터</p>' : '') +
        (character ? '<h1>' + escape(canonical.name) + '</h1>' : ownLine || '<h1>' +
          (hasInput ? '이번에 고른 답' : '아직 고른 답이 없어요') + '</h1>') +
        (reading ? '<p class="fp-reading">'+escape(reading)+'</p>' : '') + (character ? ownLine : '') +
        (mainFacts ? '<dl class="fp-facts lap-finish-facts">'+mainFacts+'</dl>' : '') +
        (journey?.changeNote(previousName,canonical,result) || '') +
        (character ? nameProof(result, canonical, answers) :
          (ownLine ? '<details class="fp-name-proof"><summary>내 결과에 캐릭터가 없는 이유</summary><p>멀리 달리기와 빠르게 달리기처럼 두 가지를 따로 물어요. 같은 방식에 ‘좋아’를 두 번 이상 고르고 다른 방식보다 뚜렷하게 좋아할 때 캐릭터가 정해져요.</p></details>' : '') +
          button("edit", hasInput ? "내 답 다시 보기" : "답 고르기")) +
        '</div>'+(character ? '<figure class="fp-runner" data-result-art></figure>' : '')+'</section>';
      const nameChoice = result.choices.length > 1 ? '<section class="fp-section"><label class="fp-select-label">내 카드에 쓸 별명 ' +
        '<select data-fp-change="name">' + result.choices.map(choice => '<option value="' + escape(choice.key) + '"' +
          (choice.key === personalName ? ' selected' : '') + '>' + escape(choice.name) + '</option>').join("") +
        '</select></label><p>여기서 고른 별명은 내 결과와 저장할 이미지에 담겨요. 친구에게 보낼 링크에는 기본 별명 ‘' +
        escape(result.defaultName) + '’이 담겨요.</p></section>' : '';
      frame("result", head +
        (result.anyAnswered ? '<section class="fp-section fp-answer-map" aria-labelledby="fp-map-heading"><h2 id="fp-map-heading">한눈에 보는 내 러닝</h2>' +
          '<p class="fp-map-guide">막대는 세 질문 중 ‘좋아’를 고른 횟수예요. 아래 칸을 누르면 어떤 질문이었는지 볼 수 있어요.</p><div class="fp-axis-list">' +
          result.axes.map(axis => axisPanel(axis, answers)).join("") + '</div></section>' : markedUnknown.length ?
          '<details class="fp-section"><summary>‘모르겠어’를 고른 질문 ' + markedUnknown.length + '개</summary>' +
          proof(markedUnknown.map(item => item.id), answers) + '</details>' : '') +
        (otherFacts ? '<section class="fp-section"><h2>요즘 나의 러닝</h2><dl class="fp-facts">'+otherFacts+'</dl></section>' : '') +
        nameChoice + '<div data-character-gallery></div><div id="fp-extras"></div><div id="fp-profile"></div>' +
        '<section class="fp-section fp-save"><h2>이번 답 보관하기</h2><p>이 기기에서 지난 답과 다시 비교할 수 있어요. 민감한 답은 보관하지 않아요.</p>' +
        '<div class="fp-actions">' + button("save", "내 보관함에 저장", true) +
        button("archive", "내 보관함") + button("edit", "내 답 다시 보기") + '</div></section>' +
        compareBlock(result), focus);
      const map = main.querySelector(".fp-answer-map");
      if (map) {
        map.addEventListener("click", openChartAnswer);
        if (!drawnMaps.has(current.id)) {
          drawnMaps.add(current.id);
          map.classList.add("fp-map-arrival");
        }
      }
      if (character) window.RBPairArt.mount(main.querySelector("[data-result-art]"), window.RBPairArt.select(result,canonical.key));
      if (window.RBPairArt.gallery) main.querySelector("[data-character-gallery]").append(window.RBPairArt.gallery());
      const featureHost = main.querySelector("#fp-extras");
      extras?.mount(featureHost, {result, answers, selectedName:canonical.name, storyState, shared:received,
        onStoryChange: next => { if (next && typeof next === "object") storyState = next; }});
      const shareCard = featureHost.querySelector(".rpx-card-shell");
      if (shareCard) main.querySelector(".fp-result-top").after(shareCard);
      const projection = {};
      for (const id of ["learning","distanceLevel","strength","goal"]) if (answers[id]) projection[id] = answers[id];
      window.RBPairsProfile?.mount(main.querySelector("#fp-profile"), result, projection, current.at,
        () => extras?.profilePreferences?.(storyState) || {});
    }
    function saveResult() {
      const result = model.evaluate(current.answers);
      const choice = model.choiceFor(result, personalName);
      const entry = {id:current.id, version:model.version, at:current.at, answers:safeAnswers(current.answers),
        stories:extras?.archiveStories?.(storyState) || {}, personalKey:choice.key, personalName:choice.name};
      if (write("localStorage", archivePrefix + entry.id, entry)) notify("이번 답을 이 기기에 보관했어요.");
      else notify("이 브라우저에서는 보관할 수 없어요. 카드를 이미지로 저장해 주세요.");
    }
    function archive() {
      const entries = records();
      frame("archive", '<section class="fp-section fp-library"><h1>내 러너 보관함</h1>' +
        (entries.length ? '<ul>' + entries.map(row => '<li><button data-fp="open" data-id="' + escape(row.id) +
          '"><small>' + escape(dateLabel(row.at)) + '</small><b>' + escape(model.choiceFor(model.evaluate(row.answers),row.personalKey || row.personalName).name) +
          '</b></button><button class="fp-text" data-fp="remove" data-id="' + escape(row.id) +
          '" aria-label="' + escape(dateLabel(row.at)) + ' 답 지우기">지우기</button></li>').join("") + '</ul>' :
          '<p>아직 보관한 답이 없어요. 결과에서 ‘내 보관함에 저장’을 누르면 여기에 남아요.</p>') +
        '<a class="fp-legacy" href="' + escape(legacyURL.href) + '">이전 버전 보관함 열기 ↗</a></section>');
      if (extras?.collectionView) main.querySelector(".fp-library").append(extras.collectionView());
    }
    function openSaved(id) {
      const record = read("localStorage", archivePrefix + id);
      if (!validRecord(record)) { archive(); return; }
      snapshot();
      current = {...record, answers:safeAnswers(record.answers), finished:true};
      personalName = record.personalKey || record.personalName || "";
      previousName = "";
      selectedComparison = "";
      storyState = extras?.archiveStories?.(record.stories) || {};
      resultView();
    }
    function nextPage() {
      if (page === pages.length - 1) {
        if (!current.finished) {
          current.finished = true;
          current.at = new Date().toISOString();
          draftId = "";
          write("sessionStorage", draftKey, null);
        }
        snapshot();
        remember("result"); resultView(); window.RBLapSound?.play("finish");
      } else {
        const furthest = validPage(current.furthestPage) ? Math.max(page, current.furthestPage) : page;
        page++;
        current.furthestPage = Math.max(furthest, page);
        saveDraft(); remember("quiz"); quiz(!current.finished && page > furthest);
        window.RBLapSound?.play("step");
      }
    }
    function click(event) {
      const target = event.target.closest("[data-fp]");
      if (!target) return;
      switch (target.dataset.fp) {
        case "home": remember("home"); home(); break;
        case "sound":
          if (window.RBLapSound) window.RBLapSound.toggle();
          else scene.audio.set(!scene.audio.enabled());
          target.outerHTML = soundButton();
          (view==="quiz"?main:mast).querySelector('[data-fp="sound"]')?.focus({preventScroll:true});
          break;
        case "start": begin(); break;
        case "restart":
          if (window.confirm("이어서 하던 답을 지우고 처음부터 다시 할까요?")) begin();
          break;
        case "resume": remember("quiz"); quiz(); break;
        case "previous":
          if (page > 0 && history.state?.wasQuiz) { history.back(); }
          else if (page > 0) { page--; saveDraft(); remember("quiz",false); quiz(); }
          else if (current?.finished) { remember("result",false); resultView(); }
          else { remember("home",false); home(); }
          break;
        case "next": nextPage(); break;
        case "edit":
          previousName = personalName; page = 0; snapshot(); remember("quiz"); quiz(); break;
        case "return-result": snapshot(); remember("result"); resultView(); break;
        case "save": saveResult(); break;
        case "archive": remember("archive"); archive(); break;
        case "open": openSaved(target.dataset.id); if (view === "result") remember("result"); break;
        case "remove":
          if (window.confirm("이 기기에 보관한 이 답을 지울까요?")) {
            if (write("localStorage", archivePrefix + target.dataset.id, null)) archive();
            else notify("보관한 답을 지우지 못했어요.");
          }
          break;
      }
    }
    const changed = event => {
      const el = event.target;
      if (el.matches(".fp-option input")) setAnswer(el);
      else if (el.dataset.fpChange === "name") {
        previousName = ""; personalName = el.value; resultView(false);
        main.querySelector('[data-fp-change="name"]')?.focus({preventScroll:true});
      } else if (el.dataset.fpChange === "compare") {
        selectedComparison = el.value; resultView(false);
        main.querySelector('[data-fp-change="compare"]')?.focus({preventScroll:true});
      }
    };
    document.addEventListener("click", click);
    window.addEventListener("rb-lap-audio",()=>{
      const active=document.activeElement;
      for (const control of document.querySelectorAll('[data-fp="sound"]')) {
        const hadFocus=control===active;
        const parent=control.parentElement;
        control.outerHTML=soundButton();
        if (hadFocus) parent.querySelector('[data-fp="sound"]').focus({preventScroll:true});
      }
      notify("소리를 켤 수 없어요. 무음으로 계속할 수 있어요.");
    });
    main.addEventListener("input", event => {
      const id = event.target.dataset.note;
      if (view !== "quiz" || !Object.hasOwn(noteLabels, id) || !current || event.target.closest("label")?.hidden) return;
      current.notes ??= {};
      current.notes[id] = event.target.value.trim().slice(0, 100);
    });
    main.addEventListener("change", changed);
    window.addEventListener("rb-pairs-start", begin);
    function initial(focus = false) {
      if (extras && (received || location.hash.startsWith("#pairs="))) {
        frame("received", '<section id="fp-received" class="fp-section"></section>', focus);
        const saved=received ? records() : [];
        extras.mountReceived(main.firstElementChild, received, saved.length ? {
          options:saved.map(entry=>[entry.id,dateLabel(entry.at)+" · "+
            model.choiceFor(model.evaluate(entry.answers),entry.personalKey || entry.personalName).name]),
          open(id) {
            openSaved(id);
            if (view!=="result") return;
            remember("result");
            const panel=main.querySelector(".rpx-friends");
            if (panel) { panel.tabIndex=-1; panel.focus(); }
          }
        } : null);
      } else home(focus);
    }
    window.addEventListener("popstate", event => {
      const state = event.state || {};
      if (!ownsRoute()) { location.reload(); return; }
      if (current && state.fpId && state.fpId !== current.id) { snapshot(); restore(state.fpId); }
      if (state.fpView === "archive") { archive(); return; }
      if (state.fpView === "quiz" && current?.id === state.fpId && validPage(state.fpPage)) {
        page = draftPage({page:state.fpPage,lapRevision:state.lapRevision || "first-lap-1",answers:current.answers});
        saveDraft(); quiz(); return;
      }
      if (state.fpView === "result") {
        if (current?.id === state.fpId && current.finished) { resultView(); return; }
        if (validRecord(read("localStorage", archivePrefix + state.fpId))) { openSaved(state.fpId); return; }
      }
      if (state.fpView === "home") home(); else initial(true);
    });
    window.addEventListener("hashchange", () => {
      if (!ownsRoute()) { location.reload(); return; }
      received = extras?.readShared() || null;
      initial(true);
    });
    initial();
  }
  window.RBPairsUI = {ownsRoute, start};
})();
