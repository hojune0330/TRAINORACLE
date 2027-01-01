import type { RacePlacementState } from "@impl/plan-generator/race-placement"

export function RacePlacementNotice({
  state,
}: {
  readonly state: RacePlacementState
}) {
  const content = racePlacementCopy(state)
  return (
    <section className="race-placement-notice" aria-label="목표 경기 반영 상태" role="status">
      <strong>{content.title}</strong>
      <p>{content.body}</p>
      {"targetRaceDate" in state && <small>선택한 날짜: {state.targetRaceDate}</small>}
    </section>
  )
}

export function racePlacementCopy(state: RacePlacementState): {
  readonly title: string
  readonly body: string
} {
  switch (state.kind) {
    case "NO_TARGET_RACE":
      return {
        title: "경기 날짜 없이 만든 일반 계획",
        body: "선택한 종목과 조건으로 만들었어요. 경기에 맞춰 날짜나 훈련량, 강도를 바꾸지 않았어요.",
      }
    case "TARGET_RACE_PREVIEW_ONLY_RETENTION_BLOCKED":
      return {
        title: "경기 날짜는 미리보기만 가능",
        body: "날짜 저장 권한과 적용할 경기 배치 기준이 없어요. 계획안을 저장하거나 시작할 수 없고 훈련 날짜와 내용, 양과 강도는 그대로예요.",
      }
    case "TARGET_RACE_STORED_FOR_LATER":
      return {
        title: "경기 날짜만 나중을 위해 보관",
        body: "경기가 이번 계획보다 뒤에 있어요. 훈련 날짜와 내용, 양과 강도는 그대로예요.",
      }
    case "RACE_PLACEMENT_ONLY":
      return {
        title: "훈련 날짜만 조정",
        body: "같은 종목과 계획 길이에 맞춰 날짜를 옮겼어요. 훈련 내용과 양, 강도는 그대로예요.",
      }
    case "GENERIC_PLACEMENT_NO_AUTHORITY":
      return {
        title: "적용 가능한 경기 배치 기준 없음",
        body: "이 종목과 계획 길이에 맞는 승인 기준이 없어 일반 일정을 유지해요. 훈련 내용과 양, 강도도 그대로예요.",
      }
  }
}
