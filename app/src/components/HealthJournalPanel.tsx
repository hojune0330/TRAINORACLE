import { useEffect, useRef, useState } from "react"
import { z } from "zod"
import { RecordAction } from "./RecordUI"
import type { OpenGarminJournalRecord } from "./GarminConnectionPanel"
import { activeLocalAccount, localJournalScopeGeneration, onLocalJournalScopeChange } from "../domain/account/local-journal-ownership"
import { accountDeletionBoundaryState, onAccountDeletionBoundaryChange } from "../domain/account/account-deletion-boundary"
import { isStorageTransmissionHeld } from "../domain/account/storage-transmission-hold"
import { currentStorageConsentRevision } from "../domain/account/storage-consent-revision"
import type { CorosReceipt } from "../domain/import/coros-journal"

type Picker = { platform: "ios" | "android"; present: (allow: boolean) => Promise<unknown> }
function picker() {
  if (typeof window === "undefined") return null
  const api = (window as Window & { trainOracleWorkoutPicker?: Picker }).trainOracleWorkoutPicker
  const { protocol, hostname, port } = window.location
  return window === window.top && hostname === "localhost" && !port && api &&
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
export function HealthJournalPanel(props: Props) {
  const [api, setApi] = useState(picker)
  useEffect(() => {
    const update = () => setApi(picker())
    window.addEventListener("trainoracle:workout-ready", update)
    update()
    return () => window.removeEventListener("trainoracle:workout-ready", update)
  }, [])
  return <div data-native-workout-slot="true" hidden={!api}>
    {api && <PickerPanel key={props.ownerId ?? "guest"} {...props} api={api} />}
  </div>
}

function PickerPanel({ api, ownerId, onOpenAccount, onOpenJournalRecord }: Props & { api: Picker }) {
  const ios = api.platform === "ios"
  const [message, setMessage] = useState("")
  const [receipt, setReceipt] = useState<CorosReceipt | null>(null)
  const [busy, setBusy] = useState(false)
  const token = useRef(0)
  const [selection, setSelection] = useState<{ row: z.infer<typeof summary>; revision: number; live: () => boolean } | null>(null)
  useEffect(() => {
    const clear = () => {
      token.current++
      setSelection(null)
      setReceipt(null)
      setBusy(false)
      setMessage("")
    }
    const off = onLocalJournalScopeChange(clear)
    const stop = onAccountDeletionBoundaryChange(user => { if (user === ownerId) clear() })
    window.addEventListener("pagehide", clear)
    return () => { token.current++; off(); stop(); window.removeEventListener("pagehide", clear) }
  }, [ownerId])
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
      if (row && live()) setSelection({ row, revision, live })
      else setMessage("저장할 수 없어요. 계정과 운동 기록 보관 설정을 확인해 주세요.")
    } catch { if (ticket === token.current) setMessage("운동 화면을 열지 못했어요. 다시 시도해 주세요.") }
    finally { if (ticket === token.current) setBusy(false) }
  }
  async function save() {
    if (!selection || !ownerId || busy) return
    const ticket = token.current
    setBusy(true)
    try {
      const { saveDeviceRows } = await import("../domain/import/coros-journal")
      const result = await saveDeviceRows(ios ? "HEALTHKIT" : "HEALTH_CONNECT", ownerId, selection.revision, [selection.row], selection.live)
      if (ticket !== token.current) return
      const confirmed = selection.live() && result?.receipts[0]
      if (confirmed) { setReceipt(confirmed); setMessage("계정 일지에서 확인했어요.") }
      else setMessage(result?.pending ? "동기화 대기 중이에요." : result?.held
        ? "비슷하거나 삭제한 기록이 있는지 일지를 확인해 주세요." : "저장을 확인하지 못했어요. 계정의 기록 보관 설정을 확인해 주세요.")
    } catch { if (ticket === token.current) setMessage("저장 결과를 확인하지 못했어요. 일지를 확인해 주세요.") }
    finally { if (ticket === token.current) { setBusy(false); setSelection(null) } }
  }
  return <section className="coros-panel" aria-busy={busy}>
    <h3>{ios ? "Apple 건강" : "삼성 헬스와 Health Connect"}</h3>
    {message && <p role="status">{message}</p>}
    {selection ? <>
      <p>{new Date(selection.row.startedAt).toLocaleDateString("ko-KR")} {selection.row.sport} {Math.floor(selection.row.durationS / 60)}분 {selection.row.durationS % 60}초
        {selection.row.distanceM != null && " " + selection.row.distanceM / 1000 + " km"}</p>
      <p>내 계정에 저장할 정보는 운동 날짜, 종류, 소요 시간{ios && selection.row.distanceM != null ? ", 거리" : ""}입니다. 심박과 위치는 보내지 않아요. 저장한 운동은 일지에서 삭제할 수 있어요.</p>
      <RecordAction disabled={busy} onClick={event => { if (event.isTrusted && document.visibilityState === "visible") void save() }}>동의하고 계정 일지에 저장</RecordAction>
      <RecordAction priority="secondary" disabled={busy} onClick={() => setSelection(null)}>취소</RecordAction>
    </> : <>
      <RecordAction disabled={busy} onClick={event => { if (event.isTrusted && document.visibilityState === "visible") void choose() }}>
        {ios ? "이 기기의 달리기 보기" : "이 기기의 운동 보기"}
      </RecordAction>
      {receipt && onOpenJournalRecord && <RecordAction disabled={busy} onClick={() => {
        const ticket = token.current
        void onOpenJournalRecord(receipt.date, receipt.id, () => ticket === token.current && activeLocalAccount() === ownerId)
      }}>일지 열기</RecordAction>}
      {(!ownerId || !currentStorageConsentRevision(ownerId)) && onOpenAccount &&
        <RecordAction priority="secondary" onClick={onOpenAccount}>계정과 기록 보관 설정 확인</RecordAction>}
    </>}
  </section>
}
