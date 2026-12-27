# PLAN_CYCLE_RESPONSE_AND_ADAPTATION_CONTRACT.md

```yaml
doc_id: PLAN_CYCLE_RESPONSE_AND_ADAPTATION_CONTRACT
spec_id: TO-PLAN-CYCLE-RESPONSE-001
title: TrainOracle Repeated Cycle Response And Adaptation Contract
version: 1.4
round: RT2_CORE_EVIDENCE_INTEGRITY
status: DRAFT_FOR_REVIEW
owner: TrainOracle Product Owner
open_issues_total: 3
canonical_blocking_count: 1
executed_tests_total: 0
canonical_promotion_allowed: false
final_marker_required: DRAFT_COMPLETE_AT_END
```

## 1. Purpose

This draft connects completed plan sessions to the next plan-candidate review without
turning journal history into an automatic progression formula. It supplements, and
does not redefine, `TRAINING_PLAN_FORMATION_AND_ADAPTATION_SPEC.md`.

## 2. Accepted Inputs

Only a structured post-session entry may contribute when its immutable
`plannedSessionLink` matches the active candidate and session identity, or the exact
unchanged same-cycle original allowed by section 13. The first
runtime version uses only an explicitly entered RPE and the stored planned RPE range.
Quick capture is eligible under this same rule only when it stores one exact RPE with
`EXPLICIT` provenance and the immutable planned-session link. A quick RPE band, missing
RPE, generic quick entry, or device-derived effort remains excluded.

The following are excluded: raw diary or memo text, including the existence of a
private memo; pain or symptom clauses; entries without a matching planned-session
link; missing, imported, derived, or legacy-missing RPE provenance; elapsed time
alone; completion marks alone; and unlinked activities.

### 2.1 Current-Plan Evidence Binding (2026-09-02)

The owner approved the core/spec correction and bounded implementation track on
2026-09-02. This adds no training dose, template, scientific threshold, or automatic
adaptation authority. The existing comparison rule is applied to trustworthy inputs:

- Recompute the complete planned-session identity from the stored active plan,
  generation version, start date, session content, day and AM/PM slot. A matching
  candidate label or day alone is insufficient. Validate the stored link itself.
  For section 13 recovery, retain this original identity and expose a separately
  recomputed current occurrence reference only after exact chain validation.
- A journal date different from the selected planned date is not silently aligned.
  Keep it as an excluded mismatch pending an explicit rescheduling contract.
- Duplicate copies of one structured result count once. Conflicting copies of the
  same journal ID, or multiple distinct journals for one occurrence, do not become
  repeated evidence. Compare structured fields only, never memo content/existence.
- RESTED/SKIPPED results and explicit MODIFIED/NOT_APPLICABLE execution relations
  cannot claim effort comparable to the original session. PARTIAL/LIGHT_ACTIVITY
  remain observed results, not evidence that the complete prescription was followed.
- A PACE_TARGET session has no adopted planned RPE range. Its exact entered RPE may
  be shown as an observation, but cannot be compared to an invented RPE target.
- Preserve per-occurrence evidence and explicit exclusion reasons. A complete
  classifier, physiological response model and historical ledger remain separate.

## 3. Descriptive Result

The evaluator may return `NO_LINKED_RESULTS`, `ONE_SIGNAL`, `REPEATED_MATCH`,
`REPEATED_HIGHER_EFFORT`, `MIXED_SIGNAL`, or `NO_COMPARABLE_RESULTS`. These states describe the available
linked evidence. They are not recovery, fitness, injury-risk, or efficacy diagnoses.

`ONE_SIGNAL` means exactly one comparable RPE, not zero. `NO_COMPARABLE_RESULTS`
means linked records exist but no eligible comparison exists. Below-range RPE is
counted separately, never as missing or a reason for automatic progression. The
screen must not call observations from different sessions "the same training".

## 4. Next-Candidate Boundary

- Missing or one-off evidence never increases intensity, volume, or frequency.
- Repeated in-range RPE may support maintaining the current candidate or reviewing a separately approved method variation.
- Repeated above-range RPE may offer the existing approved lower-volume sibling or human review. It may not lower a safety disposition or rewrite the active plan.
- A result alone never creates a higher-volume sibling.
- PB/SB and explicit-request transitions remain governed by the existing adaptation registry. Intensity, volume, and frequency are never increased together.
- A method-variation button must not promise a new method when the same-scope
  accepted catalogue contains only one. In-range observations may offer maintenance;
  adding a genuinely different method still requires its own exact adoption.
- Journal review itself does not submit a proposal. The athlete must explicitly
  request the existing approved lower-volume sibling and pass current safety and
  acceptance gates. Preserve the active plan and its detailed MAIN unchanged.

## 5. User Explanation

The screen must show the linked sample count, the observed relation to the planned
RPE range, what remains unknown, and the fact that the result did not read private
text. A missing sample must be described as missing, not as zero or successful
completion.

## 6. Verification

Required tests cover no linked results, repeated explicit in-range results, repeated
above-range results, mismatched links, missing provenance, and private-memo
zero-signal behavior. Runtime test output remains separate from this document.
Also test zero comparable RPE, stale plan versions, content/date tampering, exact
duplicate and conflicting inputs, AM/PM separation, non-performed/modified sessions,
detailed-pace observations without a planned RPE, and below-range accounting.

## 7. Open Issues

| Issue | Canonical blocker | Status | Required evidence |
| --- | --- | --- | --- |
| `OI-PCR-METHOD-VARIATION-001` | YES | OPEN | At least two accepted same-scope detailed methods and rotation rules. |
| `OI-PCR-MULTI-METRIC-001` | NO | OPEN | Qualified adoption before duration, split, or objective-component response is used. |
| `OI-PCR-LONGITUDINAL-001` | NO | OPEN | Prospective evidence before any efficacy or improvement claim. |

## 10. Explanation And Method-Choice Boundary (2026-09-02)

Session explanation separates planned stimulus, linked actual record and observed
change. Completed checkmarks do not manufacture actual duration/distance or prove
physiological adaptation. Sparse training history does not diagnose an energy-system
deficit. Preserve the exact plan/session linkage and exclusion reasons.

Same-method repetition in a later cycle is allowed for comparison. Two method
options belong to an explicitly selected future plan; they are not automatic
progression or authority to edit the active frame. A method switch must disclose
all dose differences and pass the accepted successor/transform rules. It cannot
relabel multiple intensity/volume/frequency changes as a single harmless change.
Until a specific reviewed transform exists, show explanation/comparison only.

Change ledger: ADD explanation provenance and method distinction; KEEP current
adaptation limits and immutable active plans; DEFER unaccepted transforms and
efficacy claims. All existing open issues remain open.

## 11. Independent Slot Methods And Approved Implementation (2026-09-05)

[SESSION_METHOD_SELECTION_AND_ADJUSTMENT_CONTRACT](SESSION_METHOD_SELECTION_AND_ADJUSTMENT_CONTRACT.md)
binds the approved multi-method engineering direction. Section 10's two options and
OI-PCR-METHOD-VARIATION-001's minimum evidence requirement are not a fixed-pair
architecture or a licence to rotate automatically. Independent reviewed families
and configurations may be prepared across the full catalogue; exact source and
adjustment gaps live in the linked readiness report, not new approval claims.

Current runtime provides one detailed session with selectable MAIN placement.
Concurrent detailed choices for every MAIN are the eventual target and require an
exact per-slot applicability/exposure/interaction policy. A future method choice
replaces its intended occurrence only; no extra exposure, catch-up, automatic dose
increase or active-frame mutation is authorized. A successor still needs the
existing exact versioned transform and its single-dimension constraints.

Recommendation is not application. Draft/apply/cancel and plan acceptance are
separate; snapshots preserve configuration/rule/source versions and planned-session
lineage. Actual records link to the exact historical prescription, not a slot's
new content or today's active plan. Maintain all modified/partial/duplicate/missing
evidence exclusions and do not invent a planned RPE for PACE_TARGET.

Engineering approval is not scientific, efficacy or dose approval. No raw memo or
metadata enters the response loop. Youth/self-use and safety/processing gates stay
unchanged. All three section 7 issue rows and the one canonical blocker remain OPEN.

## 12. Execution Deviation Review Direction (2026-09-28)

[PLAN_EXECUTION_DEVIATION_AND_REPLAN_CONTRACT](PLAN_EXECUTION_DEVIATION_AND_REPLAN_CONTRACT.md)
defines the new draft path for explaining changed actual work and reviewing the
remaining schedule. Modified/partial results remain excluded from the existing
same-prescription RPE comparison; exclusion is not a reason to discard known
actual facts or end all coaching at `CHANGED_SESSION`.

The new path distinguishes factual comparison, reviewed impact policy, a proposed
remaining-frame/block revision and explicit acceptance. It does not convert a
deviation into the existing PB_SB/EXPLICIT_REQUEST successor, infer adherence from
completion, or authorize runtime dose/schedule changes now. Existing observations
and all section 7 issues keep their current meaning and status. Implementation is
tracked separately in the linked contract's execution plan.

## 13. Same-Cycle Evidence After A Plan Change (2026-10-01)

The owner-approved persona-remediation work repairs evidence continuity without
adopting a new dose or successor transform. A changed candidate identifier must not
discard an unchanged, already-linked session in the same cycle.

- Resolve the immutable journal link against an exact retained original through
  replay-validated catalog-replacement/execution-replan receipts. Every intervening
  original and cycle context must match. Do not search an unrelated recent plan or
  rewrite a journal link to the current candidate.
- The compared occurrence must remain unchanged throughout that chain. Compare its
  original prescription, not a new slot's content. Missing originals, changed target
  sessions, dates, stale recurrent content IDs and invalid chains remain excluded.
- Group accepted links by the same-cycle date/day/AM-PM occurrence across candidate
  versions. Multiple distinct records or conflicting copies remain one conflicting
  occurrence, not repeated evidence. Identical copies count once; private text and
  its existence remain outside matching and deduplication.
- A valid original planned-slot link and a different explicit actual AM/PM slot
  are not a missing journal. Preserve the actual slot and measurements, label the
  changed execution, and exclude same-prescription RPE comparison. A forged planned
  slot/date/content link still fails. Do not silently move the plan or the journal.
- Mark comparisons recovered from an original as such inside the existing evidence
  detail. An unreadable account/archive source is not an empty history. Preserve
  directly verifiable results and disclose incomplete original lookup separately.
- Apply the same evidence boundary to the cycle summary, personal Oracle and
  saved-session explanation. Their read-only evidence does not authorize an
  unregistered catalog successor, clear safety, or manufacture physiological change.
- A direct linked-journal entry opens the actual-record section in the existing
  reader. General method entry remains unchanged, and tab/return positions persist.
  This is a viewport change, not a journal write or a new comparison rule.

Required regressions: unchanged-target multi-hop recovery, missing/forged/wrong-cycle
original rejection, cross-version duplicate/conflict accounting, source-read failure,
unchanged private-text zero-signal and rendering through the real caller boundary.
All existing open issues and the exact numerical transform registry remain unchanged.

### 13.1 Account History Readiness And View Continuity

The current-plan account projection does not prove that archived originals were
read. The cycle evidence view, saved-session actual-record reader and plan-based
personal Oracle request those originals when the user opens the relevant view.
An example-only view and the home return panel do not start a full-history request.

- Keep directly verifiable records available while originals load. Loading or a
  failed read must not become an empty-history claim or successful comparison.
- A failed request offers an explicit retry, not an unbounded retry loop. Closing
  one view does not cancel another view's shared request.
- Initial account projection failure is separate: direct the user to the existing
  account-plan recovery controls. Do not label a no-op as a history retry or call
  hydration as though it were read-only; it may recover a pending write.
- Journal readiness is separate from plan-history readiness. Until the relevant
  journal read completes, do not display an empty/completed comparison. Observe
  journal change events and refresh the open summary/reader when records arrive.
- Do not mark an unfinished personal comparison as seen through either its view
  callback or bookmark fingerprint. Example browsing remains available and separate.
- An explicit retry also refreshes the reader evidence when no storage or network
  event was emitted. Readiness alone must not remove the retry while leaving stale
  comparison contents on screen.
- Late responses cannot cross an account/service change or reopen a closed view.
  Read each refreshed result from the current scoped store, never a retained
  response containing another account's originals.
- A history-only event must not reset the current plan flow, selected reader tab
  or scroll position. A real prescription/progress change retains the existing
  stale-proposal invalidation behavior.

This is read-only evidence readiness, not a reconstructed A/B candidate pair,
new numerical transform, server write or production verification. All open issues
and existing dose/safety boundaries remain unchanged.

## 14. Owner-Directed Detailed Successor Preview (2026-10-01)

> 2026-12-25 오너 결정: 목표보다 힘든 본운동이 두 번 이상이어도 새 감량안을 제안하지 않는다.
> 이 절과 14.3~14.5, 14.8, 14.11의 감량 제안보다 [14.14](#1414-두-번-힘들어도-양을-줄이지-않는다-2026-12-25-오너-결정)가 앞선다.

The owner explicitly directed implementation of actual-result linkage into the
next cycle's detailed composition. This adds a bounded new-draft path, not a silent
mutation of the active frame or a removal of the legacy adaptation registry guard.

- Use the exact current predecessor and the section 2/13 structured linked-result
  evaluator. No memo content, completion-only inference, imported effort or missing
  values become successful execution or evidence for progression.
- Match detailed MAINs by purpose and occurrence order only within compatible
  event/experience/focus contexts. Preserve exact reviewed source and inputs for
  maintenance. Re-evaluate time-sensitive record references; do not revive stale
  pace evidence or claim that a former environment answer certifies future dates.
- Repeated above-range eligible RPE for a purpose may prepare an already-reviewed
  lower-dose configuration from the same method group. Do not invent percentages,
  remove recovery, or multiply arbitrary repeats. Target RPE, work duration,
  distance and repeats cannot increase, and recovery cannot become shorter.
- When no such exact configuration is available, preserve the current detailed
  workout with an explicit review reason. A different method is not automatically
  a lower burden simply because its total time is shorter.
- Missing/single/conflicting/incomplete observations do not authorize reduction
  or increase. Easier or in-range reports never produce automatic progression.
  Preserve the distinction between maintenance and insufficient evidence.
- The initial trigger requires at least two distinct eligible above-range results
  in the same purpose, with the source purpose's MAIN observations complete.
  This is a bounded product rule, not a validated physiological threshold.
- This feature prepares a candidate only. Show a brief result and optional source
  comparison before the athlete starts the next plan. Use the existing explicit
  successor activation, predecessor/CAS protection and periodization lineage.
  Cancel or failed storage must leave the predecessor and original journals intact.
- Every new successor write must carry the preview's scoped structured-evidence
  fingerprint and recheck it inside the save lock and the account pre-write callback.
  Omitting this context is not a legacy bypass. An exact already-committed retry
  may acknowledge the existing state without a new write after journals change.
- Ordinary version-3 next frames use the bounded catalogue projection above.
  Adjusted version-4/5/6 paths use their version-aware readers and independently
  retained review evidence to reissue the exact selected AFTER configuration.
  Do not cast adjusted storage to version 3 or fall back to original-template
  numbers. No adopted RPE target exists for an adjusted MAIN: retain its actual
  observations, but do not borrow an old RPE target to calculate a reduction.
  Exact detail preservation, current review authority and future-environment
  confirmation are required before explicit successor storage. If the exact
  configuration is no longer available, reject rather than substitute a dose.
  Legacy registered transforms retain their separate limits.
- Do not add MAIN exposure or modify availability, safety disposition, or AM/PM
  scheduling through this projection. The existing future-environment check remains
  required where applicable. Old saved plans and explanation versions remain readable.

Existing section 7 issues stay OPEN. This is an owner-approved bounded implementation
direction using existing reviewed catalogue numbers, not scientific efficacy proof,
a new physiological threshold, or authorization of unrestricted NEXT_FRAME transforms.

### 14.1 Structured Actual Work Is Part Of The Comparison

When an exact linked journal supplies structured segment or repetition results,
compare those results with the immutable prescription before using its RPE as a
same-prescription observation. A changed distance, changed prescribed recovery,
or changed time-based MAIN duration is changed execution, even if the user did
not separately choose a modified-outcome label. A pace difference over the same
distance remains an observed pace difference, not an invented dose tolerance.

Invalid calculation links and competing segment/repetition formats are unavailable
comparisons, not successful completion. Keep known actual facts visible separately;
do not feed changed or unverifiable execution into the repeated-RPE reduction rule.
Missing steps remain missing, not zero or evidence that every step was performed.
Copies with different structured actual values conflict rather than counting once
as identical. Matching and deduplication read no memo, title or free-text exercise
names. The user can inspect numeric comparison in a collapsed evidence disclosure.

### 14.2 Account Journal Freshness At Successor Commit

The scoped preview identity includes the complete confirmed account journal
revision list. Pending or incomplete account projection is not an empty history.
A new account successor selection carries that exact revision guard through its
durable transfer and request identity. Use the existing owner-scoped atomic
journal-guarded commit to reject journals added, edited or deleted after review.
Do not substitute a newer revision list while retrying an older proposal.

This guard protects freshness, not physiological validity. It does not grant
new dose authority or use private text. Previously acknowledged exact operations
retain receipt-first replay; a response retry must not write a second plan or fail
merely because a journal changed after the original committed transaction.

### 14.3

기록 없는 첫 계획과 지정 반복형의 감량 범위

2026-12-15 오너 결정: 기록 없는 첫 간편 계획에 한해 입문은 변속주, 기본, 숙련은
800/1500m 변속주, 3000/5000m 유산소 인터벌, 10km/하프/마라톤 템포런을 우선한다.
직접 선택, 기록 기반 처방, 기존 계획의 목적은 바꾸지 않는다.

반복 감량: 입문 1분 4회에서 3회, 기본 2분 6회에서 5회. 같은 한 단계 원칙을
catalog-lower-dose.ts의 명시된 기존 반복형에만 확장한다. 기존 감량 단계가 있으면
먼저 사용한다. 반복 묶음이 3회 이상일 때 1회 줄인다. 안쪽 반복이 가능하면 세트는
유지한다. 단일 세트로 만들거나 준비, 정리, 남은 회복, 구간 속도, 강도를 바꾸지 않는다.
원본 지문과 대조하고 본운동 시간이 엄격히 감소해야 한다. 파생안에서 더 줄이지 않는다.
이는 운동량 편집 규칙이며 신체 반응이나 적정 훈련량의 입증이 아니다.
첫 추첨 및 무작위 교체에는 포함하지 않는다. 14절의 일지, 안전, 미리보기 조건은 유지한다.

### 14.4

시간형 본운동과 개인별 피드백 (2026-12-16)

오너가 지정한 시간형 예외는 아래 두 개다. 일반 v3 후속 계획 후보에만 사용한다.
기존 14절의 같은 목적에서 확인된 목표 초과 2회 이상, 해당 본운동 전부 확인,
안전 확인과 사용자 수락을 그대로 적용한다. 별도 분 단위 승인 없이 조건에 맞는
가장 가까운 검토 구성을 찾는다. 검토된 구성이 없으면 양을 유지하고 이유를 알린다.

| 원본 | 본운동 변경 | 유지 |
|---|---|---|
| P-LT-C | 20분 한 번 → 18분 한 번 | 중간 회복 없음 |
| P-LT-B-480 | 8분씩 2회 → 7분씩 2회 | 사이 60초 조깅 |

기존 10분씩 2회의 첫 감량은 8분씩 2회다. 한 번에 두 단계를 건너뛰지 않는다.
다음 판단은 새 계획에서 새로 확인한 기록만 쓴다. 파생 구성(-LOWER)은 재감량하지 않는다.
준비, 정리, 회복, 강도, 속도와 횟수는 그대로 두고 전체 시간을 다시 계산한다.
전체 시간 상한만 줄이지 않는다. 첫 생성, 무작위 교체, 조정된 v4~6이나 쉬운 날에는
이 예외를 적용하지 않는다. 임상 기준이나 모든 지속주의 일률적 감량률이 아니다.

구간 기록은 당시 처방에 맞춰 초반과 후반, 회복 차이를 설명하는 데 사용한다.
달라진 회복과 빠진 기록을 분리하고 원인이나 특정 능력 부족을 단정하지 않는다.
같은 계획 계보의 같은 구성과 시간대에서 직접 확인한 과거 기록은 변화 설명에만 쓴다.
최근 운동 기록 자체를 사용할 권한이 없거나 부분 수행, 미확인, 충돌, 통증이면 이전 값으로 대체하지 않는다.
운동 기록에 붙인 비공개 메모는 이와 다르다. [개인 오라클 3절](PERSONAL_ORACLE_EXPLANATION_CONTRACT.md#3-zero-signal-privacy-boundary)에 따라
메모의 내용과 존재 여부를 사용하지 않는다. 허용된 운동 사실이 같으면 과거 운동 목록, 회상, 점수 추세도 같다.
교정과 삭제는 다시 읽어 반영하고 과거 주기 자료로 현재 감량 횟수를 채우지 않는다.

### 14.5 확인된 수행과 입력한 점수를 구분하는 검수 기준

14절과 14.1절을 일반 상세 계획에 적용하는 예다. 새로운 강도나 감량 단계를 정하지 않는다.
3절의 점수 설명과 달리, 다음 계획을 정할 때는 두 질문을 나눠 답한다.

1. 선수가 뭐라고 적었나? 연결된 각 일지에서 직접 고른 점수는 그대로 보여 준다.
2. 같은 조건에서 몇 번 힘들었나? 직전 주기의 같은 역할과 목적에 한해 예정 횟수를 먼저 센다.
   원본과 일치하는 완료, 시간대, 안전 응답, 직접 입력한 점수와 당시 목표가 확인되고
   입력한 구간표에 변경이나 누락이 없는 횟수만 확인 횟수에 넣는다.
   확인된 횟수만 목표 아래, 범위 안, 목표 위로 나눈다.
   이 셋의 합은 확인 횟수와 같아야 한다. 점수 입력 횟수와 같을 필요는 없다.

예: 두 날 모두 10분씩 두 번, 사이 60초 조깅, 목표 6~7점이다. 첫날은 조건대로 수행하고
8점을 적었다. 둘째 날에도 직접 점수를 적었고 다른 조건은 같다고 둔다.

| 둘째 날 일지 | 같은 목적 예정 / 확인 / 목표 초과 | 선수에게 전할 판단 |
|---|---|---|
| 9점, 반복표에 중간 회복 미입력 | 2 / 1 / 1 | 휴식 기록을 확인한다. 9점을 지우거나 두 번 모두 같은 조건으로 힘들었다고 하지 않는다 |
| 9점, 실제로 중간 회복을 생략 | 2 / 1 / 1 | 회복 없이 진행한 사실을 짚는다. 기록 누락으로 말하지 않는다 |
| 9점, 사이 120초 조깅 | 2 / 1 / 1 | 60초 더 쉬었다. 다른 조건으로 수행한 이유를 묻는다 |
| 9점, 사이 60초 조깅 | 2 / 2 / 2 | 다른 요건도 맞으면 8분씩 두 번을 다음 계획으로 제안한다 |
| 사이 60초 조깅, 9점에서 7점으로 정정 | 2 / 2 / 1 | 기존 제안은 다시 계산한다. 두 번째는 목표 범위 안이다 |

구간표 자체를 받지 않는 빠른 기록은 2절의 요건에 따라 점수를 비교할 수 있다.
이것이 개별 구간 실측이나 회복의 증명은 아니다. 반대로 작성 중인 구간표의 빈칸을
빠른 기록으로 바꿔 통과시키지 않는다. 미확인으로 남은 구간이 있으면 다음 계획 근거를
모두 확인했다고 표시하지 않는다. 개별 점수 두 개가 보이는 것과 감량 조건을 만족하는
것은 별개다. 어느 날 무엇이 필요한지 먼저 알리고, 구간별 숫자는 열어서 보게 한다.
통증과 안전 보류, 충돌, 저장 오류를 접힌 설명 안에만 두지 않는다.

진행 표시와 일지의 통증 응답은 서로를 취소하지 않는다. 일반 상세 계획에서 같은 본운동
두 날의 목표가 7~8점이고 두 일지가 모두 9점이라도, 둘째 날 같은 시간대의 진행 표시에
통증이 있으면 그 점수는 남기되 해당 회차는 확인 횟수에서 뺀다. 나머지 요건을 충족한 경우
예정 / 확인 / 초과는 2 / 1 / 1이다. 반대로 통증 표시가 별도의 쉬운 날에만 있으면
두 본운동은 2 / 2 / 2다. 어느 쪽도 몸 상태를 확인하기 전에는 훈련량 변경을 권하지 않는다.
다른 날의 신호를 본운동 날로 옮기지 않는다. 이 예시는 수정된 계획에 새 감량 권한을 주지 않는다.

같은 기준일과 범위를 볼 때 개인 리포트의 제목과 출처, 다음 계획의 비교 건수는
같은 확인 횟수를 가리켜야 한다. 미래 일지는 수행 횟수나 감량의 근거로 쓰지 않는다.
자료가 섞여 비교를 보류하더라도 이미 유효하게 연결된 지난 통증 신호는 가리지 않는다.
확인할 날짜는 빠진 기록이 있는 날이다. 다음에 달릴 날짜에 과거의 누락을 붙이지 않는다.
판단을 보류해 원본을 보존한 경우와 같은 양을 다시 권하는 경우도 구분한다.

13절에 따라 교체한 날과 이전의 기본 훈련이 함께 있다면 각 날짜와 시간대의
원본을 따로 대조한다. 바뀌지 않은 기본 훈련에서 종전 기준으로 비교하던 점수는
설명에 쓸 수 있다. 다른 날에 추가한 상세 훈련을 마친 근거로 쓰거나 그 점수로
빠진 구간을 채우지 않는다. 위 표의 횟수 등식은 같은 상세 훈련의 적격 비교에
적용한다. 종전 점수까지 포함한 화면의 설명용 합계는 수행 확인 횟수가 아니다.

### 14.6 다음 계획을 검토하는 동안 바뀐 기록

14절의 저장 전 재확인과 14.4절의 설명 정정 원칙을 함께 검사한다. 신규 운동량 규칙이 아니다.

1. 원본 확인: [미래 훈련 하나 교체 8절](ALL_WORKOUT_CALCULATION_AND_BINDING_CONTRACT.md)대로
   뒤의 운동만 바뀌었다면, 앞의 바뀌지 않은 운동은 검증된 이력에서 당시 처방과 일지를 찾아 쓴다.
   날짜만으로 짝짓지 않는다. 다른 시간대, 실제 교체한 운동, 이력이 끊긴 경우를 구분한다.
   같은 운동의 원본 일지와 새 일지가 충돌하면 최근 점수만 남겨 통과시키지 않는다.
2. 설명 확인: 직전 같은 운동 점수를 고쳐 설명이 달라지면, 감량 폭이 같아도 기존 제안은 다시 연다.
   비공개 글과 무관한 일지로 선수의 부담을 추정하지 않는다. 계정 저장의 별도 버전 검사는 생략하지 않는다.
3. 선택 확인: 일지에서 만든 근거와 그때 고른 계획이 한 쌍이어야 한다. 9점 두 건으로 만든
   8분안에 두 번째 일지를 지운 뒤의 근거를 붙이면 저장하지 않는다. 반대 방향도 마찬가지다.
   선수가 화면에서 직접 바꾼 구성은 검증된 선택 경로를 통해 다시 확인한다.
4. 하나라도 확인할 수 없으면 기존 계획을 유지한다. 다시 계산은 새 제안을 보여 주는 일이다.
   저장은 별도 선택이며, 이전에 뛴 운동이나 원래 일지를 고쳐 쓰지 않는다.

### 14.7 저장한 시간과 다음 주기의 판단 구분

1. 14.4절의 구성 보존은 같은 양을 다시 권한다는 뜻이 아니다. 줄인 뒤 두 번 모두
   목표보다 힘들었다면 이전 훈련은 비교용으로만 보이고, 최근 초과한 날을 먼저 묻는다.
   이전 주기의 점수를 더하지 않는다. 계획대로 마치지 않은 날, 빠진 날, 점수가 없는 날은 구분한다.
2. 일반 v3에서 선수가 직접 줄인 회차의 시간 범위는 운동 가능 시간과 별개다.
   같은 계획에서 종목, 경험, 목적, 일차, 시간대와 저장한 범위가 맞을 때 그 상한을 넘기지 않는다.
   더 짧은 안을 골랐다면 실제 선택을 기준으로 본다. 새로 시작하는 계획에 옮기지 않는다.
   상한만 있는 본운동은 구성을 고르기 전에는 확정할 수 없다. 회복을 잘라 맞추지 않는다.
   이 확인은 자동 감량이나 새 훈련 수치의 승인이 아니다.
3. 경기 기록으로 페이스를 정한 계획은 본운동을 다음 계획에 그대로 잇지 않는다.
   이때도 가벼운 날에 줄인 시간은 본운동과 따로 지킨다. 종목, 경험, 목적, 기간과 운동일 수가 같고
   같은 일차가 여전히 가벼운 날이면 그 일차의 상한을 넘기지 않는 다음 계획을 만든다. 운동일 수나 목적이 달라졌거나 본운동 시간을 줄였다면
   지금처럼 먼저 확인한다. 통증과 거듭 힘들었던 기록의 보류는 그대로다. (2026-12-26)

### 14.8 가벼운 날을 하루 뺀 다음 주

일반 v3에서 지난주와 이번 주의 운동 횟수가 다르더라도 본운동이 달라졌다고 단정하지 않는다.
편성할 때 센 후보일과 실제 훈련표의 본운동을 구분한다. 새 계획의 후보일은 새 일정으로 계산한다.

1. 바로 이어지는 7일씩, 하루 한 번인 개인 일정에서만 적용한다. 종목, 경기 구분, 경험,
   운동 목적과 선호 시간대가 같아야 한다. 따로 편집한 계획, 외부 훈련이 있는 일정,
   첫 본운동만 고른 계획에는 이 경로를 쓰지 않는다.
2. 빠진 하루가 실제로 가벼운 달리기였고 남은 날의 요일, 시간대, 가능한 시간, 역할과 목적이
   두 후보 모두에서 같아야 한다. 새 후보일을 추가하거나 본운동을 다른 날로 옮기지 않는다.
3. 남은 본운동은 지난주 같은 목적의 같은 순서에 연결한다. 확인한 원래 구성에서 출발해
   14.3절부터 14.5절의 유지, 감량, 보류 규칙을 그대로 적용한다. 빠진 날의 양은 나누어 넣지 않는다.
   운동일이 줄었다는 사실은 감량 신호도, 무리 없이 마쳤다는 증거도 아니다.
   남아 있는 이지런은 주간 합계와 별개로 각 날의 상한을 지킨다. 예를 들어 수요일을 빼더라도
   월요일에 골랐던 30분을 기본값 45분으로 돌리지 않는다. 두 안의 회차별 시간과 강도를 다시 확인한다.
4. 선택 직전의 두 후보 모두에서 준비, 본운동, 반복 사이 회복, 세트 사이 회복, 정리까지
   합친 최대 시간이 가능 시간 안에 들어야 한다. 지난 구성을 복원할 수 없거나 시간을 넘으면
   계획 확정을 멈춘다. 임의로 본운동을 교체하거나 회복을 잘라 맞추지 않는다.
5. 본운동이 실제로 빠졌거나 목적과 순서가 달라졌다면 위 예외를 쓰지 않는다.
   각 주의 훈련을 구분해 보여 주고 서로 다른 본운동의 점수를 합치지 않는다.

### 14.9 회복 운동으로 고친 일지

선수가 운동 종류를 직접 회복 운동으로 골랐는데 연결된 본운동에는 완료 답이 남아 있다면
점수와 일지는 그대로 둔다. 해당 본운동은 예정 횟수에는 남기고 수행 확인과 감량 판단에서는 뺀다.
운동 제목, 메모 내용, 기기가 붙인 분류만으로는 이 판단을 하지 않는다.

- 선수가 본운동도 마쳤다면 실제로 수행한 본운동 종류를 다시 고른다.
- 일부만 했거나 회복 운동만 했다면 해당 답으로 정정한다. 정정하지 않아도 일지는 보존한다.
- 이미 변경, 휴식, 건너뜀으로 기록했다면 다시 완료 여부를 추정하지 않는다.
- 다음 계획에는 확인이 필요한 날짜와 시간대를 표시한다. 정정한 일지는 14.6절에 따라 다시 읽는다.
  통증 신호나 기록 충돌이 있으면 그 처리가 먼저다. 계정이 바뀌거나 안전 확인이 무효가 되면
  열어 둔 후보와 저장 재시도를 함께 취소한다. 이미 저장한 계획과 원래 일지는 수정하지 않는다.

### 14.10 줄인 본운동을 다시 만나는 날

이 절은 선수가 이미 선택한 계획의 차이를 설명한다. 계획을 만들거나 저장하는 권한은 없다.

1. 같은 프로그램에서 바로 이어진 두 개의 일반 개인 계획이 각각 하나로 확인되어야 한다.
   같은 종목, 경험, 훈련 목표에서 목적과 순서, 오전과 오후가 같은 본운동을 연결한다.
   본운동 수가 다르거나 따로 교체하거나 편집한 계획에는 이 설명을 붙이지 않는다.
2. 지난 계획에서 같은 목적의 본운동을 전부 수행한 사실과 목표 초과가 두 번 이상 확인돼야 한다.
   계획 선택 시점까지 직접 기록한 구조화된 답만 쓴다. 메모와 제목은 읽지 않는다.
   당시 기록을 확인할 수 없거나 선택 후에 다시 저장한 경우에는 이유를 짐작하지 않는다.
3. 지난 구성에서 다음 후보를 고를 때와 같은 계산으로 한 단계 낮은 구성을 구한다.
   그 구성과 지금의 운동 ID, 구성 지문, 계산 지문이 모두 같아야 한다.
   날짜로 다시 평가하는 경기 기록이나 별도 확인값이 필요한 구성은 이 설명에서 제외한다.
   전체 시간이 짧아졌다는 이유만으로 감량했다고 말하지 않는다.
4. 운동 전에는 지난번 목표를 넘긴 횟수와 달라진 양을 보인다. 반복 수가 같고 매 구간 길이가
   같으면 한 번에 뛸 시간으로 말한다. 이번 계획에 이미 같은 운동의 기록이 있으면 그 기록이 먼저다.
5. 운동 후 이번 수행이 처음 확인되면 지금 계획의 목표 범위에 맞았는지 돌려준다.
   한 번의 결과로 성장이나 감량 효과를 단정하지 않는다. 지난 점수는 이번 주기 횟수에 넣지 않는다.
   이후 같은 훈련을 다시 마쳤다면 기존 반복 비교를 우선한다.
6. 통증 확인, 중복, 연결 충돌, 읽기 제한을 우선한다. 설명을 별도 저장하지 않는다.
   근거가 사라지면 다음에 읽을 때 설명도 사라진다. 이미 수락한 훈련량은 그대로 둔다.

14.8절부터 14.10절은 기존 주기 연결과 수행 확인을 구체화한 로컬 구현 범위다. 새로운 처방량을 승인하지 않는다.

### 14.11 다시 계산할 때 지켜야 할 것

이 절은 14.3~14.10의 적용 순서다. 서버 저장 권한, 새로운 감량 폭이나 자동 증량을 추가하지 않는다.

1. 계정 사용 환경에서는 현재 로그인, 동의 판본, 동기화한 기록과 계획이 모두 확인된 경우에만
   개인 근거를 읽는다. 이 기기에 남은 계획이나 다른 계정의 동의를 대신 쓰지 않는다.
   분석을 허락하지 않은 메모는 안전 검토의 텍스트 입력에서도 제외한다. 별도 통증 응답은 그대로 확인한다.
2. 원래 계획과 실제 일지에서 한 주기의 같은 목적을 비교한다. 작성 중인 반복표,
   쉬는 방법의 변경과 다른 운동을 같은 훈련의 완료로 합치지 않는다.
   미래 날짜의 기록은 수행으로 세지 않는다. 연동 대기 자체는 직접 확인한 점수를 취소하지 않는다.
3. 이미 한 번 줄인 최종 구성의 확인된 본운동이 두 번 목표를 넘었다면 같은 목적의 재추천을 멈춘다.
   다른 날 기록이 겹치거나 확인이 필요해도 이 신호를 지우지 않는다.
   한 번의 고강도 체감, 시간 제약, 기기 연결 상태만으로 체력 저하를 추정하지 않는다.
4. 지난 일정을 그대로 이어갈 수 없다면 기존 점수를 새 본운동의 실행 증거로 옮기지 않는다.
   예를 들어 월수목토에서 목요일을 빼면서 토요일 본운동까지 쉬운 달리기로 바뀌면 14.8절의 예외가 아니다.
   감량 대상이거나 이미 줄인 구성이면 새 일정에서 다시 쓸 수 있는지 먼저 확인한다.
5. 지난 제안의 효과를 설명할 때는 실제로 선택한 계획만 쓴다. 다음 주기의 평가에는
   그 주기의 새 결과만 쓴다. 직접 고쳐 쓴 기록은 다시 계산한다. 승인한 계획을 소급해 바꾸지 않는다.
6. 오라클과 다음 계획은 같은 판단을 읽는다. 결정에는 관찰한 사실, 이유, 행동, 필요한 경우 질문 하나,
   실제 재계산에 성공한 경우에만 변경 전후의 수치가 붙는다. 이 정보로 처방을 직접 저장하지 않는다.
   승인 검사는 선택한 계획, 근거 판본, 날짜와 계정이 바뀌지 않았을 때만 통과한다.

### 14.12 선택 이후의 코칭과 정정

이 절은 현재 구현의 판단 경계다. 훈련 종류나 감량 수치를 새로 승인하는 절차가 아니다.

1. 직접 입력한 총시간이 본운동의 필수 시간보다 짧으면 완료 표시만으로 수행을 확정하지 않는다.
   본운동 중 시간이 정해진 반복과 회복의 최솟값을 초 단위로 합친다. 준비와 정리, 거리로 추정한 시간은
   이 하한에 넣지 않는다. 8분 두 번과 사이 1분 조깅이라면 16분 기록은 확인 대상이다.
   17분 이상이어도 총시간만으로 완료를 인정하지 않는다. 사용자가 스스로 줄였다고 기록한 경우와 구분한다.
2. 점수는 일지를 입력한 순서가 아니라 운동한 날짜와 시간대 순서로 비교한다. 한 번만 힘들었다면
   그날을 알려 주고 이후 목표에 맞은 운동이 있으면 함께 짚는다. 양은 바꾸지 않는다.
   가벼운 달리기가 같은 목적에서 두 번 이상 힘들었다면 본운동이 다 끝나지 않았어도
   그날의 상황을 먼저 확인한다. 이를 본운동의 감량 근거로 쓰지 않는다.
3. 가벼운 달리기만 있는 계획은 최근에 직접 확인한 그날의 점수와 목표를 설명한다.
   앞선 날에 점수가 없으면 비교에서 그날만 뺀다. 이후 일정은 현재 계획 안에서 아직 기록하지 않은
   운동만 안내한다. 외부 일정이나 확인하지 않은 계획을 다음 운동으로 만들지 않는다.
   새 주기 제안에는 지난 일정의 앞으로 할 일을 복사하지 않는다. 같은 시간대와 순번에서
   계산 결과까지 같은 운동의 직접 기록만 앞뒤로 비교한다. 쉬운 날의 점수로 본운동을 줄이지 않는다.
   저장 직후와 일지에서는 그 운동에 해당하는 설명만 보여 준다. 월요일과 수요일에 목표를 넘고
   금요일에는 목표에 맞았다면, 금요일에는 금요일 점수와 목표를 비교한다. 오라클에서 확인할
   운동은 수요일이다. 금요일 기록에 수요일 질문을 붙이거나 두 번의 초과를 지우지 않는다.
   안전 보류, 중복, 원본 불일치가 있으면 다른 날짜의 결과로 빈자리를 채우지 않는다.
4. 선수가 선택한 감량 구성의 실행 결과만 비교한다. 같은 구성을 모두 수행했을 때 이전과 이번에
   목표를 넘은 횟수를 따로 보여준다. 감량이 효과를 냈다거나 체력이 늘었다고 단정하지 않는다.
   정정으로 근거가 사라지면 지난 이유와 전후 비교를 철회한다. 현재 구성 자체와 이번 기록은 보존한다.
   같은 목적이라도 두 운동의 변경 내용이 다르면 각각 날짜와 변경량을 밝힌다.
   예를 들어 8분씩 2회와 20분을 각각 7분씩 2회와 18분으로 바꾼 경우 본운동 중 달리기는
   36분에서 32분으로 줄어든다. 이는 준비와 회복을 포함한 전체 시간이나 생리적 부하가 아니다.
5. 감량 한계에서 다시 보류되면 다른 목적의 계획으로 바꾸거나 보관했다는 이유로 해제하지 않는다.
   같은 목적의 가장 최근 원본과 정정된 일지를 다시 확인한다. 기록을 확인할 수 없으면 추측하지 않는다.
   서버에서 새 감량을 저장할 때는 현재 원본과 요청한 일지 판본을 대조한다.
   미래 날짜의 일지나 제안 이후 편집한 기록은 그 제안을 뒷받침할 수 없다.
   이 경로의 서버 날짜는 UTC 기준이다. 장치 날짜와 다르면 확인이 지연될 수 있다.
6. 계획을 보관해도 최근 몸 상태 확인은 이어진다. 웹에서 오늘을 포함한 14일 안에 선수가
   직접 신호를 남겼고 그날의 훈련을 직접 연결했다면, 보관된 V3 원본의 활성화 시점과
   해당 훈련을 대조한다. 날짜만 같거나 기기에서 가져온 값만으로는 연결하지 않는다.
   일치할 때는 새 계획 저장보다 몸 상태 확인이 먼저다. 확인용 미리보기는 저장할 수 없다.
   원본을 읽지 못했거나 누락으로 대조할 수 없으면 통증으로 단정하지 않는다.
   기록을 확인할 때까지 새 감량 제안과 저장을 보류한다. 일지를 정정하면 다시 판단한다.
   활성 계획이 없고 지난 일정이 남아 있다면 가능한 시간대를 새 날짜로 옮겨 검토용으로만 제시한다.
   이 확인은 웹의 계획 생성과 피드백에 적용한다. 서버에서 모든 과거 일지를 읽는 권한을 뜻하지 않는다.

구현: [일지 근거](../../app/src/domain/plan-journal-evidence.ts),
[피드백](../../app/src/domain/coach-decision.ts),
[계정 저장 판정](../../app/src/domain/account/account-plan-lower-dose.ts).
합성 재현: [주기별 판단](../../app/src/domain/coach-decision.contract.test.ts),
[실제 화면에서 3개 계획 선택](../../app/e2e/coach-decision.spec.ts).

### 14.13 사용자가 선택한 가벼운 날을 다음 주기에 반영하는 범위 (로컬 구현)

1. 본인이 선택한 직전 계획과 이번 계획의 종목, 경험, 목적, 주기 길이가 같고 하루 한 번인 경우를 다룬다.
   상세 템플릿이나 첫 본운동 전용 설정은 별도 경로에 둔다. 기존 통증, 이력과 권한 확인은 그대로 적용한다.
2. 가벼운 날의 승인된 구성이 확인되면 시간, 전체 달리기, 가장 긴 연속 달리기와 걷는 구간을 비교한다.
   새 기본안에서 부담이 늘어날 때 원래 구성을 다시 결합하고 구성 식별자, 계산 근거와 총시간을 확인한다.
   같은 날 시간대가 바뀌었다는 이유만으로 이 제한을 풀지 않는다. 결합할 수 없는 경우 자동으로 늘리지 않는다.
   긴 주기에서 가벼운 날만 빠졌고 남은 날짜의 역할과 목적이 같다면 해당 일차의 이지런 상한은 지킨다.
   7일 계획에만 적용하는 본운동 연결 예외를 긴 주기로 넓히거나 서로 다른 일정의 점수를 합치지는 않는다.
3. 날짜가 달라졌어도 동일한 구성의 가벼운 날만 있고 횟수가 늘지 않거나, 본운동이 양쪽 후보에서 그대로이고
   같은 횟수의 동일한 보조 운동만 옮긴 경우에 한해 같은 상한을 적용한다. 서로 다른 일정의 수행 결과를 합산하지 않는다.
   횟수를 늘릴 때는 전체 시간이 짧아져도 걷기를 없애거나 더 긴 연속 달리기로 바꾸는 안을 자동 채택하지 않는다.
4. 지난 계획 이후 공백이 있으면 계속 훈련했는지 먼저 묻는다. 이어가기, 새로 짜기, 돌아가기를 구분한다.
   이 답만으로 몸 상태 확인을 마치거나 기존 일지를 고치지 않는다. 미리보기만으로 저장된 계획도 바뀌지 않는다.

구현: [가벼운 날 유지](../../app/src/domain/coach-method.ts),
[다음 계획 생성](../../app/src/domain/plan-beta-flow.ts).
합성 재현: [같은 일정과 일정 변경](../../app/src/domain/coach-easy-continuity.contract.test.ts),
[훈련 일지와 다음 계획](../../app/e2e/prescription-lifecycle-followup.spec.ts).

### 14.14 두 번 힘들어도 양을 줄이지 않는다 (2026-12-25 오너 결정)

1. 같은 목적의 본운동이 목표보다 두 번 이상 힘들었어도 다음 계획의 양, 횟수, 회복은 그대로 둔다.
   한 주기 안의 횟수로 선수를 평가하지 않는다. 평가는 3개월이나 6개월 동안 쌓인 기록으로 한다.
2. 힘들었다는 사실은 그대로 보여 주고, 다음에는 목표 힘든 정도에 맞춰 조금 천천히 시작하자고 안내한다.
   안내는 문장이다. 새 페이스나 처방 숫자를 만들지 않는다.
3. 이미 감량안을 골라 저장한 계획은 그대로 열고, 달라진 양을 설명한다(14.10).
   줄인 구성에서도 다시 두 번 넘겼을 때 같은 훈련을 바로 권하지 않는 규칙(14.11의 3항)은 남긴다.
4. 통증 확인, 기록 충돌, 연결 확인은 바뀌지 않는다. 선수가 직접 요청한 조정도 그대로 쓸 수 있다.
5. 두 번 넘긴 뒤 일정이 달라져 이전 훈련을 이어올 수 없으면, 새로 뽑은 훈련으로 채우지 않고 일정을 먼저 확인한다.

구현: [감량 제안 설정](../../app/src/domain/repeated-above-policy.ts).
합성 재현: [양을 그대로 두는 판단](../../app/src/domain/repeated-above-policy.contract.test.ts).

### 14.15 본운동 3번은 석 달 넘게 그만큼 해 온 사람에게만 (2026-12-25 로컬 구현)

방향(3번은 해 온 사람에게만, 3일 간격)은 오너가 정했다. 아래 숫자 가운데 "구현값"은 구현자가 정한 기본값이며 오너가 바꿀 수 있다.

1. 기본은 지금처럼 2번이다. 선수가 "3번"을 직접 고를 때만 최근 석 달의 주간 거리, 10일의 강한 훈련 횟수, 이어 온 기간을 묻는다.
2. 주 40km 이상(구현값), 10일에 3번 이상, 석 달 이상이 모두 맞아야 열린다. 답은 91일 동안만 쓴다(구현값).
   답은 선수가 말한 내용이다. 측정한 훈련량으로 부르거나 처방 숫자를 계산하는 데 쓰지 않는다.
3. 9일, 9.5일, 10일 계획, 숙련 단계, 훈련일 6일 이상(구현값)에서만 연다. 본운동끼리, 그리고 다음 계획 첫 본운동까지 날짜로 3일을 지킨다.
4. 3번 계획을 두 번 이으면 다음은 2번으로 쉬어 간다(구현값). 횟수를 채우는 목표가 아니라 넘지 않는 상한이다:
   10일 4번, 21일 7번, 42일 14번, 91일 30번.
5. 지난 계획의 본운동이 거듭 힘들었으면 2번에서 3번으로 늘리지 않는다. 이미 3번인 계획을 그 이유로 줄이지는 않는다(14.14).
   지난 계획을 읽지 못하면 2번으로 둔다. 건너뛴 본운동은 세지 않는다.
6. 2번과 3번을 오갈 때 이미 하던 훈련의 구성은 그대로 잇는다. 늘어난 자리는 같은 목적의 첫 훈련을 쓴다. 자동으로 어렵게 하지 않는다.
7. 통증, 안전 차단, 날짜 확인은 바뀌지 않는다.
8. 2026-12-27: 지난 본운동을 쉬었거나 일부만 했다고 직접 기록하면 다음 안에 세 번째 본운동을 넣지 않는다.
   기록이 없다는 것만으로 건너뛴 것으로 보지 않는다. 공백을 확인한 직후나 이력 충돌이 있을 때도 추가하지 않는다.
   두 번 계획을 마치고 이지런이 거듭 힘들었다면 세 번으로 늘리지 않는다.

구현: [세 번째 본운동 판단](../../app/src/domain/third-main.ts), [최근 훈련 답](../../app/src/domain/recent-training.ts), [날짜 배치](../../impl/src/plan-generator/quality-days.ts).
합성 재현: [석 달 이어 만들기](../../app/src/domain/third-main.contract.test.ts).

#### 주간 시간을 직접 맞추는 경우 (2026-12-27)

최근 거리 구간을 시간으로 바꾸거나 주간 목표를 추정하지 않는다. 선수가 정한 7일 합계 안에서만 조정한다.
같은 종목, 목적, 경력으로 이어갈 때 모든 훈련마다 직접 쓴 시간과 계획대로 마친 결과가
하나씩 확인되면 지난 계획에서 합계가 가장 큰 연속 7일을 제시한다. 9일 이상을 한 주로 합치거나
평균으로 환산하지 않는다. 시간은 분 단위로 내린다. 누락, 정정 전 결과와 충돌,
중복, 통증, 공백 확인이 필요한 경우 지난 합계를 사용하지 않는다. 정정하면 저장 직전에도 다시 확인한다.

한 번에 하루 한 훈련을 하는 일반 계획에서 준비부터 정리까지 포함해 계획 속 연속 7일을 모두 확인한다.
본운동, 롱런, 요일과 휴식일은 고정하고 긴 이지런부터 검토된 짧은 구성으로 바꾼다.
두 안 모두 총 달리기 시간, 가장 긴 연속 달리기, 목표 강도를 늘리지 않고 걷기 횟수를 줄이지 않는다.
맞는 구성이 없으면 원안을 유지하고 불가능하다고 알린다. 선택한 안만 저장하고 지난 계획은 고치지 않는다.
시간 한도는 현재 편집 중인 안의 변경과 저장 직전까지 다시 확인한다. 다른 계정이나 미래 계획의 영구 설정은 아니다.

같은 이지런을 별도의 이틀 이상 마쳤고 두 날 모두 목표보다 힘들었다면 다음 안에서 그 구성 하루만 한 단계
짧게 바꿀 수 있다. 일지에 연결된 실제 구성과 같은 경우에만 제안한다. 다른 방식, 롱런, 통증,
미수행, 중복, 미확인 자료는 합산하지 않는다. 선수가 선택하기 전에는 원안을 바꾸지 않는다.

구현: [주간 시간 맞추기](../../app/src/domain/weekly-training-load.ts).
재현: [합계 정정과 다시 열기](../../app/src/domain/weekly-training-load.contract.test.ts).

### 14.16 롱런은 따로 있는 훈련이다 (2026-12-25 로컬 구현)

1. 천천히 달리는 롱런은 강한 훈련으로 세지 않는다(오너 답). 저장할 때도 쉬운 달리기 자리다.
2. 선수가 날짜를 고르고 "최근에도 이만큼 달려 봤다"고 답할 때만 넣는다. 한 계획에 한 번이다.
3. 다음 본운동까지 이틀, 지난 롱런에서 6일을 띄운다(구현값). 본운동 다음 날은 괜찮다.
4. 다음 계획에는 지난 롱런을 실제로 마쳤고 목표보다 힘들지 않았을 때만 같은 구성으로 잇는다. 길이를 늘리지 않는다.
   지난 안에서 허용한 시간 값만 복사하지 않는다. 같은 구성이 새 일정과 해당 안에 들어가는지 다시 계산한다.
   이미 끝낸 롱런은 계획을 바꾸거나 보관해도 간격 계산에 남는다.
5. 지금 넣을 수 있는 구성은 쉬지 않는 60분 하나다. 더 긴 롱런은 검토한 구성이 생긴 뒤에 연다.
6. 2026-12-27: 이어 달릴 때는 지난번에 마친 요일과 시간대를 먼저 찾는다. 간격이나 하루 시간과 충돌하면
   가능한 날만 비교한다. 중복, 정정 충돌, 이전 버전의 결과, 계획보다 짧게 적은 시간은 완료 근거로 쓰지 않는다.
7. 새 계획에서는 한 날짜를 골라 최근에 편하게 마친 연속 달리기로 바꿀 수도 있다.
   기존 검토를 거친 20분, 25분, 30분, 45분 가운데 당일 계획의 시간과 달리기 양 안에 드는 것만 보여 준다.
   걷기 구간을 빼는 경우 먼저 알리고 직접 선택을 받는다. 이지런을 롱런으로 세거나 다음 롱런의 근거로 쓰지 않는다.

구현: [롱런 날짜](../../app/src/domain/long-run.ts), [넣기, 빼기, 잇기](../../app/src/domain/long-run-plan.ts).
합성 재현: [롱런 규칙](../../app/src/domain/long-run.contract.test.ts).

### 14.17 계획을 다시 만들어도 본운동은 3일을 띄운다 (2026-12-26 로컬 구현)

1. 지난 계획 하나가 아니라 읽을 수 있는 모든 계획에서 마지막 본운동을 찾는다. 하루에 두 번 다시 만들어도 앞의 본운동을 잊지 않는다.
2. 오늘 본운동을 마치고 오늘부터 다시 시작하면 그 본운동도 센다. 마쳤다는 표시나 연결된 일지가 있을 때다. 하지 않은 훈련은 세지 않는다.
3. 남은 날짜에 3일을 띄운 본운동 두 번이 들어가지 않으면 한 번만 둔다. 횟수보다 간격이 먼저다.
4. "첫 본운동만" 고른 계획은 그 날짜가 정해져 있다. 간격이 모자라면 날짜를 다시 고르게 한다.
5. 가능한 날이 모두 너무 이르면 마지막 날에 끼워 넣지 않는다. 간격을 지킬 날짜가 없다고 알리고 일정을 다시 받는다.
6. 보관한 계획의 미실행 예정일은 보관한 날부터 새 일정을 막지 않는다. 완료한 날은 여러 번 수정해도 한 번만 센다.
   현재 계획에서 연결 일지는 수행, 진행 표시는 휴식이나 건너뜀이면 먼저 정정한다. 생성 후 시작 직전에도 같은 조건을 확인한다.
   이전 계획을 수정할 때 그대로 보존한 훈련에 한해 최신 정정을 적용한다. 날짜만 같은 별개 훈련을 지우지 않는다.
7. 이미 시작한 계획도 날짜를 옮길 때와 저장할 때 모두 이전 계획과의 간격, 하루 한도, 롱런과 다음 본운동 간격을 확인한다.
   미리 만들어 둔 변경안도 저장 시점에 유효하지 않으면 적용하지 않는다.

구현: [날짜 배치](../../impl/src/plan-generator/quality-days.ts), [지난 본운동 날짜](../../app/src/domain/third-main.ts).
합성 재현: [이어지는 계획의 간격](../../app/src/domain/main-frame-spacing.contract.test.ts), [생성기의 날짜 제한](../../impl/test/quality-days.contract.test.ts).

### 14.18 대회 날짜에 맞춘 한 달 계획 (2026-12-26 로컬 구현)

1. 계획의 마지막 날이 대회 날이면 본운동은 대회 3일 전까지만 넣는다.
2. 두 번째 본운동이 그보다 늦으면 앞으로 옮긴다. 본운동 사이 3일을 못 지키면 뺀다.
3. 시작일만 고른 계획은 그대로다. 예전에 저장한 계획은 저장할 때의 날짜로 확인한다.
4. 2026-12-27: 대회 날짜를 고른 새 계획은 마지막 날에 훈련을 넣지 않는다. 다른 날에 보충하지 않는다.
   달력의 대회 표시는 경기 처방이나 실제 수행 기록이 아니다. 이전 두 배치 방식의 저장본은 각각 원래 규칙으로 확인한다.

구현: [날짜 배치](../../impl/src/plan-generator/quality-days.ts), [한 달 계획](../../app/src/domain/goal-training-program.ts).

### 14.19 기록을 고치거나 계획을 다시 만들 때 (2026-12-27 로컬 구현)

아래는 14.13~14.17을 적용할 때 확인할 입력과 예외다. 새로운 감량표나 훈련 종류를 추가하지 않는다.

1. 일지가 없다고 그날 쉬었다고 보지 않는다. 계획에 연결해 직접 남긴 휴식이나 건너뜀은 훈련 간격을 계산할 때 뺀다.
   진행 표시와 일지가 충돌하면 앞당기지 않는다. 계획을 편집했다면 그대로 남은 날짜, 시간대, 내용만 승인 이력으로 따라간다.
   예: 일요일 본운동 뒤 다음 주에 월, 화, 수, 토가 가능하다. 완료했거나 일지가 없으면 수, 토가 본운동이다.
   일요일을 쉬었다고 기록하면 화, 토가 된다. 시작 전에 일요일을 완료로 고치면 화, 토 안을 그대로 저장할 수 없다.
2. 완료로 쓴 시간과 훈련 구성이 맞지 않으면 그 날짜를 묻는다. 본운동과 이지런 모두 시간으로 정해진 본 구간과 회복의
   최솟값만 대조한다. 준비운동을 안 했다고 추정하지 않고 거리를 임의의 시간으로 바꾸지도 않는다.
   확인 전에는 충돌한 값을 주간 시간이나 반복된 어려움의 근거로 쓰지 않는다. 시간 미입력 자체는 충돌이 아니다.
3. 과거에 본인이 선택해 저장한 감량 계획을 보관해도 같은 목적의 보류가 풀리지 않는다. 생성 시각이 같으면 검증한
   편집 이력으로만 최종본을 찾는다. 통증 확인, 수행과 휴식 충돌, 해당 본운동의 잘못된 날짜나 편집 승인 뒤 구판에 붙인
   기록은 먼저 확인한다. 무관한 별도 주기의 연결 오류를 이 감량 판단에 끌어오지 않는다.
4. 가능한 시간을 바꿀 때 두 기본안이 모두 넘치면 먼저 본운동이 들어가는지 확인한다. 맞지 않으면 그 날짜의 시간 입력을 연다.
   쉬운 날만 넘치면 처음 계획과 같은 승인 범위에서 짧은 구성을 찾는다. 연속 달리기, 걷기, 합계 차이를 보여 준 뒤
   선수가 선택한다. 비교, 취소, 확정은 별개다. 실제 저장 전에 권한, 일지, 안전, 일정 조건을 다시 확인한다.
5. 보관한 계획의 통증 표시는 계획의 목적과 감량 여부에 관계없이 새 계획을 만들기 전에 한 번 묻는다(2026-12-27 오너 승인).
   '지금은 괜찮아요'는 남은 표시를 모두, '잘못 눌렀어요'는 그 표시만 푼다. '아직 아파요'면 시작할 수 없는 미리보기만 볼 수 있다.
   답은 따로 저장하고 원래 표시와 일지는 고치지 않는다. 답을 읽지 못하면 다시 묻고, 저장 직전에도 확인한다.
   답은 통증 표시만 푼다. 힘들었던 기록과 최근 14일 통증 일지 확인은 그대로다. 달 단위 계획도 같다.
   답은 먼저 이 기기에 남고, 새 계획을 저장할 때 그 계획에 함께 붙는다. 서버는 붙은 답으로 끝난 계획의 표시만 풀고
   지금 계획의 표시는 그 계획에서 고치게 한다. 달 단위 계획에는 붙이지 않는다. 이 항목을 읽는 서버를 앱보다 먼저 배포한다.
6. 오늘 컨디션 기록에 수면 질을 1이나 2로 직접 적었고 오늘 본운동을 아직 기록하지 않았으면 이지런으로 바꿔도 된다고 알린다.
   잔 시간이나 나쁜 날의 횟수로 판단하지 않으며 계획은 저절로 바뀌지 않는다. 선수는 잠과 관계없이 오늘 본운동을 이지런으로 바꿀 수 있다.
   이 계획에 있던 가장 짧은 이지런을 쓰고, 본운동보다 길면 본운동 시간까지만 뛴다. 빠진 본운동은 다른 날로 미루지 않는다.
   서버도 같은 규칙으로 다시 계산해 다르면 저장하지 않는다.
7. 첫 계획에서 3번 강한 훈련을 고르면 최근 13주 기록을 먼저 본다. 11주 이상 달렸고 달리기의 80% 이상에 거리와 힘든 정도가
   있을 때만 쓴다. 주간 거리와 10일당 강한 훈련은 91일 평균이며, 앞선 91일도 같거나 높으면 6개월로 본다.
   기록이 모자라면 예전처럼 묻는다. 기록에 없는 훈련이 더 있으면 선수가 직접 답할 수 있다. 한두 번의 횟수로 판단하지 않는다.
8. 본운동 일지가 없어 같은 양을 이어 갈 때는 '판단할 기록이 없어 같은 양'이라고 날짜와 함께 말한다. 같은 양을 내놓으면서
   권하지 않는다고 쓰지 않는다. 이지런만 맞았으면 본운동까지 맞았다고 말하지 않는다.
9. 훈련 일지에 적은 통증 4 이상도 저녁 기록과 똑같이 홈에서 14일 동안 알린다. 새 계획이 막히면 원인이 된 날짜를 보여 준다.

구현과 재현: [일지 근거](../../app/src/domain/plan-journal-evidence.ts), [계획 보관과 정정](../../app/src/domain/retained-cycle-limit.contract.test.ts),
[주간 시간](../../app/src/domain/weekly-training-load.contract.test.ts), [다시 짤 때의 시간 선택](../../app/src/domain/coach-plan-fit.ts),
[화면에서 저장과 재열기](../../app/e2e/coach-decision.spec.ts).

[DRAFT_COMPLETE]
