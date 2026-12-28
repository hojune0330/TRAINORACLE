import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react"
import { z } from "zod"
import { RecordAction } from "./RecordUI"
import type { OpenGarminJournalRecord } from "./GarminConnectionPanel"
import { activeLocalAccount, localJournalScopeGeneration, onLocalJournalScopeChange } from "../domain/account/local-journal-ownership"
import { accountDeletionBoundaryState, onAccountDeletionBoundaryChange } from "../domain/account/account-deletion-boundary"
import { isStorageTransmissionHeld } from "../domain/account/storage-transmission-hold"
import { currentStorageConsentRevision } from "../domain/account/storage-consent-revision"
import type { CorosReceipt, DeviceSimilarity } from "../domain/import/coros-journal"
import { SimilarWorkoutNotice } from "./SimilarWorkoutNotice"

type Picker = { platform: "ios" | "android"; present: (allow: boolean) => Promise<unknown> }
function picker() {
  if (typeof window === "undefined") return null
  const api = (window as Window & { trainOracleWorkoutPicker?: Picker }).trainOracleWorkoutPicker
  const { protocol, hostname, port } = window.location
  return window === window.top && hostname === "localhost" && !port && api && typeof api.present === "function" &&
    ((protocol === "capacitor:" && api.platform === "ios") || (protocol === "https:" && api.platform === "android")) ? api : null
}
const summary = z.object({
  id: z.string().regex(/^[A-Za-z0-9._:-]{1,128}$/u),
  sport: z.enum(["달리기", "트레드밀", "걷기", "자전거", "근력 운동", "운동"]),
  startedAt: z.iso.datetime(), durationS: z.number().int().positive().max(2678400),
  distanceM: z.number().finite().positive().max(2000000).optional(),
}).strict()
export function parseHealthSelection(value: unknown, platform: Picker["platform"]) {
  const parsed = summary.safeParse(value)
  if (!parsed.success || (platform === "ios" ? parsed.data.sport !== "달리기" : parsed.data.distanceM !== undefined)) return null
  const age = Date.now() - Date.parse(parsed.data.startedAt)
  return age >= 0 && age <= 31 * 86400000 ? parsed.data : null
}

type Props = { ownerId: string | null; onOpenAccount?: () => void; onOpenJournalRecord?: OpenGarminJournalRecord }
export function useHealthWorkoutPicker() {
  const [api, setApi] = useState(picker)
  useEffect(() => {
    const update = () => setApi(picker())
    window.addEventListener("trainoracle:workout-ready", update)
    update()
    return () => window.removeEventListener("trainoracle:workout-ready", update)
  }, [])
  return api
}

export function HealthJournalPanel({ api, ...props }: Props & { api: Picker | null }) {
  return <div data-native-workout-slot="true" hidden={!api}>
    {api && <PickerPanel key={props.ownerId ?? "guest"} {...props} api={api} />}
  </div>
}

function PickerPanel({ api, ownerId, onOpenAccount, onOpenJournalRecord }: Props & { api: Picker }) {
  const ios = api.platform === "ios"
  const [message, setMessage] = useState("")
  const [receipt, setReceipt] = useState<{ record: CorosReceipt; live: () => boolean } | null>(null)
  const [review, setReview] = useState<DeviceSimilarity | null>(null)
  const [busy, setBusy] = useState(false)
  const [checking, setChecking] = useState(false)
  const token = useRef(0)
  const openAttempt = useRef(0)
  const [selection, setSelection] = useState<{ row: z.infer<typeof summary>; revision: number; live: () => boolean } | null>(null)
  const clear = useCallback(() => {
    token.current++
    setSelection(null)
    setReview(null)
    setReceipt(null)
    setBusy(false)
    setChecking(false)
    setMessage("")
  }, [])
  useLayoutEffect(() => {
    const off = onLocalJournalScopeChange(clear)
    const stop = onAccountDeletionBoundaryChange(user => { if (user === ownerId) clear() })
    window.addEventListener("pagehide", clear)
    return () => { token.current++; off(); stop(); window.removeEventListener("pagehide", clear) }
  }, [ownerId, clear])
  useLayoutEffect(() => {
    const validate = () => {
      if ((selection && !selection.live()) || (receipt && !receipt.live())) clear()
    }
    validate()
    window.addEventListener("storage", validate)
    window.addEventListener("focus", validate)
    document.addEventListener("visibilitychange", validate)
    return () => {
      window.removeEventListener("storage", validate)
      window.removeEventListener("focus", validate)
      document.removeEventListener("visibilitychange", validate)
    }
  })
  async function choose() {
    const ticket = ++token.current
    const generation = localJournalScopeGeneration()
    let revision = 0
    const sameOwner = () => ticket === token.current && !!ownerId && activeLocalAccount() === ownerId
      && generation === localJournalScopeGeneration() && !isStorageTransmissionHeld(ownerId)
      && accountDeletionBoundaryState(ownerId) === "OPEN"
    const live = () => sameOwner() && !!ownerId && revision > 0 && currentStorageConsentRevision(ownerId) === revision
    setBusy(true)
    setReceipt(null)
    setMessage("")
    try {
      if (ownerId && sameOwner()) {
        const { isAccountStoragePaused } = await import("../domain/account/storage-consent")
        if (!isAccountStoragePaused(ownerId)) revision = currentStorageConsentRevision(ownerId)
      }
      if (ticket !== token.current || document.visibilityState !== "visible") return
      const result = await api.present(live())
      if (ticket !== token.current || result == null) return
      const row = parseHealthSelection(result, api.platform)
      if (!row) setMessage("운동 정보를 읽지 못했어요. 최근 30일 안에 한 운동을 다시 선택해 주세요.")
      else if (live()) setSelection({ row, revision, live })
      else setMessage("저장할 수 없어요. 계정과 운동 기록 보관 설정을 확인해 주세요.")
    } catch { if (ticket === token.current) setMessage("운동 화면을 열지 못했어요. 다시 시도해 주세요.") }
    finally { if (ticket === token.current) setBusy(false) }
  }
  async function save() {
    if (!selection || !ownerId || busy) return
    if (!selection.live()) return clear()
    const ticket = token.current
    setBusy(true)
    setMessage("")
    try {
      const { saveDeviceRows, checkDeviceRows } = await import("../domain/import/coros-journal")
      if (ticket !== token.current) return
      if (!selection.live() || document.visibilityState !== "visible") return clear()
      const args = [ios ? "HEALTHKIT" : "HEALTH_CONNECT", ownerId, selection.revision, [selection.row], selection.live] as const
      const result = checking ? await checkDeviceRows(...args)
        : review ? await saveDeviceRows(...args, review) : await saveDeviceRows(...args)
      if (ticket !== token.current) return
      if (!selection.live()) return clear()
      if (result?.notStarted) {
        setMessage(checking ? "저장 상태를 확인하지 못했어요. 다시 확인해 주세요."
          : "연결을 확인하지 못해 저장을 시작하지 않았어요. 다시 시도해 주세요.")
        return
      }
      setReview(null)
      if (!result || result.pending || result.reasons?.unconfirmed) {
        setChecking(true)
        setMessage(result?.pending ? "동기화 대기 중이에요." : "아직 일지에서 확인하지 못했어요. 연결과 기록 보관 설정을 확인해 주세요.")
        return
      }
      const { reasons } = result
      if (checking && (reasons.failed || reasons.similar)) {
        setMessage("아직 저장 여부를 확인하지 못했어요. 잠시 후 다시 확인해 주세요.")
        return
      }
      if (reasons.failed) { setMessage("저장하지 못했어요. 다시 시도해 주세요."); return }
      if (!checking && reasons.similar && !reasons.deleted && !reasons.conflict && !reasons.incomplete
        && !result.receipts.length && result.reviews?.length === 1) {
        const issued = result.reviews[0]
        if (issued && issued.rowId === selection.row.id && issued.matches.length) {
          setReview(issued)
          if (review) setMessage("일지 내용이 바뀌었어요. 다시 비교해 주세요.")
          return
        }
      }
      setChecking(false)
      setSelection(null)
      if (result.receipts[0]) {
        setReceipt({ record: result.receipts[0], live: selection.live })
        setMessage("계정 일지에서 확인했어요.")
      }
      else setMessage(result.reasons.deleted ? "전에 삭제한 운동이라 다시 저장하지 않았어요."
        : result.reasons.similar ? "같은 날에 비슷한 운동이 있어 저장하지 않았어요."
        : result.reasons.conflict ? "기존 기록과 달라서 덮어쓰지 않았어요. 일지를 확인해 주세요."
        : "운동 정보가 부족해 저장하지 않았어요.")
    } catch {
      if (ticket === token.current) {
        if (!selection.live()) return clear()
        setReview(null)
        setChecking(true)
        setMessage("저장 결과를 확인하지 못했어요. 일지를 확인해 주세요.")
      }
    } finally { if (ticket === token.current) setBusy(false) }
  }
  async function openJournal() {
    if (!receipt || !ownerId || !onOpenJournalRecord || busy) return
    if (!receipt.live()) return clear()
    const ticket = token.current
    setBusy(true)
    setMessage("")
    const unavailable = "일지를 열지 못했어요. 잠시 후 다시 시도해 주세요."
    const attempt = ++openAttempt.current
    try {
      const { isAccountStoragePaused } = await import("../domain/account/storage-consent")
      // Draft review may call this guard again after the open promise resolves.
      const current = () => attempt === openAttempt.current && ticket === token.current && receipt.live()
        && !isAccountStoragePaused(ownerId) && document.visibilityState === "visible"
      if (!current()) { if (ticket === token.current) clear(); return }
      const { date, id } = receipt.record
      let result
      try { result = await onOpenJournalRecord(date, id, current) }
      catch { result = "UNAVAILABLE" }
      if (!current()) { if (ticket === token.current) clear(); return }
      if (result === "UNAVAILABLE") {
        openAttempt.current++
        setMessage(unavailable)
      }
      if (result === "DRAFT_REVIEW") setMessage("작성 중인 일지를 먼저 확인해 주세요.")
    } catch {
      if (ticket === token.current) {
        clear()
        setMessage(unavailable)
      }
    } finally {
      if (ticket === token.current) setBusy(false)
    }
  }
  return <section className="coros-panel" aria-busy={busy}>
    <h3>{ios ? "Apple 건강" : "삼성 헬스와 Health Connect"}</h3>
    {message && <p role="status">{message}</p>}
    {selection ? <>
      {!review && <p>{new Date(selection.row.startedAt).toLocaleDateString("ko-KR")} {selection.row.sport} {Math.floor(selection.row.durationS / 60)}분 {selection.row.durationS % 60}초
        {selection.row.distanceM != null && " " + selection.row.distanceM / 1000 + " km"}</p>}
      {!checking && <p>내 계정에 저장할 정보는 운동 날짜, 종류, 소요 시간{ios && selection.row.distanceM != null ? ", 거리" : ""}입니다. 심박과 위치는 보내지 않아요. 저장한 운동은 일지에서 삭제할 수 있어요.</p>}
      {review && <SimilarWorkoutNotice review={review} row={selection.row} />}
      <RecordAction disabled={busy} onClick={event => { if (event.isTrusted && document.visibilityState === "visible") void save() }}>
        {checking ? "저장 상태 확인" : review ? "다른 운동이에요, 저장" : "동의하고 계정 일지에 저장"}
      </RecordAction>
      <RecordAction priority="secondary" disabled={busy} onClick={clear}>{checking ? "닫기" : "취소"}</RecordAction>
    </> : <>
      <RecordAction disabled={busy} onClick={event => { if (event.isTrusted && document.visibilityState === "visible") void choose() }}>
        {ios ? "이 기기의 달리기 보기" : "이 기기의 운동 보기"}
      </RecordAction>
      {receipt && onOpenJournalRecord && <RecordAction disabled={busy} onClick={event => {
        if (event.isTrusted && document.visibilityState === "visible") void openJournal()
      }}>일지 열기</RecordAction>}
      {(!ownerId || !currentStorageConsentRevision(ownerId)) && onOpenAccount &&
        <RecordAction priority="secondary" onClick={onOpenAccount}>계정과 기록 보관 설정 확인</RecordAction>}
    </>}
  </section>
}
