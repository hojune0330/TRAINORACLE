# AGENTS.md — AI 작업자 필수 규칙

Calendar/card UI addendum 2026-10-14: use `design-toss-card-ui` as the interaction/design baseline
when available, with `lean-delivery` for scoped delivery and `ui-ux-pro-max` as supplemental guidance.
Read the actual skill body, not only its title; disclose unavailable references. Apply
`docs/UX_UI_VISUAL_STANDARD.md` §8.8 alongside existing approved tokens and data/safety/storage contracts.
Do not turn calendars into forced input wizards or claim a shared CSS update verifies every screen.

Design handoff added 2026-09-10: [design_handoff_plan_beta_extension/README.md](design_handoff_plan_beta_extension/README.md). After reading PRODUCT_NORTH_STAR.md, consult this package and its Handoff Risk Review for related design work. Imported implementation claims and proposals must be checked against current code and approved contracts; uploading this package does not approve or complete implementation.

> **이 파일은 이 저장소에서 일하는 모든 AI 작업자가 작업 시작 전에 읽는다.**
> 사람 작업자에게도 그대로 적용된다.

```yaml
문서지위: AI_작업자_진입점
상위문서: PRODUCT_NORTH_STAR.md   # 충돌 시 North Star가 이긴다
```

---

## 0. 30초 요약 — 이것만은 반드시

1. **[`PRODUCT_NORTH_STAR.md`](./PRODUCT_NORTH_STAR.md)를 먼저 읽는다.** 예외 없다.
2. **훈련·페이스·강도·기록·계획·안전에 손대면, 코드를 열기 전에 §2 표에서
   해당 스펙 문서를 찾아 읽는다.** 이건 권고가 아니라 차단 조건이다.
3. **모르면 멈추고 오너에게 묻는다.** 훈련 도메인 숫자를 작업자가 정하지 않는다.
4. **"CI 초록색"을 "검증됨"으로 읽지 않는다.** §8의 검사 수치는 2026-08-06
   시점의 관측이다. 현재 파일과 실행 로그로 해당 규칙의 실제 검증 범위를 확인한다.
5. **여러 작업자와 함께 작업하거나 커밋·병합·배포하기 전에
   [저장소 최신 상태·협업 안내](./reports/operations/REPOSITORY_FRESHNESS_POLICY.md)를 읽는다.**
   §6의 기본 main 규칙, 별도 승인된 PR 예외, 기존 변경 보존과 현재 배포 경계를
   함께 확인한다. 예전 폴더 이름·PR 상태·배포 SHA를 현재 상태로 재사용하지 않는다.

---

## 1. 왜 이 파일이 존재하는가

당시 조사에서 문서가 코드의 두 배가 넘었다(277 : 128, 현재 수치 아님). 그 문서들은 참고
자료가 아니라 **하드코딩된 규칙**이다. README와 North Star가 그렇게 못
박아 뒀다.

> "이 문서들은 하드코딩이다. 코드가 아직 안 쓰였을 뿐, 규칙 자체는 이미
> 정해진 것이다." — `PRODUCT_NORTH_STAR.md` §2

그런데 실제로는 **스펙 문서를 읽지 않고 훈련 관련 코드에 손대는 일이
반복됐다.** North Star §6에 "작업 전에 관련 스펙 문서를 연다"가 이미 적혀
있었지만, 6단계 중 3번째 줄에 묻혀 있어서 놓치기 쉬웠다.

그래서 이 파일을 만들었다. **어느 모듈이 어느 스펙 문서에 묶여 있는지
찾아보는 표**(§2)가 핵심이다. "관련 스펙 문서를 읽어라"는 말만으로는
부족하다. **어느 문서인지 알려줘야 실제로 읽는다.**

---

## 2. 🔴 모듈 → 스펙 문서 라우팅 표 (훈련 영역)

**아래 파일 중 하나라도 열거나 수정하거나 테스트를 쓴다면, 오른쪽 문서를
먼저 읽는다.**

| 코드 | 반드시 먼저 읽을 스펙 | 상태 |
|---|---|---|
| `intensity-summary.ts`, `intensity-assessment.ts` | [`specs/active/SESSION_INTENSITY_ASSESSMENT_SPEC.md`](./specs/active/SESSION_INTENSITY_ASSESSMENT_SPEC.md) | ✅ 활성 |
| `athlete-record-display.ts`, `athlete-records.ts` | [`WORK_ORDER_P1_ATHLETE_RECORDS.md`](./WORK_ORDER_P1_ATHLETE_RECORDS.md) (작업지시·구속력 있음), [`specs/active/ATHLETE_PROFILE_SPEC.md`](./specs/active/ATHLETE_PROFILE_SPEC.md) | ⚠️ 초안 |
| `pace-target-evidence.ts`, `pace-target-plan.ts`, `plan-candidate-prescription.ts` | [`specs/active/TEMPLATE_LIBRARY_SPEC.md` §16A](./specs/active/TEMPLATE_LIBRARY_SPEC.md#16a-2026-08-24-beta-runtime-allowlist), [`specs/reconstruct/TRAINING_SESSION_PRESCRIPTION_CONTRACT.md`](./specs/reconstruct/TRAINING_SESSION_PRESCRIPTION_CONTRACT.md), [`TRAINING_PLAN_CURRENT_SCOPE.md`](./TRAINING_PLAN_CURRENT_SCOPE.md) | 제한적 채택: 현재 allowlist만. P3 지시서와 최초 결정 브리핑은 역사적 맥락 |
| `plan-beta-*.ts`, `plan-proposals.ts`, `plan-session-schema.ts`, `PlanBeta.tsx` | [`TRAINING_PLAN_CURRENT_SCOPE.md`](./TRAINING_PLAN_CURRENT_SCOPE.md)의 최신 범위·채택 계약부터 대조한 뒤 [`specs/active/PLAN_GENERATOR_SPEC.md`](./specs/active/PLAN_GENERATOR_SPEC.md) | 전체 생성기 스펙은 초안. METHOD_DECISION은 과거 방향이며 최신 제한 채택을 막는 근거가 아님 |
| `all-workout-*`, `catalog-session-binding.ts`, `catalog-method-selection.ts` | [`전체 계산·연결 계약`](./specs/reconstruct/ALL_WORKOUT_CALCULATION_AND_BINDING_CONTRACT.md) | 명시된 구성·조건만 채택; 카탈로그 수는 모든 사용자에게 가능한 방법 수가 아님 |
| `multi-event-pace-*`, 동일 종목 RP 연결 | [`7종목 페이스 참고 계약`](./specs/reconstruct/MULTI_EVENT_PACE_REFERENCE_CONTRACT.md), [`동일 종목 RP 계약`](./specs/reconstruct/SAME_EVENT_RACE_PACE_BINDING_CONTRACT.md) | 실제 기록·명시적 목표를 분리; 교차 종목 예측 채택 아님 |
| `goal-training-program.ts`, `goal-program-calendar.ts` | [`10km 3마이크로사이클 계약`](./specs/reconstruct/GOAL_THREE_MICROCYCLE_PROGRAM_CONTRACT.md) | 5개 목표·28.5일 한정; 목표 달성 보장·자동 증량 아님 |
| `catalog-cycle-successor.ts`, `plan-cycle-response.ts` | [`주기 응답·적응 계약 §14`](./specs/reconstruct/PLAN_CYCLE_RESPONSE_AND_ADAPTATION_CONTRACT.md#14-owner-directed-detailed-successor-preview-2026-10-01) | 수행 기록 반영. 2026-12-25부터 새 감량 제안은 꺼짐(§14.14); 문서 전체 활성화 아님 |
| `third-main.ts`, `recent-training.ts`, `long-run.ts`, `long-run-plan.ts` | [`주기 응답·적응 계약 §14.15, §14.16`](./specs/reconstruct/PLAN_CYCLE_RESPONSE_AND_ADAPTATION_CONTRACT.md#1415-본운동-3번은-석-달-넘게-그만큼-해-온-사람에게만-2026-12-25-로컬-구현) | 선수가 직접 고른 경우만. 상한이지 목표가 아님 |
| `objective-fatigue-evidence.ts`, `fatigue-vector.ts` | [`specs/reconstruct/OBJECTIVE_FATIGUE_EVIDENCE_CONTRACT.md`](./specs/reconstruct/OBJECTIVE_FATIGUE_EVIDENCE_CONTRACT.md) | ⚠️ 비런타임 초안 |
| 위험신호·안전 게이트 관련 무엇이든 | [`specs/active/RULE_SPEC_D1_D9.md`](./specs/active/RULE_SPEC_D1_D9.md) | 🟡 업로드 준비 |
| `private-memo-vault.ts`, `journal-observation.ts` 등 일지 원문 | [`specs/reconstruct/NOTE_SAFETY_SIGNAL_AND_REVIEW_STATE_CONTRACT.md`](./specs/reconstruct/NOTE_SAFETY_SIGNAL_AND_REVIEW_STATE_CONTRACT.md), [`FORMATION_PRIVACY_GOVERNANCE_DECISION.md`](./FORMATION_PRIVACY_GOVERNANCE_DECISION.md) | ⚠️ 검토 대기 |
| `field-provenance.ts`, `safe-export.ts` | [`DATA_PROVENANCE_RUNTIME_ADOPTION_DECISION.md`](./DATA_PROVENANCE_RUNTIME_ADOPTION_DECISION.md) | ✅ 결정 완료 |
| `aggregates.ts`, `weekly-distance.ts`, `trend-analysis.ts` | [`specs/reconstruct/METRIC_ALGORITHM_CONTRACT.md`](./specs/reconstruct/METRIC_ALGORITHM_CONTRACT.md), [`specs/reconstruct/ANALYSIS_AND_VISUALIZATION_DATA_CONTRACT.md`](./specs/reconstruct/ANALYSIS_AND_VISUALIZATION_DATA_CONTRACT.md) | ⚠️ 초안 |
| 세션 분류 | [`specs/active/SESSION_CLASSIFIER_SPEC.md`](./specs/active/SESSION_CLASSIFIER_SPEC.md) | 🟡 업로드 준비 |
| 템플릿 | [`specs/active/TEMPLATE_LIBRARY_SPEC.md`](./specs/active/TEMPLATE_LIBRARY_SPEC.md) | ⚠️ 상태 표기 없음 |
| `decoration-collections.ts`, `decoration-collection-docs.ts`, `public/collections/`, `public/legal/open-source.html` | [`docs/handoff/decoration-collections.md`](./docs/handoff/decoration-collections.md) — 컬렉션 추가/종료 절차, 획득 경로, 문서 자동 생성(`npm run collection-docs`), e2e 의존 문자열 | ✅ 활성 |
| 화면·CSS·차트·아이콘·꾸미기 등 **모든 UI 작업** | [`docs/UX_UI_VISUAL_STANDARD.md`](./docs/UX_UI_VISUAL_STANDARD.md) — 토큰·색·차트·생성 아이콘·꾸미기 합격 기준과 §8 검수 체크리스트 | ✅ 구속력 있음 |

### 🔴 `specs/active/` 폴더에 있다고 활성 계약이 아니다

**폴더 이름을 믿지 말고 문서 첫머리 YAML의 `status`를 직접 확인한다.**
실측(2026-08-05): `specs/active/` 9개 중 `ACTIVE_IMPLEMENTATION_CONTRACT`는
**단 1개**(`SESSION_INTENSITY_ASSESSMENT_SPEC.md`)뿐이다. 나머지는
`DRAFT_FOR_REVIEW`, `READY_FOR_UPLOAD`이거나 상태 표기가 아예 없다.

```bash
grep -m1 "^status:" specs/active/<파일>.md
```

| status 값 | 이 문서를 근거로 코드를 바꿔도 되는가 |
|---|---|
| `ACTIVE_IMPLEMENTATION_CONTRACT` | **가능.** 구현이 이 계약을 지켜야 한다 |
| `READY_FOR_UPLOAD` / 표기 없음 | **현재 동작 파악용으로만.** 바꾸려면 오너 확인 |
| `DRAFT_FOR_REVIEW`, `DRAFT_NON_RUNTIME_CONTRACT`, `QUALIFIED_REVIEW_PENDING` | 미채택 조항은 **불가**. 별도 정확한 채택 결정이 있는 좁은 범위만 그 결정을 따른다. `canonical_promotion_allowed: false`는 문서 정본 승격 금지이며 별도 런타임 채택의 존재 여부와 구분한다 |

**초안의 지위와 별도 채택된 조항의 실행 범위를 구분한다.** 문서 전체가 초안이어도
명시적인 오너 채택·정확한 템플릿 정체성·런타임 허용 목록이 있는 좁은 범위는
그 채택을 따른다. 다른 조항이나 신규 용량까지 승인되었다고 확대하지 않는다.
현재 계획 범위는 [`TRAINING_PLAN_CURRENT_SCOPE.md`](./TRAINING_PLAN_CURRENT_SCOPE.md)를 읽는다.

**미채택 초안을 근거로 런타임 동작을 바꾸지 않는다.** 초안과 현재 구현이 다르면
그건 버그가 아니라 **미결정 사항**이다. 고치지 말고 차이를 보고한다.
초안에 적힌 값을 확정 규칙으로 착각하는 것은 North Star §5 사례 5와
같은 종류의 실수다.

표에 없는 훈련 관련 파일을 만졌다면:

```bash
# 1) 색인에서 찾는다
grep -rn "<개념어>" TRAINORACLE_SPEC_INDEX.md DOCUMENT_MAP.md
# 2) 스펙 본문에서 찾는다
grep -rln "<함수명|상수명>" specs/ *.md
```

**찾지 못했으면 "스펙이 없다"고 결론 내리지 말고 그 사실을 보고한다.**
North Star §5 사례 3이 정확히 그 실수다 — 이미 있는 걸 없다고 판단한 것.

---

## 3. 스펙 문서를 읽을 때의 규칙

- **이름만 보고 추측하지 않는다.** 금지 규칙은 본문을 열어 *정확히 무엇을*
  막는지 확인한다. (North Star §5 사례 2: `GOAL_ANCHOR_FORBIDDEN`을 넓게
  오해한 실제 사고)
- **"문서에 값이 있다" ≠ "코드가 그 값을 읽을 수 있다."** 연결 작업 전에
  실제로 넣어서 돌려 본다. (사례 5: 카탈로그 30개 중 0개 통과)
- **스펙이 테스트 표를 이미 적어 놨으면 그 표를 그대로 테스트로 옮긴다.**
  예: `WORK_ORDER_P1_ATHLETE_RECORDS.md` §7.2는 `today = 2026-07-27` 기준
  기대값 표를 갖고 있다. 새로 지어내지 않는다.
- **스펙과 코드가 다르면 임의로 어느 쪽에 맞추지 않는다.** 차이를 보고한다.

---

## 4. 절대 넘지 않는 선 (North Star §3 요약 — 원문이 우선)

```yaml
몸상태_이상시: 계획_생성_차단
일지_원문_서버전송: North_Star_3_1의_승인된_계정보관경로만_예외
일지_원문_모델컨텍스트: 금지
60m미만_스프린트_페이스환산: 금지
종목간_환산: 오너승인_없이_금지
오래된기록: 침묵하고_계산하지_말_것_반드시_명시
미검토_템플릿: 활성화_금지
실패시_동작: 항상_안전한_쪽으로_폴백
  범용_피로점수: 금지               # SESSION_INTENSITY_ASSESSMENT_SPEC
```

2026-10-06 오너 승인 예외: 통증 확인 체크 후 일반 계획안의 **읽기 전용 미리보기**는
가능하다. `PRODUCT_NORTH_STAR.md` §3.2를 따른다. 실행 가능한 처방·활성화·동기화·
수행 연결·내보내기 차단은 그대로이며, 체크를 D9 해제로 사용하지 않는다.

**폴백 원칙: 실패하면 덜 보여준다.** 못 보여주는 건 불편이지만, 잘못
보여주면 부상이다.

---

## 5. 테스트를 쓸 때 — 공허한 테스트 금지

이 저장소는 **실패를 실제로 감지하는지 증명되지 않은 테스트를 신뢰하지 않는다.**
배포·접근 제어·저장·훈련 안전 경계는 결함 주입 또는 동등한 실패 입력/대조군으로
관문이 닫히는지 검증한다. 동일 위험 경계의 증거가 유효하면 재사용하며, 단순 문구·
운영 메모 수정까지 매번 전체 mutation/브라우저 검사를 반복하지 않는다.

```bash
# 1) 테스트를 쓴다
# 2) 대상 코드에 일부러 결함을 넣는다
# 3) 그 테스트가 "이름으로" 실패하는지 확인한다  ← 개수 비교로는 부족
# 4) 코드를 되돌린다
git diff -- <이번 결함 주입 대상 파일>  # 주입한 결함만 제거됐는지 확인; 기존 변경 보존
```

**결함을 넣어도 통과하는 테스트는 공허하다. 고치는 게 아니라 지운다.**

실패 개수는 증거가 아니다. 실패 *이름*을 비교한다:

```bash
npx vitest run 2>&1 | sed 's/\x1b\[[0-9;]*m//g' \
  | grep -E "^ FAIL" | sed 's/^ FAIL  //' | sort -u > /tmp/mine.txt
comm -13 /tmp/base-names.txt /tmp/mine.txt   # 비어 있어야 내 탓이 아니다
```

### 도구 자체가 거짓말하는 경우 — `npx tsc` 금지

`impl/`에 `node_modules`가 없는 상태에서 `npx tsc --noEmit`을 돌리면 npm이
레지스트리에서 **TypeScript와 무관한 `tsc@2.0.4` 패키지**를 받아 실행하고
**exit 0을 준다.** 이걸 "타입체크 통과"로 읽으면 타입 방어가 전부 사라진 것을
못 본다. 2026-08-05에 실제로 이 함정에 빠져 "impl 테스트 9건이 헛돈다"는
잘못된 판정을 냈다.

```bash
# ✗ 하지 않는다
cd impl && npx tsc --noEmit

# ✓ 둘 중 하나로 한다
cd impl && npm ci && npm run typecheck
cd impl && ./node_modules/.bin/tsc --noEmit
```

**검증 도구가 통과를 줬을 때, 그 도구가 진짜인지 먼저 의심한다.**
너무 빨리 끝났거나 오류가 하나도 없으면 도구가 실행되지 않은 쪽을 먼저 본다.

또한 `npm test`는 **UTC와 KST 두 번** 돈다(`vitest.config.kst.ts`).
`new Date(iso)`는 UTC로, `new Date(y, m-1, d)`는 로컬로 파싱된다 — 이
차이는 UTC와 KST 양쪽에서 값 비교로는 안 잡힌다. 날짜 함수 테스트는
`getHours() === 0`처럼 **로컬 자정에 있는지를 직접 단언한다.**

---

## 6. 커밋·공개 규칙

- **브랜치를 새로 파지 않는다. `main`에서 작업하고 바로 커밋·푸시한다.**
  샌드박스는 리셋되면 휘발된다. 푸시 안 한 것은 잃은 것이다.
- 병렬 작업의 통합 담당·파일 소유권, 별도 승인된 브랜치/PR 흐름과 배포 전 확인은
  [기존 협업·최신 상태 정책](./reports/operations/REPOSITORY_FRESHNESS_POLICY.md)을 따른다.
  이 연결은 새 브랜치 전략이나 운영 공개 승인을 만들지 않는다. 문서 공유만 하는
  작업과 앱 배포를 구분하고, 다른 작업자의 미커밋 변경을 함께 커밋하지 않는다.
- 보고는 **한국어**로 한다.
- `.github/workflows/` 수정 가능 여부는 현재 연결의 권한으로 확인한다. 과거의
  권한 부족을 상시 금지로 취급하거나, 이를 우회하려고 앱 스크립트로 숨기지 않는다.
  승인된 CI 개선은 workflow와 관문 회귀검사를 함께 수정한다.
- 개발·검사·게시의 현재 운영 방식은 [배포 작업 안내](./docs/delivery/README.md)를
  따른다. 기존 승인 범위는 재질문하지 않고 이어가되 새 기능 공개·정책 변경·
  데이터 삭제·권한 확대는 별도 결정으로 구분한다.
- 2026-10-16 오너 승인: 이미 전부 통과한 PR과 병합 결과의 전체 트리가 같으면
  main 전체 검사를 반복하지 않는다. 배포 안내의 증거 재사용 절차를 따른다.
  같은 결과를 재사용했다고 명시하며, 취소·생략을 새 검사 통과로 바꾸지 않는다.

---

## 7. 판단이 서지 않을 때

**멈추고 오너에게 묻는다.** 훈련 도메인 판단(종목, 환산 모델, 미성년 정책,
기록 유효기간)은 작업자가 정하지 않는다. 임의로 정한 숫자는 근거 없는 훈련
처방이 되고, 그건 선수에게 위험하다.

2027-01-02 오너 기준: 훈련 기본값은 보편적으로 인정받는 좋은 연구를 따른다. 적용 방법과
확인한 근거는 [훈련 기본값 기준](./docs/implementation/TRAINING_EVIDENCE_DEFAULTS.md)을 먼저 읽는다.
연구가 없거나 엇갈리는 값은 아래처럼 남긴다.

모르면 `판단보류`로 남기고 올린다. 그게 정답이다.

**변호하면서 "괜찮은 것 같다"고 스스로 승인하지 않는다.**

### 슬롯별 강도 배치는 이미 정해져 있다

고강도(QUALITY) 세션의 오전·오후 배치는 오너가 2026-08-06에 결정했다.
**오전 고정은 금지다.** 훈련 코드를 만지기 전에 반드시 읽는다:

- [`OWNER_DECISION_SESSION_SLOT_INTENSITY_2026_08_06.md`](OWNER_DECISION_SESSION_SLOT_INTENSITY_2026_08_06.md)

`specs/reconstruct/DOUBLE_SESSION_BETA_SAFETY_CONTRACT.md`는 이 결정을 반영해
**v0.2로 개정되었다 (2026-08-06).** v0.1의 `DSB-INV-002`(PM은 회복 전용)와
`DSB-INV-003`(같은 날 quality 짝 금지)은 **은퇴했고 새 규칙으로 대체되었다.**
원문은 그 문서 §10 변경 이력에만 역사 기록으로 남아 있다.
**은퇴한 v0.1 문장을 근거로 오후 고강도를 다시 막지 않는다.**

지금 유효한 것:

- `DSB-INV-002` — 두 번째 세션은 REST/EASY/QUALITY 모두 가능. 기본 권장은
  휴식 또는 가벼운 훈련이지만 **강제가 아니다**(OD-SLOT-7).
- `DSB-INV-003` — 같은 날 QUALITY는 **기본 1회**. 2회는 사용자가 직접 지정한
  경우에만, 그리고 `DSB-INV-009`를 만족할 때만.
- `DSB-INV-009` (신설, OD-SLOT-8) — 하루 2회 고강도 같은 특별한 날은 **화면에서
  그 사실을 알려주고, 사용자가 검토·수정할 수 있는 흐름이 있을 때만** 허용된다.
  2026-10-22 대조: 미래 훈련의 직접 수정·날짜 교환·수행 편차 재계획 경로는 있다
  (`active-plan-edit-policy.ts`, `execution-replan-policy.ts`). 이 기능만으로
  같은 날 QUALITY 2회의 특별 검토 흐름이 충족된 것은 아니다. 해당 범위의
  명시적 승인·구현 확인 전까지 같은 날 QUALITY 2회는 **열지 않는다.**
- 그대로 유효: `DSB-INV-001`(명시 동의), `DSB-INV-004`(하루 2세션 상한),
  `DSB-INV-006`, `DSB-INV-007`(보충 금지), `DSB-INV-008`(RPE 전용).

⚠️ `DSB-INV-*`는 **어떤 CI 검증기·테스트도 확인하지 않는다.** 문서와 코드가
조용히 어긋날 수 있으니 실제 동작은 `app/src/domain/plan-beta-schema.ts`의
`planBetaStateSchema` superRefine과 `impl/src/plan-generator/session-builder.ts`를
직접 읽어 확인한다.

## 8. 🔴 기계 검증의 사각지대를 먼저 알아라

**"CI가 초록색이다"를 "검증됐다"로 읽지 마라.** 2026-08-06 실측:

| 사실 | 실측값 | 뜻 |
|---|---|---|
| `specs/test-packages/` 검증기 | 55개 | |
| 그중 CI가 실제로 부르는 것 | **14개** | 41개는 **고아** — 지금 통과하는지조차 미확인 |
| `DSB-INV-*` 규칙의 기계 검증 | **0건** | 하루 두 번 훈련 계약 전체가 문서에만 있다 |
| 문서가 참조하는 유니크 경로 | 실측 약 **12% 해석 실패** (스코프 의존: d9dc=802/95 · b91=791/89) | "이 파일을 읽어라"를 따를 수 없는 지시가 있다 |
| `specs/` 문서의 `status:` 값 | **11종**(reconstruct+active 2폴더), 18개 문서는 status 없음 · 스코프 전체(D-05)로는 18종 | 통제 어휘가 없어 기계가 승인 여부를 알 수 없다 |
| 문서 식별자 규약 | `spec_id`(19) 와 `doc_id`(12) **공존** | 어느 쪽이 규약인지 정의 문서 미발견 |

2026-09-02 정합성 확인: 위 표는 과거 감사 기록이며 현재 부재의 증거가 아니다.
현재 AM/PM 생성·저장과 상세 처방 관련 테스트가 존재한다. 이것을 전체
`DSB-INV-*` 조항의 직접 검증 완료와 동일시하지도 않는다. 최신 경계는
[`DOUBLE_SESSION_BETA_SAFETY_CONTRACT.md`](specs/reconstruct/DOUBLE_SESSION_BETA_SAFETY_CONTRACT.md)
§4의 별도 채택 상세 템플릿 예외와
[`현재 구현 감사`](reports/review/SPEC_TO_IMPLEMENTATION_GAP_AUDIT_2026-09-02.md)를 읽는다.
기본 RPE 처방 원칙을 이유로 이미 채택된 네 상세 템플릿을 다시 막지 않으며,
반대로 AM/PM 슬롯만으로 새 MAIN·추가 QUALITY 권한을 만들지 않는다.

**따라서 스펙 문서의 규칙을 근거로 코드를 짤 때는, 그 규칙이 기계로 강제되는지
직접 확인해야 한다.** 확인 방법과 전체 조사 지시는
[`WORK_ORDER_DEEPSEEK_SPEC_WIDE_AUDIT.md`](WORK_ORDER_DEEPSEEK_SPEC_WIDE_AUDIT.md)에 있다.
그 지시서의 **§5 함정표(T-1~T-18)는 실제로 선행 작업자가 밟은 함정 모음**이므로
훈련 코드나 스펙을 만지기 전에 읽으면 같은 실수를 피할 수 있다.

특히 그중 3개는 **테스트가 통과하는데도 아무것도 검증하지 않게 만드는** 함정이다:

- `npx tsc`는 `impl/node_modules` 없이 실행하면 `tsc@2.0.4`를 내려받아 **에러 없이
  0으로 종료한다.** 반드시 `./node_modules/.bin/tsc --noEmit` (§5의 T-1)
- 세션 필드는 `day`이지 `sessionDay`가 아니다. 잘못 읽으면 `undefined`가 되고
  **집계가 쓰레기인데 테스트는 통과한다** (T-5)
- 모든 케이스가 "거부 기대"인 관문 테스트는 스키마가 전부 거부하도록 망가져도
  통과한다. **반드시 통과해야 하는 대조군 1건을 넣어라** (T-10, §5 참조)

---

**이 제품은 사람의 훈련과 몸을 다룬다. 깊고 진중하게 작업한다.**
