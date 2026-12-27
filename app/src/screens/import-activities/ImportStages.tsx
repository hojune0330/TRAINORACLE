import React from "react"
import { ArrowLeft, Upload } from "lucide-react"
import { ContextualIllustration } from "../../components/ContextualIllustration"
import { compactDate } from "../../domain/dates"
import type { BatchSummary, ImportReadResult, ReadProgress } from "./read-batch"
import type { ImportDraft, ImportSaveIntent, ImportSaveResult } from "../../domain/import/import-draft"
import { mono, secondaryBtn } from "./styles"
import { TermHelp } from "../../components/TermHelp"
import { InfoDisclosure } from "../../components/InfoDisclosure"
import { accountJournalRecordsEnabled } from "../../domain/account/account-journal-record-service"
import { fileAnalysisFormats } from "../../domain/import/file-analysis-policy"
import { FileObservationReview } from "./FileObservationReview"
import { ImportedActivityFacts, importedActivityFactLabels } from "./ImportedActivityFacts"
import { ImportedActivityDetail } from "../../components/ImportedActivityDetail"
import type { ImportedActivity } from "../../domain/import/activity-file"
import "./file-analysis.css"
import { RecordAction, RecordChoice, RecordNotice, RecordStateList } from "../../components/RecordUI"
import "../../components/next-action.css"

export type ReadFailure = "unreadable" | "unsupported-format" | "empty" | "too-large" | "too-many-records" | "too-many-segments" | "cancelled" | "account-unavailable"
  | "batch-empty" | "batch-limit" | "batch-unreadable" | null

export function PickStage({ busy, failure, progress, fileInputRef, onFile, onCancel }: {
  readonly busy: boolean
  readonly failure: ReadFailure
  readonly progress?: ReadProgress
  readonly fileInputRef: React.RefObject<HTMLInputElement>
  readonly onFile: (files: readonly File[]) => void | Promise<void>
  readonly onCancel: () => void
}) {
  const [source, setSource] = React.useState<"" | "garmin" | "coros" | "health">("")
  const [preparationOpen, setPreparationOpen] = React.useState(false)
  const preparationHeading = React.useRef<HTMLHeadingElement>(null)
  const preparationButton = React.useRef<HTMLButtonElement>(null)
  React.useEffect(() => {
    if (preparationOpen) preparationHeading.current?.focus()
  }, [preparationOpen, source])
  const failureRef = React.useRef<HTMLDivElement>(null)
  // The result of choosing a file must be on screen, wherever the page was scrolled.
  React.useEffect(() => { if (failure !== null) failureRef.current?.scrollIntoView?.({ block: "nearest" }) }, [failure])
  return (
    <div className="import-pick">
      {!busy && failure === null && <div className="contextual-entry-intro"><ContextualIllustration image="watch-file-v2" size="medium" /></div>}

      <RecordAction disabled={busy} onClick={() => fileInputRef.current?.click()}>
        <Upload size={18} aria-hidden="true" /> 파일이 있어요 · 바로 선택
      </RecordAction>
      {busy && (
        <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
          <p role="status" style={{ ...mono, fontSize: "var(--fs-body-sm)", color: "var(--ink-3)", margin: 0 }}>{progress?.checking ? "기존 일지와 대조 중이에요."
            : progress ? `파일 ${progress.files}개 확인, 운동 ${progress.activities}건 읽음` : "읽는 중…"}</p>
          <button type="button" onClick={onCancel} style={{ ...secondaryBtn, width: "auto", minHeight: 44 }}>
            가져오기 취소
          </button>
        </div>
      )}

      {failure !== null && (
        <div ref={failureRef}>
        <RecordNotice kind={failure === "empty" ? "empty" : failure === "cancelled" ? "blocked" : "error"} title={failure === "empty" ? "파일에 활동이 없어요" : failure === "cancelled" ? "가져오기를 취소했어요" : "파일을 확인해 주세요"} headingLevel={2} announce="assertive" data-testid="import-failure">
          <div style={{ ...mono, fontSize: "var(--fs-body)", color: "var(--ink)", lineHeight: 1.6 }}>
            {failure === "batch-empty" ? "FIT, TCX, GPX 운동 파일을 찾지 못했어요. ZIP에 운동 파일이 들어 있는지 확인해 주세요."
              : failure === "batch-limit" ? "한 번에 읽을 수 있는 크기나 개수를 넘었어요. ZIP을 풀고 운동 파일을 나눠 선택해 주세요."
              : failure === "batch-unreadable" ? "운동을 읽지 못했어요. 암호가 없고 손상되지 않은 ZIP이나 개별 운동 파일을 선택해 주세요."
              : failure === "unsupported-format" ? "아직 지원하지 않는 파일 형식이에요. 건강앱의 전체 ZIP·XML 백업 대신 개별 운동의 FIT·TCX·GPX 또는 지원하는 CSV·JSON을 골라 주세요." : failure === "account-unavailable" ? "계정 기록을 조회하지 못했어요. 연결과 로그인을 확인한 뒤 다시 시도해 주세요." : failure === "empty"
              ? "파일은 읽었지만 일지로 옮길 활동을 찾지 못했어요. 날짜·거리·시간이 비어 있는 파일일 수 있어요."
              : failure === "too-many-records" ? "한 파일에서 읽을 수 있는 운동은 1,000개까지예요. 기간을 나눠 내보내 주세요."
                : failure === "too-many-segments" ? "구간이나 위치 기록이 너무 많아요. 운동을 나눈 파일로 다시 골라 주세요."
              : failure === "too-large"
                ? "파일이 너무 커요. 10MB 이하 파일로 나누어 다시 골라 주세요."
                : failure === "cancelled"
                  ? "가져오기를 취소했어요. 같은 파일도 다시 고를 수 있어요."
                  : "이 파일을 읽지 못했어요. .fit, .csv, .json, .tcx 또는 .gpx 파일인지 확인해 주세요."}
            <br />기존 일지는 그대로 있어요.
          </div>
        </RecordNotice>
        </div>
      )}
      <p className="import-review__time-notice">Garmin에서 받은 ZIP을 그대로 선택하세요. FIT, TCX, GPX 파일은 여러 개를 한 번에 고를 수 있어요.</p>

      <section aria-label="운동 파일 준비" className="import-preparation">
        <button type="button" ref={preparationButton} className="app-choice-control import-preparation__toggle"
          disabled={busy} aria-expanded={preparationOpen} aria-controls="import-preparation-steps"
          onClick={() => setPreparationOpen(open => !open)}>파일 준비하기</button>
        {preparationOpen && <div id="import-preparation-steps">
        {source === "" ? <>
          <h2 ref={preparationHeading} tabIndex={-1}>어디에 기록이 있나요?</h2>
          <div className="import-preparation__choices app-choice-group" role="group" aria-label="기록이 있는 곳 선택">
            {([
              ["garmin", "Garmin · 가민"],
              ["coros", "COROS · 코로스"],
              ["health", "애플 건강·삼성 헬스"],
            ] as const).map(([value, label]) => <button key={value} type="button"
              className="app-choice-control app-choice-control--answer" disabled={busy}
              onClick={() => setSource(value)}>{label}</button>)}
          </div>
        </> : <>
          <button type="button" style={secondaryBtn} disabled={busy} onClick={() => setSource("")}>
            <ArrowLeft size={18} aria-hidden="true" /> 다른 기록 위치
          </button>
          <h2 ref={preparationHeading} tabIndex={-1}>{source === "garmin" ? "Garmin 파일 준비" : source === "coros" ? "COROS 파일 준비" : "건강앱 파일 준비"}</h2>
          {source === "health" ? <>
            <p>애플 건강·삼성 헬스의 전체 ZIP·XML 백업은 아직 읽지 못해요.</p>
            <p>운동을 기록한 원래 서비스에서 개별 운동의 TCX·GPX를 내보낼 수 있는지 확인해 주세요. CSV·JSON도 지원하는 날짜·거리·시간 형식만 읽어요.</p>
            <p>지원 파일이 없으면 지금 가져오지 않아도 돼요. 수면·HRV 자동 연결은 제공하지 않아요.</p>
          </> : <ol>
            <li>{source === "garmin" ? "Garmin 계정에서 내 데이터를 내보내 ZIP 파일을 받거나 Garmin Connect에서 운동을 내보내세요." : "COROS에서 운동 기록을 열고 FIT, TCX 또는 GPX 파일로 내보내세요."}</li>
            <li>위에서 파일을 선택하세요. ZIP 안에서는 운동 파일만 읽어요.</li>
            <li>날짜와 거리를 확인한 뒤 원하는 기록만 저장하세요.</li>
          </ol>}
        </>}
        <button type="button" style={secondaryBtn} disabled={busy} onClick={() => {
          setPreparationOpen(false)
          preparationButton.current?.focus()
        }}>준비 안내 닫기</button>
        </div>}
        <p>계정 자동 연결 대신 파일을 가져와요. 원본 기록은 바뀌지 않아요.</p>
      </section>

      <div
        data-testid="import-privacy-notice"
      style={{ border: "1px solid var(--line)", background: "var(--surface)", padding: "10px 13px" }}
      >
        <div style={{ ...mono, fontSize: "var(--fs-caption)", fontWeight: 600, color: "var(--ink-3)", letterSpacing: "0.04em" }}>
          파일은 이 기기에서만 읽어요
        </div>
        <div style={{ ...mono, fontSize: "var(--fs-body-sm)", color: "var(--ink-2)", lineHeight: 1.65, marginTop: 5 }}>
          {accountJournalRecordsEnabled()
            ? "파일은 이 브라우저에서 읽어요. 저장을 눌러 확인한 기록만 현재 로그인한 계정의 암호화 보관 경로로 전송해요. 비밀 글은 공유·분석에서 제외해요."
            : <>고른 파일은 서버로 올라가지 않아요. 이 화면에서 내용을 읽어 일지 초안만
              만들고, <b>저장을 누른 것만</b> 이 브라우저의 일지에 들어가요.</>}
        </div>
      </div>

      <label htmlFor="import-file" hidden>
        가져올 운동 파일 선택
      </label>
      <input
        ref={fileInputRef}
        id="import-file"
        type="file"
        hidden
        multiple
        accept=".fit,.csv,.json,.tcx,.gpx,.zip,application/zip,application/x-zip-compressed,text/csv,application/json,application/xml,text/xml,application/octet-stream"
        disabled={busy}
        onChange={(event) => {
          const files = Array.from(event.currentTarget.files ?? [])
          event.currentTarget.value = ""
          if (files.length) void onFile(files)
        }}
      />
      <p className="import-preparation__formats">ZIP 최대 2GB, 운동 파일은 개당 10MB, 한 번에 최대 1,000건이에요. CSV와 JSON은 하나씩 선택하세요.</p>
      <div data-testid="oauth-status">
        <InfoDisclosure title="새 운동을 자동으로 가져오고 싶어요">
          <p>위의 자동연동에서 워치별 연결 가능 여부와 받은 기록을 확인할 수 있어요.</p>
        </InfoDisclosure>
      </div>
    </div>
  )
}

function BatchReport({ batch }: { readonly batch: Readonly<BatchSummary> }) {
  return <div className="import-review__time-notice" data-testid="batch-summary">
    <span>운동 파일 {batch.files}개를 읽었어요.</span>
    {batch.failed > 0 && <span> 읽지 못한 파일 {batch.failed}개.</span>}
    {batch.oversized > 0 && <span> 크기를 초과한 파일 {batch.oversized}개.</span>}
    {batch.ignored > 0 && <span> 지원 대상이 아닌 파일 {batch.ignored}개는 건너뛰었어요.</span>}
    {batch.limited && <p role="alert">한 번에 처리할 수 있는 기록 수나 용량을 넘어 일부만 읽었어요. 나머지는 ZIP을 풀고 파일을 나눠 선택해 주세요.</p>}
  </div>
}

export function ReviewStage({ drafts, result, selected, intents, onIntent, onToggle, onSelectNew, onSave, onRestart, onActivityChange, saving, busy = false }: {
  readonly saving?: string
  readonly busy?: boolean
  readonly drafts: readonly ImportDraft[]
  readonly result: ImportReadResult
  readonly selected: ReadonlySet<number>
  readonly intents: ReadonlyMap<number, ImportSaveIntent>
  readonly onIntent: (index: number, intent: ImportSaveIntent | undefined) => void
  readonly onToggle: (index: number) => void
  readonly onSelectNew?: (select: boolean) => void
  readonly onSave: () => void
  readonly onRestart: () => void
  readonly onActivityChange?: (index: number, activity: ImportedActivity) => void
}) {
  const allowed = accountJournalRecordsEnabled() ? fileAnalysisFormats() : []
  const canAnalyze = (activity: ImportedActivity) => allowed.some(format => format === (activity.observation?.format ?? result.format))
  const analysisEnabled = drafts.some(draft => canAnalyze(draft.activity))
  const [visible, setVisible] = React.useState(10)
  const duplicates = drafts.filter(draft => draft.duplicateOf !== null || draft.batchDuplicateOf !== undefined || !!draft.identityCandidates?.length).length
  const detailEnabled = drafts.some(draft => draft.activity.observation !== undefined)
  const chosenCount = drafts.filter((_, index) => selected.has(index)).length
  const [previewIndex, setPreviewIndex] = React.useState<number | null>(null)
  const excludedCount = drafts.filter((_, index) => selected.has(index) && intents.get(index)?.kind === "EXCLUDE").length
  const saveCount = chosenCount - excludedCount
  const needsChoice = (draft: ImportDraft, intent: ImportSaveIntent | undefined) => !intent
    || detailEnabled && draft.requiresIdentityChoice && intent.kind === "SAVE_SEPARATE" && !intent.confirmedSeparate
  const missingIntent = drafts.some((draft, index) => selected.has(index) && needsChoice(draft, intents.get(index)))
  return (
    <div className="import-review">
      <p className="import-review__intro">
        운동 <b>{drafts.length}건</b>을 읽었어요. 저장할 것만 골라 주세요.
      </p>
      <p className="import-review__selection" aria-live="polite">{drafts.length}건 중 <strong>{chosenCount}건 선택</strong> · 아직 저장 전</p>
      {result.batch && <BatchReport batch={result.batch} />}
      {result.batch && duplicates > 0 && <p className="import-review__time-notice">기존 일지나 이번에 고른 운동과 겹칠 수 있는 {duplicates}건은 처음에 선택하지 않았어요.</p>}
      {result.batch && onSelectNew && drafts.length > 1 && <div className="app-choice-group">
        <button type="button" className="app-choice-control" disabled={busy}
          onClick={() => onSelectNew(true)}>새 운동만 선택</button>
        <button type="button" className="app-choice-control" disabled={busy || chosenCount === 0}
          onClick={() => onSelectNew(false)}>전체 해제</button>
      </div>}
      {result.skipped > 0 && (
        <div data-testid="import-skipped" style={{ ...mono, fontSize: "var(--fs-body-sm)", color: "var(--ink-3)", lineHeight: 1.6, border: "1px solid var(--line)", padding: "9px 12px" }}>
          날짜나 기록을 읽지 못한 활동 {result.skipped}건은 목록에서 빠졌어요. 없는 값을 채워 넣지 않으려고 일부러 건너뛰어요.
        </div>
      )}
      {(result.issues?.length ?? 0) > 0 && <InfoDisclosure title="읽지 못한 수치와 확인할 항목">
        {result.issues?.map((issue, index) => <p key={`${issue.code}-${issue.activityIndex}-${index}`}>
          {issue.activityIndex === null ? "파일" : `운동 ${issue.activityIndex + 1}`} · {
            issue.code.includes("DISTANCE") ? "거리 누락 또는 형식 확인 필요"
              : issue.code.includes("DURATION") ? "시간 누락 또는 형식 확인 필요"
                : issue.code.includes("TIMEZONE") ? "시간대 확인 필요"
                  : issue.code.includes("DATE") ? "날짜 확인 필요"
                    : issue.code.includes("LIMIT") || issue.code === "FILE_TOO_LARGE" ? "읽을 수 있는 파일 크기·구간 수 초과"
                      : issue.code === "INVALID_SOURCE_ID" ? "원본 운동 ID를 확인하지 못함"
                        : issue.code === "UNSUPPORTED_FIT_FIELDS" ? "일부 FIT 확장 필드는 아직 해석하지 못함"
                          : issue.code === "UNASSIGNED_FIT_RECORD" ? "운동 구간에 대응되지 않은 FIT 표본 확인 필요"
                            : issue.code === "INVALID_SENSOR_VALUE" ? "센서 값의 형식 확인 필요"
                              : issue.code === "AMBIGUOUS_SENSOR_FIELD" ? "겹치는 센서 필드 확인 필요"
                        : "지원 형식·측정값 확인 필요"
          } · {issue.count}개
        </p>)}
        <p>읽지 못한 값은 추측해서 채우지 않아요. 원본 파일은 바뀌지 않아요.</p>
      </InfoDisclosure>}
      <div className="import-review__rows">
        {drafts.slice(0, visible).map((draft, index) => {
          const { activity } = draft
          const intent = intents.get(index)
          const facts = importedActivityFactLabels(activity)
          const sameStoredSource = detailEnabled && activity.observation?.sourceActivityId != null
            && draft.identityCandidates?.some(candidate => candidate.kind === "REUSE")
          const choiceLabel = `운동 ${index + 1}, ${compactDate(activity.date)} ${activity.name}, 거리 ${facts.distance}, ${facts.timeLabel} ${facts.duration}`
          const choiceValue = needsChoice(draft, intent) ? "" : intent?.kind === "SAVE_SEPARATE" ? "separate"
            : intent?.kind === "EXCLUDE" ? "exclude" : intent?.kind === "USE_EXISTING" ? `use:${intent.entryId}`
              : intent?.kind === "ADD_TO_EXISTING" ? intent.entryId : ""
          const choices = [
            { value: "", label: "저장 방식 선택" },
            { value: "separate", label: sameStoredSource ? "같은 원본의 저장 결과 확인" : "새 일지로 저장" },
            { value: "exclude", label: "이번 가져오기에서 제외" },
            ...(detailEnabled ? (draft.identityCandidates ?? []).filter(candidate => accountJournalRecordsEnabled() || candidate.kind !== "ATTACH").map(candidate => ({ value: `use:${candidate.id}`,
              disabled: candidate.kind === "CORRECTION",
              label: `${candidate.kind === "REUSE" ? "같은 기록으로 확인" : candidate.kind === "ATTACH" ? "기존 일지에 파일 근거 연결" : "기존 일지 정정 필요"} · ${candidate.activitySlot === "AM" ? "오전" : candidate.activitySlot === "PM" ? "오후" : "시간 미지정"} · ${candidate.title}`,
            })) : []),
            ...draft.reconciliationCandidates.map(candidate => ({ value: candidate.id,
              label: `기존 일지 보완 · ${candidate.activitySlot === "AM" ? "오전" : candidate.activitySlot === "PM" ? "오후" : "시간 미지정"} · ${candidate.title}` })),
          ]
          return (
            <RecordChoice key={`${activity.date}-${index}`} data-testid="import-draft-row" className="import-review__row" density="row"
              checked={selected.has(index)} onChange={() => onToggle(index)} inputLabel={`${choiceLabel} 가져오기`}
              title={activity.name} context={`운동 ${index + 1} · ${compactDate(activity.date)}`} busy={busy} disabled={busy} disabledReasonId="import-write-state">
                  {draft.duplicateOf !== null && (
                    <span data-testid="import-duplicate-flag" style={{
                      ...mono, fontSize: "var(--fs-body-sm)", color: "var(--ink)", lineHeight: 1.5, letterSpacing: "0.06em",
                      border: "1px solid var(--warn, var(--line))", padding: "1px 5px",
                    }}>이미 있는 것 같아요</span>
                  )}
                <ImportedActivityFacts activity={activity} showTimeNotice={false} compact />
                {activity.observation && <div>
                  <button type="button" className="import-review__preview" disabled={busy} aria-expanded={previewIndex === index}
                    onClick={() => setPreviewIndex(current => current === index ? null : index)}>
                    {previewIndex === index ? "상세 미리보기 닫기" : "저장 전 상세 보기"}
                  </button>
                  {previewIndex === index && <ImportedActivityDetail observation={activity.observation} />}
                </div>}
                <select
                  disabled={busy || !selected.has(index)}
                  aria-label={`${choiceLabel} 저장 방식`}
                  value={choiceValue}
                  onChange={(event) => {
                    const value = event.target.value
                    const target = draft.reconciliationCandidates.find((candidate) => candidate.id === value)
                    const identity = draft.identityCandidates?.find(candidate => `use:${candidate.id}` === value && candidate.kind !== "CORRECTION")
                    onIntent(index, value === "separate" ? { kind: "SAVE_SEPARATE", confirmedSeparate: true }
                      : value === "exclude" ? { kind: "EXCLUDE" }
                      : detailEnabled && identity ? { kind: "USE_EXISTING", entryId: identity.id, expectedSavedAt: identity.savedAt }
                      : target === undefined ? undefined
                        : { kind: "ADD_TO_EXISTING", entryId: target.id, expectedSavedAt: target.savedAt })
                  }}
                  style={{ width: "100%", minWidth: 0, minHeight: 44, boxSizing: "border-box", marginTop: "var(--space-2)",
                    border: "1px solid var(--line)", borderRadius: "var(--r-action)", background: "var(--surface)", color: "var(--ink)",
                    padding: "var(--space-2) var(--space-3)", fontFamily: "var(--sans)", fontSize: "var(--fs-body-sm)" }}
                >
                  {choices.map(choice => <option key={choice.value} value={choice.value}
                    disabled={"disabled" in choice && choice.disabled}>{choice.label}</option>)}
                </select>
                {choiceValue !== "" && choiceValue !== "separate" && <p className="import-review__intent" aria-hidden="true">
                  {choices.find(choice => choice.value === choiceValue)?.label}
                </p>}
                {sameStoredSource && <p>이미 보관한 원본과 같은 기록이에요. 다시 확인해도 새 일지로 중복 저장하지 않아요.</p>}
                {detailEnabled && draft.batchDuplicateOf !== undefined && <p style={{ fontSize: "var(--fs-body-sm)", color: "var(--ink-3)", lineHeight: 1.6 }}>
                  운동 {draft.batchDuplicateOf + 1}과 시작 시각이나 기록이 같아요. 서로 다른 운동인지 확인해 주세요.
                </p>}
                {detailEnabled && draft.identityCandidates?.some(candidate => candidate.kind === "CORRECTION")
                  && <p style={{ fontSize: "var(--fs-body-sm)", color: "var(--ink-3)", lineHeight: 1.6 }}>기존 원본 기록과 값이 달라요. 같은 운동이면 기존 일지에서 정정해 주세요.</p>}
                {canAnalyze(activity) && onActivityChange && <FileObservationReview activity={activity} disabled={busy}
                  onChange={next => onActivityChange(index, next)} />}
            </RecordChoice>
          )
        })}
      </div>
      {visible < drafts.length && <RecordAction priority="secondary" disabled={busy} onClick={() => setVisible(n => n + 20)}>
        운동 더 보기 ({visible}/{drafts.length}건)
      </RecordAction>}
      <p style={{ fontFamily: "var(--sans)", fontSize: "var(--fs-body-sm)", color: "var(--ink-2)", lineHeight: 1.6, margin: 0 }}>
        {analysisEnabled ? "가져오기만으로 최고기록·훈련 목표·강도는 바뀌지 않아요." : "새 일지는 읽기 전용이에요. 가져온 숫자는 주간 통계·추이·훈련계획에는 들어가지 않아요."}
      </p>
      <div className="import-review__save">
      <RecordAction disabled={busy || chosenCount === 0 || missingIntent} onClick={onSave}>
        {chosenCount === 0 ? "저장할 활동을 골라 주세요" : missingIntent ? "저장 방식을 골라 주세요"
          : saveCount === 0 ? `고른 ${excludedCount}건 가져오기에서 제외`
            : excludedCount > 0 ? `${saveCount}건 저장 · ${excludedCount}건 제외` : `고른 ${saveCount}건 일지에 저장`}
      </RecordAction>
      {busy && <p id="import-write-state" role="status">{saving ?? (accountJournalRecordsEnabled() ? "계정 저장 확인 중" : "이 브라우저에 저장 중")}</p>}
      </div>
      {drafts.some(({ activity }) => {
        const { file, meaning } = importedActivityFactLabels(activity)
        return file && (meaning === "UNKNOWN" || meaning === "SOURCE_DEFINED")
      }) && <p className="import-review__time-notice">시간 종류를 몰라도 저장할 수 있어요. 시간 비교와 페이스 계산은 보류해요.</p>}
      <InfoDisclosure title="수정·분석 범위">
        <p>기존 일지를 보완하면 힘든 정도(RPE<TermHelp term="rpe" />)와 메모는 계속 수정할 수 있어요.</p>
        {analysisEnabled && <p>파일 기록은 오라클의 파일 분석에서 수정할 수 있어요.</p>}
        <p>{analysisEnabled
          ? "계정에 저장된 달리기 거리는 누적 거리에 포함해요. 시간과 페이스는 시간의 뜻을 확인한 항목끼리만 비교해요."
          : "가져온 숫자를 다시 입력해서 분석에 넣을 필요는 없어요. 저장한 거리·시간은 오라클의 가져온 기록에서 먼저 볼 수 있어요."}</p>
      </InfoDisclosure>
      <RecordAction priority="secondary" disabled={busy} onClick={onRestart}>다른 파일 고르기</RecordAction>
    </div>
  )
}

export function SavedStage({ outcome, saving, batch, analysisAvailable = false, onOpenLog, onOpenEntry, onOpenAnalysis, onOpenSummary, onRestart, onReview, onRetry, busy = false }: {
  readonly busy?: boolean
  readonly analysisAvailable?: boolean
  readonly saving?: string
  readonly batch?: Readonly<BatchSummary>
  readonly onRetry?: () => void
  readonly onReview?: () => void
  readonly outcome: ImportSaveResult
  readonly onOpenLog?: () => void
  readonly onOpenEntry?: (date: string, entryId: string) => void
  readonly onOpenAnalysis?: () => void
  readonly onOpenSummary?: (() => void) | undefined
  readonly onRestart: () => void
}) {
  const confirmed = (outcome.account ?? 0) > 0
  const canAnalyze = confirmed && analysisAvailable
  const needsReview = (outcome.pending ?? 0) > 0 || outcome.failed > 0
    || (outcome.conflicts ?? 0) > 0 || Boolean(outcome.stopReason)
  const primaryAction = (outcome.conflicts ?? 0) > 0 && onReview ? "review" : needsReview
    ? onRetry ? "retry" : confirmed && onOpenSummary ? "summary" : onOpenLog ? "log" : "restart"
    : canAnalyze && onOpenAnalysis ? "analysis" : confirmed && onOpenSummary ? "summary"
      : onOpenLog ? "log" : onRetry ? "retry" : "restart"
  const actions = [
    { id: "analysis", label: "전체 가져온 기록 분석", onClick: canAnalyze ? onOpenAnalysis : undefined },
    { id: "summary", label: "가져온 기록 보기", onClick: confirmed ? onOpenSummary : undefined },
    { id: "retry", label: "저장 다시 시도", onClick: needsReview ? onRetry : undefined },
    { id: "review", label: "원래 파일 다시 검토", onClick: needsReview ? onReview : undefined },
    { id: "log", label: "일지에서 확인하기", onClick: onOpenLog },
    { id: "restart", label: "파일 더 가져오기", onClick: onRestart },
  ].filter(action => action.onClick)
  const renderAction = (action: typeof actions[number]) => <RecordAction key={action.id}
    priority={primaryAction === action.id ? "primary" : "secondary"}
    disabled={busy} onClick={action.onClick}>{action.label}</RecordAction>
  if (outcome.account !== undefined) return <div className="next-action-result import-result" data-testid="import-saved" role="status">
    <h2>계정 가져오기 결과</h2>
    {saving && <p>{saving}</p>}
    {batch && <BatchReport batch={batch} />}
    <ul className="import-result__counts" aria-label="저장 상태별 기록 수">
      <li><span>계정에 저장됨</span>{" "}<strong>{outcome.account}건</strong></li>
      {(outcome.pending ?? 0) > 0 && <li data-attention="true"><span>저장 확인 대기</span>{" "}<strong>{outcome.pending}건</strong></li>}
      {(outcome.conflicts ?? 0) > 0 && <li data-attention="true"><span>충돌 확인</span>{" "}<strong>{outcome.conflicts}건</strong></li>}
      {outcome.failed > 0 && <li data-attention="true"><span>실패</span>{" "}<strong>{outcome.failed}건</strong></li>}
    </ul>
    {((outcome.reused ?? 0) > 0 || (outcome.excluded ?? 0) > 0) && <p>기존 기록 확인 {outcome.reused ?? 0}건 · 가져오기 제외 {outcome.excluded ?? 0}건</p>}
    <p>원본 파일은 그대로 보관해 주세요.</p>
    {(outcome.pending ?? 0) > 0 && <RecordNotice kind="unknown" title="계정 저장 여부를 아직 확인하지 못했어요"><p>같은 저장 요청으로 다시 시도해요.</p></RecordNotice>}
    {(outcome.conflicts ?? 0) > 0 && <RecordNotice kind="conflict" title="다른 수정본 확인 필요"><p>기존 일지와 다른 내용이 있어요. 원래 파일을 다시 검토해 저장할 운동과 방식을 골라 주세요.</p></RecordNotice>}
    {needsReview && <p>아래에는 계정 저장이 확인된 일지만 표시해요.</p>}
    {outcome.stopReason && <p role="alert">{outcome.stopReason === "DETAIL_CAPACITY_EXCEEDED"
      ? "상세 기록이 현재 계정 저장 용량을 넘었어요. 일부 값만 줄여 저장하지 않았어요. 원본 파일을 보관하고, 원래 파일 검토 화면에서 상세를 확인해 주세요."
      : "나머지 저장을 멈췄어요. 이미 저장된 기록은 그대로 있어요. 연결·로그인·앱 업데이트 상태를 확인한 뒤 다시 시도해 주세요."}</p>}
    {confirmed && onOpenEntry && (outcome.confirmedEntries?.length ?? 0) > 0 && <ul className="import-confirmed-entries" aria-label="계정 저장이 확인된 일지">
      {outcome.confirmedEntries!.map((entry, index) => <li key={entry.id}><button type="button" disabled={busy}
        aria-label={`${compactDate(entry.date)} 저장한 일지 열기 · 확인된 일지 ${index + 1}`}
        onClick={() => onOpenEntry(entry.date, entry.id)}><span>{compactDate(entry.date)} · 확인된 일지 {index + 1}</span><strong>저장한 일지 열기</strong></button></li>)}
    </ul>}
    <div className="next-action-group">
      {actions.filter(action => action.id === primaryAction).map(renderAction)}
      <div className="next-action-alternatives">
        {actions.filter(action => action.id !== primaryAction).map(renderAction)}
      </div>
    </div>
  </div>
  const completed = outcome.saved + (outcome.merged ?? 0) + (outcome.reused ?? 0)
  const onlyExcluded = completed === 0 && (outcome.excluded ?? 0) > 0
    && outcome.failed === 0 && (outcome.conflicts ?? 0) === 0 && !outcome.stopReason
  const resultLabel = onlyExcluded ? "가져오기 제외 완료" : completed === 0
    ? "가져오기 실패"
    : outcome.failed > 0 || (outcome.conflicts ?? 0) > 0
      ? "일부 완료"
      : "가져오기 완료"
  return (
    <div style={{ marginTop: 20, display: "flex", flexDirection: "column", gap: 14 }}>
      <div data-testid="import-saved" style={{ border: "1px solid var(--line)", borderRadius: "var(--r-task-surface)", background: "var(--surface)", padding: "14px 16px" }}>
        <div style={{ ...mono, fontSize: "var(--fs-body-sm)", color: "var(--ink-3)", lineHeight: 1.5, letterSpacing: "0.1em" }}>{resultLabel}</div>
        {batch && <BatchReport batch={batch} />}
        <div style={{ fontFamily: "var(--sans)", fontSize: "calc(16 * var(--app-px, 1px))", fontWeight: 500, marginTop: 5 }}>
          {onlyExcluded ? `${outcome.excluded}건 가져오기에서 제외` : <>새 일지 {outcome.saved}건 저장 · 기존 일지 {outcome.merged ?? 0}건 보완</>}
          {(outcome.reused ?? 0) > 0 && <p>이미 보관된 같은 기록 {outcome.reused}건을 확인했어요.</p>}
        </div>
        {completed > 0 && <RecordStateList label="파일 일지 보관 상태" items={[{ id: "device", state: { phase: "storage", status: "device" }, detail: "이 브라우저에 저장했어요. 계정에 동기화되지는 않아요." }]} />}
        {onlyExcluded && <div style={{ ...mono, fontSize: "var(--fs-body-sm)", color: "var(--ink-3)", lineHeight: 1.6, marginTop: 4 }}>
          새로 저장한 일지는 없어요. 기존 일지는 그대로예요.
        </div>}
        {!onlyExcluded && (outcome.excluded ?? 0) > 0 && <p>이번 가져오기에서 {outcome.excluded}건 제외했어요</p>}
        {(outcome.conflicts ?? 0) > 0 && (
          <div style={{ ...mono, fontSize: "var(--fs-body-sm)", color: "var(--ink-2)", lineHeight: 1.6, marginTop: 6 }}>
            {outcome.conflicts}건은 기존 일지가 변경됐거나 보완할 수 없는 상태라 합치지 않았어요. 기존 기록은 그대로예요.
          </div>
        )}
        {outcome.failed > 0 && (
          <div style={{ ...mono, fontSize: "var(--fs-body-sm)", color: "var(--pain-5)", lineHeight: 1.6, marginTop: 6 }}>
            {outcome.failed}건은 저장하지 못했어요 — 기기 저장 공간이 가득 찼을 수 있어요. 공간을 비운 뒤 다시 시도해 주세요.
          </div>
        )}
        {!onlyExcluded && <div style={{ ...mono, fontSize: "var(--fs-body-sm)", color: "var(--ink-3)", lineHeight: 1.65, marginTop: 8 }}>
          가져온 값에는 <b>가져옴</b> 표시가 붙어요. 기존 일지에 직접 입력한 RPE<TermHelp term="rpe" />는 분석에 쓸 수 있고, 가져온 값과 메모 원문은 분석에 포함되지 않아요.
        </div>}
      </div>
      {needsReview && onReview && <RecordAction disabled={busy} onClick={onReview}>원래 파일 다시 검토</RecordAction>}
      {onOpenSummary && completed > 0 && <RecordAction priority={needsReview && onReview ? "secondary" : "primary"} disabled={busy} onClick={onOpenSummary}>가져온 기록 보기</RecordAction>}
      {onOpenLog && <RecordAction priority={needsReview && onReview || onOpenSummary && completed > 0 ? "secondary" : "primary"} disabled={busy} onClick={onOpenLog}>일지에서 확인하기</RecordAction>}
      <RecordAction priority="secondary" disabled={busy} onClick={onRestart}>파일 더 가져오기</RecordAction>
    </div>
  )
}
