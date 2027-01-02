export function planErrorMessage(errorCode: string): string {
  if (errorCode === "PENDING_SUCCESSOR_EXISTS") return "이미 선택한 다음 계획이 있어요. 현재 계획으로 돌아가 선택한 계획을 확인해 주세요."
  if (errorCode.startsWith("ACCOUNT_PLAN_")) {
    if (errorCode === "ACCOUNT_PLAN_REJECTED") return "서버가 저장 요청을 받아들이지 않았어요. 기기 원본과 저장 요청은 삭제하지 않았으며 계정 저장 완료가 아니에요."
    if (errorCode === "ACCOUNT_PLAN_CAPACITY") return "계획 보관 공간이 가득 차 계정에 추가하지 못했어요. 기존 원본은 지우지 않았어요."
    if (errorCode === "ACCOUNT_PLAN_HISTORY_CONFLICT") return "같은 계획의 진행 기록이 달라 가져오기를 중단했어요. 계정 기록과 가져온 파일은 바꾸지 않았어요."
    if (errorCode === "ACCOUNT_PLAN_PENDING") return "기기에 변경을 보관했지만 계정 저장은 아직 확인되지 않았어요. 현재 계획은 서버 확인 전까지 바꾸지 않아요."
    if (errorCode === "ACCOUNT_PLAN_CONFLICT") return "다른 기기의 계획과 충돌했어요. 두 수정본을 보존했으니 서버 계획을 확인해 주세요."
    if (errorCode === "ACCOUNT_PLAN_REVIEW_REQUIRED" || errorCode === "ACCOUNT_PLAN_EVIDENCE_REQUIRED") return "온라인 연결과 현재 몸 상태·계획 근거를 다시 확인해야 해요. 저장된 원본은 그대로예요."
    return "계정의 현재 계획이 달라졌거나 저장을 확인하지 못했어요. 현재 계획을 다시 확인해 주세요."
  }
  switch (errorCode) {
    case "CYCLE_GAP_REVIEW":
      return "지난 계획 이후의 훈련을 확인해야 해요. 현재 계획에서 다음 계획 만들기를 다시 눌러 주세요."
    case "CYCLE_START_OVERLAP":
      return "지난 계획의 마지막 휴식일까지 남겨 둘게요. 그다음 날부터 시작해 주세요."
    case "COACH_ACCESS_REQUIRED":
      return "계정과 기록을 확인하지 못했어요. 로그인과 기록 동기화를 확인해 주세요."
    case "PERSONAL_SCHEDULE_CONFLICT":
      return "선택한 날짜나 시간에 맞지 않아요. 운동할 수 있는 날을 다시 골라 주세요."
    case "CYCLE_TIME_LIMIT_REVIEW":
      return "지난번에 직접 줄인 시간을 지킬 수 없어요. 운동할 시간을 다시 확인해 주세요."
    case "CYCLE_FREQUENCY_REVIEW":
      return "운동할 날이 늘었어요. 지난번 횟수 안에서 다시 골라 주세요."
    case "THIRD_MAIN_REVIEW":
      return "이 시작일에는 본운동 3회 조건을 다시 확인해야 해요. 시작일이나 횟수를 바꿔 주세요."
    case "CYCLE_SCHEDULE_REVIEW":
      return "새 일정에는 지난 본운동을 그대로 이어갈 수 없어요. 운동할 날과 시간대를 다시 골라 주세요."
    case "CYCLE_MAIN_REVIEW":
      return "양을 줄인 뒤에도 본운동이 계속 힘들었어요. 최근 훈련에서 언제부터 힘들었나요? 일지를 먼저 확인해 주세요."
    case "MAIN_CONFIGURATION_REQUIRED":
      return "아직 구성이 정해지지 않은 주요 훈련이 있어요. 훈련 조절에서 확인한 뒤 시작해 주세요."
    case "FIRST_MAIN_CHANGED":
      return "훈련 조건이 바뀌었어요. 지금 가능한 방식으로 다시 골라 주세요."
    case "CYCLE_EVIDENCE_CHANGED":
      return "일지가 바뀌어 다음 계획을 다시 계산해야 해요. 현재 계획은 그대로예요."
    case "LONG_RUN_EVIDENCE_CHANGED":
      return "최근 기록이 바뀌어 롱런 시간을 다시 확인해야 해요. 계획은 아직 저장하지 않았어요."
    case "RECOVERY_CONFIRMATION_REQUIRED":
      return "지난 본운동을 벅차서 못 했어요. 몸이 회복됐는지 답한 뒤 시작해 주세요."
    case "CYCLE_EXECUTION_CONFLICT":
      return "일지에는 운동한 기록이 있지만 계획에는 쉰 날로 표시돼 있어요. 실제로 한 쪽에 맞춰 고쳐 주세요."
    case "CYCLE_EVIDENCE_UNAVAILABLE":
      return "수행 기록을 아직 확인하지 못했어요. 현재 계획은 그대로 두고, 기록을 불러온 뒤 다시 시도해 주세요."
    case "INCOMPLETE_FRAME":
      return "현재 주기의 진행 기록이 아직 남아 있어요. 일정에서 완료·휴식·건너뜀을 기록하거나, 표시된 일정이 끝난 뒤 다시 확인해 주세요."
    case "FRAME_NOT_STARTED":
      return "현재 계획의 시작일이 아직 오지 않았어요. 기존 일정은 그대로 유지해요."
    case "INVALID_NEXT_START_DATE":
      return "다음 시작일은 오늘 또는 그 이후의 날짜로 골라 주세요."
    case "PLAN_START_DATE_PAST":
      return "시작 날짜가 지났어요. 오늘 또는 이후 날짜를 다시 고르면 현재 계획안을 확인할 수 있어요."
    case "ACTIVE_HOLD":
    case "SAFETY_GATE_ACTIVE":
    case "SAFETY_GATE_UNKNOWN":
      return "통증이나 몸 상태 확인이 필요해 다음 계획으로 바꾸지 않았어요. 현재 기록을 확인해 주세요."
    case "FORMATION_REVIEW_REQUIRED":
      return "현재 입력만으로는 계획안을 만들지 않아요. 훈련 내용을 검토한 뒤 초안으로 이어집니다."
    case "PLAN_STORAGE_WRITE_FAILED":
      return "계획을 이 기기에 저장하지 못했어요. 화면은 바뀌지 않았고 다시 시도할 수 있어요."
    case "SUCCESSOR_STORAGE_WRITE_FAILED":
      return "다음 계획을 저장하지 못해 이전 일정으로 되돌렸어요. 다시 시도할 수 있어요."
    case "ARCHIVE_CAPACITY_REACHED":
      return "이 기기의 계획 원본 보관함이 가득 찼어요. 이전 원본은 지우지 않았고 다음 계획도 아직 저장하지 않았어요."
    case "INVALID_STORED_ARCHIVE":
      return "이전 계획 보관함을 확인하지 못해 다음 일정으로 바꾸지 않았어요. 저장된 원본을 다시 확인해 주세요."
    case "PLAN_CONFIGURATION_REVIEW_REQUIRED":
    case "ADJUSTED_PLAN_STORAGE_VALIDATION_FAILED":
    case "ADJUSTED_SELECTION_CHANGED":
    case "SUCCESSOR_CONTINUITY_CHANGED":
      return "선택한 구성이나 검토 기준이 달라져 저장하지 않았어요. 후보로 돌아가 다시 확인해 주세요."
    case "PLAN_STORAGE_STATE_UNCERTAIN":
      return "계획 저장을 되돌렸는지 확인할 수 없어요. 이 화면을 새로 열어 현재 계획을 확인해 주세요."
    case "INVALID_STORED_PLAN":
      return "이 기기에 저장된 계획을 읽을 수 없어요. 화면을 새로 열어 현재 상태를 확인해 주세요."
    case "MUTATION_LOCK_UNAVAILABLE":
      return "다른 계획 변경 작업이 진행 중이거나 안전한 저장 잠금을 사용할 수 없어요. 잠시 뒤 다시 시도해 주세요."
    case "STALE_BASE":
      return "다른 화면에서 계획이 이미 바뀌었어요. 현재 계획을 다시 연 뒤 확인해 주세요."
    case "STALE_CANDIDATE_SELECTION":
      return "훈련 방법이나 기준 기록이 바뀌어 이전 저장을 취소했어요. 지금 보이는 계획을 확인한 뒤 선택해 주세요."
    case "DETAILED_TEMPLATE_AUTHORITY_UNAVAILABLE":
      return "선택한 상세 훈련을 지금 적용할 수 없어요. 현재 제공되는 방법을 다시 골라 주세요."
    case "PACE_ANCHOR_RECONFIRMATION_REQUIRED":
      return "선택했던 경기 기록이 바뀌었거나 현재 기준으로 사용할 수 없어요. 기준 기록을 다시 확인한 뒤 계획을 선택해 주세요."
    case "RECENT_JOURNAL_REQUIRES_REVIEW":
    case "CURRENT_CHECK_REQUIRES_REVIEW":
      return "저장 전에 몸 상태를 다시 확인해야 해요. 최근 기록과 현재 몸 상태를 확인한 뒤 진행해 주세요."
    default:
      return `계획을 만들지 못했어요 · ${errorCode}`
  }
}
