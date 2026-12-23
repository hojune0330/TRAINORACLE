import React from "react"
import { ActivityParseCancelled, parseActivityFileAsync } from "../domain/import/parse-activity-file-async"
import type { ActivityParseResult, ImportedActivity } from "../domain/import/activity-file"
import { buildImportDrafts, confirmImportDrafts, sameFileObservation } from "../domain/import/import-draft"
import type { ImportDraft, ImportDraftSelection, ImportFormat, ImportSaveIntent, ImportSaveResult } from "../domain/import/import-draft"
import { PickStage, ReviewStage, SavedStage } from "./import-activities/ImportStages"
import type { ReadFailure } from "./import-activities/ImportStages"
import { mono, secondaryBtn } from "./import-activities/styles"
import { ActivityFileReadError, MAX_IMPORT_FILE_BYTES, readActivityFileText, readActivityFileBytes } from "./import-activities/read-file"
import { isZip, readActivityBatch, type ImportReadResult, type ReadProgress } from "./import-activities/read-batch"
import { useActiveContentScroll } from "../hooks/useActiveContentScroll"
import { useOrderedStepMotion } from "../hooks/useOrderedStepMotion"
import { accountJournalRecordsEnabled } from "../domain/account/account-journal-record-service"
import { buildAccountImportDrafts, createAccountImportConfirmation } from "../domain/import/account-import"
import { useImportOwnerScope } from "./import-activities/useImportOwnerScope"
import { fileAnalysisFormats } from "../domain/import/file-analysis-policy"
import { AppHeading } from "../components/AppHeading"
import { useTaskFlowBack } from "../hooks/useTaskFlowBack"
import { requestBrowserBackLayer } from "../navigation/browserNavigation"
import { readCurrentConfirmedAccountJournalProjection } from "../domain/account/account-journal-projection"
import { buildFileAnalysisReport } from "../domain/import/file-analysis"
import type { FileObservationV1 } from "../domain/import/file-observation"
import { localJournalScopeGeneration } from "../domain/account/local-journal-ownership"
import { captureReaderPosition, restoreReaderPosition, type ReaderPosition } from "../navigation/readerPosition"
import { useNavigationReturnFrame } from "../hooks/useNavigationReturnFrame"
import { DeviceConnections } from "./DeviceConnections"
import type { OpenGarminJournalRecord } from "../components/GarminConnectionPanel"
import { ArrowLeft, FileUp, Link2 } from "lucide-react"
import { ContextualIllustration } from "../components/ContextualIllustration"
import "./import-activities/import-method.css"

export type ImportMethod = "automatic" | "file"

type ImportAnalysisCandidate = {
  readonly format: ImportFormat
  readonly entryId: string | null
  readonly sourceObservationKey: string
  readonly contentRevisionFingerprint: string
  readonly sport: FileObservationV1["sport"] | null
  readonly durationMeaning: FileObservationV1["durationMeaning"] | null
}

type Stage =
  | { readonly step: "pick" }
  | { readonly step: "review"; readonly drafts: readonly ImportDraft[]; readonly result: ImportReadResult }
  | { readonly step: "saved"; readonly outcome: ImportSaveResult; readonly format: ImportFormat; readonly analysisCandidates: readonly ImportAnalysisCandidate[] }

function newActivityRows(drafts: readonly ImportDraft[]) {
  return drafts.flatMap((draft, index) => (
    draft.duplicateOf === null && draft.reconciliationCandidates.length === 0
      && !draft.requiresIdentityChoice && draft.batchDuplicateOf === undefined
      && !draft.identityCandidates?.length ? [index] : []
  ))
}

/** One shell/account lifetime, memory only. Never put file contents in history or storage. */
export type ImportReviewSession = {
  scope: number
  review: { readonly stage: Extract<Stage, { step: "review" }>; readonly selected: ReadonlySet<number>; readonly intents: ReadonlyMap<number, ImportSaveIntent> } | null
  position: ReaderPosition | null
}

export function ImportActivities({ onBack, onOpenLog, onOpenEntry, onOpenAnalysis, onOpenSummary, reviewSession, initialMethod = "automatic", onMethodChange, ownerId = null, onOpenAccount, onOpenJournalRecord }: {
  readonly onBack?: () => void
  readonly onOpenLog?: () => void
  readonly onOpenEntry?: (date: string, entryId: string) => void
  readonly onOpenAnalysis?: () => void
  readonly onOpenSummary?: () => void
  readonly reviewSession?: ImportReviewSession
  readonly initialMethod?: ImportMethod
  readonly onMethodChange?: (method: ImportMethod) => void
  readonly ownerId?: string | null
  readonly onOpenAccount?: () => void
  readonly onOpenJournalRecord?: OpenGarminJournalRecord
}) {
  const restored = React.useRef(reviewSession?.scope === localJournalScopeGeneration() ? reviewSession.review : null).current
  const [method, setMethod] = React.useState<ImportMethod>(restored ? "file" : initialMethod)
  const selectMethod = (next: ImportMethod) => { setMethod(next); onMethodChange?.(next) }
  const [connectionSubview, setConnectionSubview] = React.useState(false)
  const [stage, setStage] = React.useState<Stage>(restored?.stage ?? { step: "pick" })
  const [failure, setFailure] = React.useState<ReadFailure>(null)
  const [reviewError, setReviewError] = React.useState<string | null>(null)
  const [selected, setSelected] = React.useState<ReadonlySet<number>>(restored?.selected ?? new Set())
  const [intents, setIntents] = React.useState<ReadonlyMap<number, ImportSaveIntent>>(restored?.intents ?? new Map())
  const [busy, setBusy] = React.useState(false)
  const [progress, setProgress] = React.useState<ReadProgress>()
  const [saving, setSaving] = React.useState<string>()
  const busyRef = React.useRef(false)
  const confirmation = React.useRef<ReturnType<typeof createAccountImportConfirmation> | null>(null)
  const fileInputRef = React.useRef<HTMLInputElement>(null)
  const readControllerRef = React.useRef<AbortController | null>(null)
  const stageRef = React.useRef<HTMLDivElement>(null)
  const reviewSnapshot = React.useRef<Extract<Stage, { step: "review" }> | null>(null)
  const pageRef = React.useRef<HTMLDivElement>(null)
  const headingRef = React.useRef<HTMLHeadingElement>(null)
  const rememberReviewPosition = React.useCallback(() => {
    const page = pageRef.current
    if (!page || page.closest("[hidden]") || !reviewSession?.review || reviewSession.scope !== localJournalScopeGeneration()) return
    // Native Back can move focus before popstate. Retain the last control while it is active.
    if (page.contains(document.activeElement)) reviewSession.position = captureReaderPosition(page.closest<HTMLElement>(".app-scroll-region"))
  }, [reviewSession])
  React.useLayoutEffect(() => {
    const region = pageRef.current?.closest<HTMLElement>(".app-scroll-region")
    region?.addEventListener("scroll", rememberReviewPosition, { passive: true })
    return () => region?.removeEventListener("scroll", rememberReviewPosition)
  }, [rememberReviewPosition])
  const stageMotion = useOrderedStepMotion(stage.step, ["pick", "review", "saved"])
  useTaskFlowBack({ enabled: onBack !== undefined, busy, onBack: () => {
    const current = captureScope()
    rememberReviewPosition()
    // The shell's POP listener invalidates old return frames. Restore only after it ran.
    queueMicrotask(() => { if (current()) onBack?.() })
  } })
  useActiveContentScroll(stage.step, stageRef, stage.step === "saved" ? stageRef : undefined, true)
  useActiveContentScroll(restored ? null : "import-entry", pageRef, headingRef)
  const { schedule: restoreReviewPosition } = useNavigationReturnFrame()
  React.useLayoutEffect(() => {
    if (restored && reviewSession?.position) restoreReviewPosition(() => restoreReaderPosition(pageRef.current?.closest<HTMLElement>(".app-scroll-region") ?? null, reviewSession.position))
  }, [restored, reviewSession, restoreReviewPosition])
  React.useLayoutEffect(() => {
    if (!reviewSession || reviewSession.scope !== localJournalScopeGeneration()) return
    reviewSession.review = stage.step === "review" ? { stage, selected, intents }
      : stage.step === "pick" && reviewSnapshot.current ? { stage: reviewSnapshot.current, selected, intents } : null
  }, [stage, selected, intents, reviewSession])
  React.useLayoutEffect(() => () => {
    const region = pageRef.current?.closest<HTMLElement>(".app-scroll-region")
    if (region && pageRef.current?.contains(document.activeElement) && reviewSession?.review && reviewSession.scope === localJournalScopeGeneration()) {
      reviewSession.position = captureReaderPosition(region)
    }
  }, [reviewSession])
  const captureScope = useImportOwnerScope(() => {
    if (reviewSession) { reviewSession.scope = localJournalScopeGeneration(); reviewSession.review = null; reviewSession.position = null }
    readControllerRef.current?.abort(); readControllerRef.current = null
    confirmation.current?.dispose(); confirmation.current = null
    reviewSnapshot.current = null
    busyRef.current = false; setBusy(false); setStage({ step: "pick" }); setProgress(undefined); setSaving(undefined)
    setSelected(new Set()); setIntents(new Map()); setFailure(null); setReviewError(null)
  })

  React.useEffect(() => () => { readControllerRef.current?.abort(); confirmation.current?.dispose() }, [])

  const handleFile = async (files: readonly File[]) => {
    const file = files[0]
    if (!file || busyRef.current) return
    const batch = files.length > 1 || isZip(file.name)
    const current = captureScope()
    busyRef.current = true
    confirmation.current?.dispose(); confirmation.current = null
    setBusy(true)
    setFailure(null)
    setReviewError(null)
    setProgress(batch ? { files: 0, activities: 0 } : undefined)
    if (!batch && file.size > MAX_IMPORT_FILE_BYTES) {
      busyRef.current = false
      setBusy(false)
      setFailure("too-large")
      return
    }

    readControllerRef.current?.abort()
    const controller = new AbortController()
    readControllerRef.current = controller
    let parsed = false
    try {
      const result: ImportReadResult = batch ? await readActivityBatch(files, controller.signal, value => {
        if (current() && readControllerRef.current === controller) setProgress(value)
      }) : await parseActivityFileAsync(
        /\.fit$/i.test(file.name) ? await readActivityFileBytes(file, controller.signal) : await readActivityFileText(file, controller.signal),
        Intl.DateTimeFormat().resolvedOptions().timeZone, { observations: { csv: true, json: true, gpx: true } }, controller.signal,
      )
      if (!current() || controller.signal.aborted || readControllerRef.current !== controller) return
      parsed = true
      if (result.activities.length === 0) {
        const codes = result.issues?.map(issue => issue.code) ?? []
        setFailure(result.batch ? result.batch.limited || result.batch.oversized ? "batch-limit"
          : result.batch.failed ? "batch-unreadable" : "batch-empty"
          : codes.includes("FILE_TOO_LARGE") ? "too-large"
          : codes.includes("ACTIVITY_LIMIT_EXCEEDED") ? "too-many-records"
            : codes.includes("POINT_LIMIT_EXCEEDED") || codes.includes("LAP_LIMIT_EXCEEDED") ? "too-many-segments"
              : codes.includes("UNSUPPORTED_FORMAT") ? "unsupported-format"
              : codes.includes("INVALID_FILE") ? "unreadable"
                : result.skipped > 0 || result.format !== "unknown" ? "empty" : "unreadable")
        setStage({ step: "pick" }); return
      }
      if (batch) setProgress(value => value && { ...value, checking: true })
      const drafts = accountJournalRecordsEnabled()
        ? await buildAccountImportDrafts(result.activities) : buildImportDrafts(result.activities)
      if (!current() || controller.signal.aborted) return
      if (drafts === null) { setFailure("account-unavailable"); return }
      const separate = newActivityRows(drafts)
      setSelected(new Set(separate))
      setIntents(new Map(separate.map((index) => [index, { kind: "SAVE_SEPARATE" }])))
      reviewSnapshot.current = null
      setStage({ step: "review", drafts, result })
    } catch (error) {
      if (current() && readControllerRef.current === controller) {
        setFailure(error instanceof ActivityParseCancelled ? "cancelled" : error instanceof ActivityFileReadError ? error.kind
          : parsed ? "account-unavailable" : "unreadable")
      }
    }
    finally {
      if (current() && readControllerRef.current === controller) {
        if (readControllerRef.current === controller) readControllerRef.current = null
        busyRef.current = false; setBusy(false)
      }
    }
  }

  const cancelRead = () => {
    readControllerRef.current?.abort()
    readControllerRef.current = null
    setBusy(false)
    busyRef.current = false
    setFailure("cancelled")
  }

  const toggle = (index: number) => {
    setSelected((current) => {
      const next = new Set(current)
      if (next.has(index)) next.delete(index)
      else next.add(index)
      return next
    })
  }

  const handleSave = async () => {
    if (busyRef.current || stage.step !== "review") return
    const chosen: ImportDraftSelection[] = []
    for (const [index, draft] of stage.drafts.entries()) {
      if (!selected.has(index)) continue
      const intent = intents.get(index)
      if (intent === undefined) return
      if (draft.activity.observation && draft.requiresIdentityChoice && intent.kind === "SAVE_SEPARATE" && intent.confirmedSeparate !== true) return
      chosen.push({ draft, intent, format: draft.activity.observation?.format })
    }
    if (chosen.length === 0) return

    const format = importFormat(stage.result.format)
    const analysisCandidates = chosen.flatMap(({ draft, intent }): ImportAnalysisCandidate[] => {
      const observation = draft.activity.observation
      return intent.kind === "EXCLUDE" || !observation ? [] : [{
        format: observation.format,
        entryId: "entryId" in intent ? intent.entryId : null,
        sourceObservationKey: observation.sourceObservationKey,
        contentRevisionFingerprint: observation.contentRevisionFingerprint,
        sport: observation.confirmation?.sport ?? null,
        durationMeaning: observation.confirmation?.durationMeaning ?? null,
      }]
    })
    const current = captureScope()
    busyRef.current = true; setBusy(true)
    setReviewError(null)
    reviewSnapshot.current = stage
    const account = accountJournalRecordsEnabled()
    try {
      if (account) confirmation.current ??= createAccountImportConfirmation(chosen, format, (completed, total) => {
        if (current() && total > 1) setSaving(`${total}건 중 ${completed + 1}번째 기록 확인 중`)
      })
      const outcome = account ? await confirmation.current!.confirm() : confirmImportDrafts(chosen, format)
      if (!current() || !outcome) return
      setStage({ step: "saved", outcome, format, analysisCandidates })
    } catch {
      if (current()) setStage({ step: "saved", format, analysisCandidates, outcome: {
        ...(account ? { account: 0, pending: 0 } : {}), saved: 0, failed: chosen.length,
        total: chosen.length, stopReason: "SAVE_REJECTED",
      } })
    } finally { if (current()) { busyRef.current = false; setBusy(false); setSaving(undefined) } }
  }

  const changeActivity = async (index: number, activity: ImportedActivity) => {
    if (busyRef.current || stage.step !== "review") return
    const current = captureScope()
    busyRef.current = true; setBusy(true); setReviewError(null)
    try {
      const activities = stage.drafts.map((draft, row) => row === index ? activity : draft.activity)
      const drafts = accountJournalRecordsEnabled() ? await buildAccountImportDrafts(activities) : buildImportDrafts(activities)
      if (!current()) return
      if (!drafts) { setReviewError("계정 기록을 확인하지 못했어요. 앞서 고른 내용은 유지했어요. 다시 시도해 주세요."); return }
      setStage({ ...stage, drafts })
      const invalidRows: number[] = []
      const retained = new Map([...intents].filter(([row, intent]) => {
        if (row === index) return false
        if (intent.kind !== "USE_EXISTING" && intent.kind !== "ADD_TO_EXISTING") return true
        const previousDraft = stage.drafts[row], nextDraft = drafts[row]
        const before = previousDraft?.activity.observation, after = nextDraft?.activity.observation
        const sameActivity = before && after && before.sourceObservationKey === after.sourceObservationKey && sameFileObservation(before, after)
        const oldBase = previousDraft?.accountWriteBases?.[intent.entryId], newBase = nextDraft?.accountWriteBases?.[intent.entryId]
        const sameBase = oldBase?.revision === newBase?.revision && oldBase?.contentFingerprint === newBase?.contentFingerprint
        const previousKind = previousDraft?.identityCandidates?.find(candidate => candidate.id === intent.entryId)?.kind
        const candidates = intent.kind === "USE_EXISTING"
          ? nextDraft?.identityCandidates?.filter(candidate => candidate.kind !== "CORRECTION" && candidate.kind === previousKind)
          : nextDraft?.reconciliationCandidates
        const valid = sameActivity && sameBase && candidates?.some(candidate => candidate.id === intent.entryId && candidate.savedAt === intent.expectedSavedAt) === true
        if (!valid) invalidRows.push(row + 1)
        return valid
      }))
      setIntents(retained)
      if (invalidRows.length > 0) setReviewError(`운동 ${invalidRows.join(", ")}의 기존 일지가 바뀌었어요. 해당 운동의 저장 방식을 다시 골라 주세요. 나머지 선택은 유지했어요.`)
    } catch { if (current()) setReviewError("기록을 다시 확인하지 못했어요. 앞서 고른 내용은 유지했어요. 연결을 확인하고 다시 골라 주세요.") }
    finally { if (current()) { busyRef.current = false; setBusy(false) } }
  }

  const reviewSavedFile = async () => {
    const original = reviewSnapshot.current
    if (busyRef.current || !original) return
    const current = captureScope()
    busyRef.current = true; setBusy(true)
    try {
      const activities = original.drafts.map(draft => draft.activity)
      const drafts = accountJournalRecordsEnabled() ? await buildAccountImportDrafts(activities) : buildImportDrafts(activities)
      if (!current()) return
      if (!drafts) { setReviewError("기존 일지를 확인하지 못했어요. 저장 결과는 유지했어요. 다시 시도해 주세요."); return }
      confirmation.current?.dispose(); confirmation.current = null
      setSelected(new Set()); setIntents(new Map())
      setStage({ ...original, drafts })
      setReviewError("기존 일지와 다시 비교했어요. 저장할 운동과 방식을 새로 골라 주세요. 이미 저장된 기록은 그대로예요.")
    } catch {
      if (current()) setReviewError("기존 일지를 확인하지 못했어요. 저장 결과는 유지했어요. 다시 시도해 주세요.")
    } finally { if (current()) { busyRef.current = false; setBusy(false) } }
  }

  return (
    <div ref={pageRef} className="import-flow" onFocusCapture={rememberReviewPosition}>
      <header className="utility-header">
        {onBack && (
          <button
            type="button" onClick={() => { if (!requestBrowserBackLayer()) onBack?.() }} disabled={busy} aria-label="뒤로"
            title="뒤로"
          ><ArrowLeft size={21} aria-hidden="true" /></button>
        )}
        <div>
          <AppHeading ref={headingRef} tabIndex={-1} as="h1" variant="screen" accent className="import-activities__title">
            운동 가져오기
          </AppHeading>
        </div>
        {method === "automatic" && !connectionSubview && <ContextualIllustration image="watch-file-v2" />}
      </header>

      <div className="import-method app-choice-group" role="group" aria-label="운동 기록 가져오는 방법" hidden={connectionSubview}>
        <button type="button" className="app-choice-control" aria-pressed={method === "automatic"} disabled={busy} onClick={() => selectMethod("automatic")}>
          <Link2 size={20} aria-hidden="true" /><span>자동연동</span>
        </button>
        <button type="button" className="app-choice-control" aria-pressed={method === "file"} disabled={busy} onClick={() => selectMethod("file")}>
          <FileUp size={20} aria-hidden="true" /><span>파일 가져오기</span>
        </button>
      </div>

      {method === "automatic" ? <div className="import-method__automatic">
        {!connectionSubview && <p className="import-method__hint">
          {stage.step === "review"
            ? `파일 가져오기에서 운동 ${stage.drafts.length}건을 이어서 확인할 수 있어요.`
            : "워치별 연결 가능 여부를 확인하세요. 이전 운동은 파일로 가져올 수 있어요."}
        </p>}
        <DeviceConnections ownerId={ownerId} onOpenAccount={onOpenAccount} onOpenJournalRecord={onOpenJournalRecord}
          onSubviewChange={setConnectionSubview} showFileEntry={false} onOpenImport={() => selectMethod("file")} />
      </div> : <div
        key={stage.step}
        ref={stageRef}
        role={stage.step === "saved" ? "region" : undefined}
        aria-label={stage.step === "saved" ? "가져오기 결과" : undefined}
        tabIndex={stage.step === "saved" ? -1 : undefined}
        className="active-stage-content active-content-scroll-target"
        data-flow-direction={stageMotion}
      >
        <ol className="import-flow__steps" aria-label="기록 가져오기 순서">
          {([["pick", "파일 선택"], ["review", "운동 확인"], ["saved", "저장 결과"]] as const).map(([step, label], index) =>
            <li key={step} aria-current={stage.step === step ? "step" : undefined}><span aria-hidden="true">{index + 1}</span>{label}</li>)}
        </ol>
        {reviewError && <p role="alert">{reviewError}</p>}
        {stage.step === "pick" && (
          <>
          {reviewSnapshot.current && <button type="button" style={{ ...secondaryBtn, marginTop: "var(--space-4)" }} disabled={busy}
            onClick={() => { if (reviewSnapshot.current) { setFailure(null); setStage(reviewSnapshot.current) } }}>
            확인하던 운동 {reviewSnapshot.current.drafts.length}건 이어보기
          </button>}
          <PickStage
            busy={busy}
            progress={progress}
            failure={failure}
            fileInputRef={fileInputRef}
            onFile={handleFile}
            onCancel={cancelRead}
          />
          </>
        )}

        {stage.step === "review" && (
          <ReviewStage
            busy={busy}
            saving={saving}
            drafts={stage.drafts}
            result={stage.result}
            selected={selected}
            intents={intents}
            onIntent={(index, intent) => setIntents((current) => {
              const next = new Map(current)
              if (intent === undefined) next.delete(index)
              else next.set(index, intent)
              return next
            })}
            onToggle={toggle}
            onSelectNew={select => {
              const rows = select ? newActivityRows(stage.drafts) : []
              setSelected(new Set(rows))
              if (select) setIntents(previous => {
                const next = new Map(previous)
                for (const row of rows) next.set(row, { kind: "SAVE_SEPARATE" })
                return next
              })
            }}
            onActivityChange={(index, activity) => { void changeActivity(index, activity) }}
            onSave={handleSave}
            onRestart={() => { reviewSnapshot.current = stage; setStage({ step: "pick" }); setFailure(null) }}
          />
        )}

        {stage.step === "saved" && (
          <SavedStage
            busy={busy}
            onReview={() => { void reviewSavedFile() }}
            onRetry={confirmation.current ? async () => {
              if (busyRef.current) return
              const current = captureScope()
              busyRef.current = true; setBusy(true)
              setReviewError(null)
              try {
                const outcome = await confirmation.current!.confirm()
                if (current() && outcome) setStage({ ...stage, outcome })
              } catch { if (current()) setReviewError("저장 상태를 확인하지 못했어요. 기존 결과는 유지했어요. 다시 시도해 주세요.") }
              finally { if (current()) { busyRef.current = false; setBusy(false); setSaving(undefined) } }
            } : undefined}
            outcome={stage.outcome}
            saving={saving}
            batch={reviewSnapshot.current?.result.batch}
            analysisAvailable={hasConfirmedImportAnalysis(stage)}
            onOpenLog={onOpenLog}
            onOpenEntry={onOpenEntry}
            onOpenAnalysis={onOpenAnalysis}
            onOpenSummary={onOpenSummary}
            onRestart={() => {
              confirmation.current?.dispose(); confirmation.current = null; reviewSnapshot.current = null
              setStage({ step: "pick" }); setSelected(new Set()); setIntents(new Map()); setFailure(null); setReviewError(null)
            }}
          />
        )}
      </div>}
    </div>
  )
}

function importFormat(format: ActivityParseResult["format"]): ImportFormat {
  if (format === "csv" || format === "json" || format === "gpx" || format === "fit") return format
  return "tcx"
}

/** A different format's switch or a pending receipt cannot make this batch analysable. */
function hasConfirmedImportAnalysis({ outcome, analysisCandidates }: Extract<Stage, { step: "saved" }>): boolean {
  if ((outcome.account ?? 0) === 0) return false
  const allowedFormats = fileAnalysisFormats()
  const confirmed = readCurrentConfirmedAccountJournalProjection().filter(entry => entry.kind === "post-session"
    && allowedFormats.some(format => format === entry.fileObservation?.format) && analysisCandidates.some(candidate =>
      candidate.format === entry.fileObservation?.format && (candidate.entryId === null || candidate.entryId === entry.id)
      && candidate.sourceObservationKey === entry.fileObservation!.sourceObservationKey
      && candidate.contentRevisionFingerprint === entry.fileObservation!.contentRevisionFingerprint
      && candidate.sport === (entry.fileObservation!.confirmation?.sport ?? null)
      && candidate.durationMeaning === (entry.fileObservation!.confirmation?.durationMeaning ?? null)))
  const dates = confirmed.map(entry => entry.date).sort()
  const startDate = dates[0], endDate = dates.at(-1)
  if (startDate === undefined || endDate === undefined) return false
  return buildFileAnalysisReport(confirmed, { startDate, endDate, sourceContext: "ACCOUNT_CONFIRMED" }).includedSourceCount > 0
}
