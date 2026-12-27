import { useCallback, useEffect, useId, useRef, useState } from "react"
import { RecordAction, RecordNotice } from "./RecordUI"
import type { OpenGarminJournalRecord } from "./GarminConnectionPanel"
import type { CorosReceipt } from "../domain/import/coros-journal"
import { accountDeletionBoundaryState, onAccountDeletionBoundaryChange } from "../domain/account/account-deletion-boundary"
import { activeLocalAccount, localJournalScopeGeneration, onLocalJournalScopeChange } from "../domain/account/local-journal-ownership"
import { isStorageTransmissionHeld } from "../domain/account/storage-transmission-hold"
import {
  corosMcpEndpoint, forgetCorosMcpAttempt, hasCorosMcpCallback, openCorosMcpAuthorization, prepareCorosMcpRedirect,
  requestCorosMcp, takeCorosMcpCallback, watchCorosMcpCallback,
  type CorosError, type CorosRecord, type CorosRegion, type CorosRequest, type CorosStatus, type CorosTransport,
} from "../domain/account/coros-mcp-integration"

const errors: Record<CorosError, string> = {
  AUTH_REQUIRED: "트레인오라클에 다시 로그인해 주세요.",
  ACCESS_DENIED: "현재 계정에서는 코로스를 연결할 수 없어요.",
  STORAGE_CONSENT_REQUIRED: "계정의 기록 보관 설정을 먼저 확인해 주세요.",
  CONSENT_CHANGED: "기록 보관 설정이 바뀌었어요. 현재 상태를 다시 확인해 주세요.",
  DISABLED: "코로스 연결은 아직 준비 중이에요.",
  REAUTH_REQUIRED: "코로스에 다시 로그인해야 해요.",
  STALE: "계정이나 연결 상태가 바뀌었어요. 현재 상태를 다시 확인해 주세요.",
  BUSY: "다른 연결 요청을 처리 중이에요. 잠시 뒤 상태를 확인해 주세요.",
  UNSUPPORTED_FORMAT: "코로스에서 받은 기록 형식을 아직 읽을 수 없어요. 이 운동의 원본 파일을 가져와 주세요.",
  CALLBACK_INVALID: "연결을 시작한 창에서 다시 시도해 주세요.",
  PROVIDER_UNAVAILABLE: "코로스에 응답이 없어요. 잠시 뒤 다시 시도해 주세요.",
  UNAVAILABLE: "코로스 연결 상태를 확인하지 못했어요. 잠시 뒤 다시 시도해 주세요.",
}

const timeFormat = new Intl.DateTimeFormat("ko-KR", { dateStyle: "medium", timeStyle: "short" })
type PanelProps = {
  onOpenJournalRecord?: OpenGarminJournalRecord
  ownerId: string | null
  onOpenAccount?: () => void
  onOpenStorageSettings?: () => void
  transport?: CorosTransport
  navigate?: (url: string) => void
}

export function CorosConnectionPanel({
  ownerId, transport = requestCorosMcp, navigate, onOpenAccount, onOpenStorageSettings, onOpenJournalRecord,
}: PanelProps) {
  if (!corosMcpEndpoint()) return null
  if (!ownerId) return <section aria-label="코로스 연결" className="coros-panel">
    <h3>코로스</h3>
    <p>트레인오라클에 로그인하면 코로스 운동을 불러올 수 있어요.</p>
    {onOpenAccount && <RecordAction priority="secondary" onClick={onOpenAccount}>내 계정 열기</RecordAction>}
  </section>
  return <ConnectedPanel key={ownerId} {...{ ownerId, transport, navigate, onOpenAccount, onOpenStorageSettings, onOpenJournalRecord }} />
}

function ConnectedPanel({ ownerId, transport, navigate, onOpenStorageSettings, onOpenAccount, onOpenJournalRecord }: {
  onOpenJournalRecord?: OpenGarminJournalRecord
  ownerId: string; transport: CorosTransport; navigate?: (url: string) => void
  onOpenStorageSettings?: () => void; onOpenAccount?: () => void
}) {
  const id = useId()
  const [status, setStatus] = useState<CorosStatus | null>(null)
  const [records, setRecords] = useState<CorosRecord[] | null>(null)
  const [lastRead, setLastRead] = useState<{ at: number; revision: number } | null>(null)
  const [autoRefresh, setAutoRefresh] = useState(false)
  const [receipts, setReceipts] = useState<CorosReceipt[]>([])
  const [recheck, setRecheck] = useState(false)
  const [busy, setBusy] = useState(false)
  const [confirmed, setConfirmed] = useState(false)
  const [region, setRegion] = useState<CorosRegion | "">("")
  const [problem, setProblem] = useState<CorosError | null>(null)
  const [notice, setNotice] = useState("")
  const [disconnectReview, setDisconnectReview] = useState(false)
  const operation = useRef<AbortController | null>(null)
  const ownsScope = useCallback(() => activeLocalAccount() === ownerId && accountDeletionBoundaryState(ownerId) === "OPEN"
    && !isStorageTransmissionHeld(ownerId), [ownerId])

  async function saveToJournal(checkOnly = false) {
    if (!records?.length || !lastRead || !ownsScope() || operation.current || disconnectReview) return
    const controller = new AbortController()
    const scope = localJournalScopeGeneration()
    const current = () => operation.current === controller && ownsScope() && scope === localJournalScopeGeneration()
    operation.current = controller
    setBusy(true)
    setNotice("일지를 확인하고 있어요.")
    setReceipts([])
    try {
      const { saveCorosRows, checkDeviceRows } = await import("../domain/import/coros-journal")
      const result = checkOnly ? await checkDeviceRows("COROS", ownerId, lastRead.revision, records, current)
        : await saveCorosRows(ownerId, lastRead.revision, records, current)
      if (!current()) return
      setRecheck(!result || !!result.pending || !!result.reasons.unconfirmed)
      if (!result) { setNotice("저장을 확인하지 못했어요. 계정의 기록 보관 설정과 일지를 확인해 주세요."); return }
      const { reasons } = result
      setReceipts(result.receipts)
      setNotice(["일지에서 확인한 운동 " + result.receipts.length + "건",
        result.pending ? "동기화 대기 " + result.pending + "건" : "",
        reasons.deleted && "이전에 삭제한 운동 " + reasons.deleted + "건",
        reasons.similar && "비슷한 운동 " + reasons.similar + "건",
        reasons.incomplete && "정보 부족 " + reasons.incomplete + "건",
        reasons.conflict && "기존 기록과 충돌 " + reasons.conflict + "건",
        reasons.failed && "저장 실패 " + reasons.failed + "건",
        reasons.unconfirmed && "아직 확인되지 않은 운동 " + reasons.unconfirmed + "건",
      ].filter(Boolean).join(", "))
    } catch {
      if (current()) { setRecheck(true); setNotice("저장 결과를 확인하지 못했어요. 저장 상태를 다시 확인해 주세요.") }
    } finally {
      if (operation.current === controller) { operation.current = null; setBusy(false) }
    }
  }

  const send = useCallback(async (request: CorosRequest, expectedRevision?: number) => {
    if (operation.current || !ownsScope()) return
    const controller = new AbortController(), scope = localJournalScopeGeneration()
    operation.current = controller
    const isCurrent = () => operation.current === controller && !controller.signal.aborted && ownsScope()
      && scope === localJournalScopeGeneration()
    setBusy(true)
    setReceipts([])
    setRecheck(false)
    setNotice("")
    setProblem(null)
    if (request.action !== "sync") {
      setAutoRefresh(false)
      setLastRead(null)
    }
    setRecords(null)
    try {
      const result = await transport(ownerId, request, controller.signal,
        expectedRevision === undefined ? undefined : actualRevision => actualRevision === expectedRevision)
      if (!isCurrent()) return
      if (!result.ok) {
        setAutoRefresh(false)
        setLastRead(null)
        setProblem(result.error)
        if (["AUTH_REQUIRED", "ACCESS_DENIED", "STORAGE_CONSENT_REQUIRED", "CONSENT_CHANGED", "DISABLED", "STALE", "REAUTH_REQUIRED"].includes(result.error)) {
          setStatus(null)
          setRecords(null)
          setConfirmed(false)
        }
        return
      }
      if ("records" in result.data) {
        setRecords([...new Map(result.data.records.map(row => [row.id, row])).values()])
        setLastRead({ at: Date.now(), revision: result.revision })
        return
      }
      setStatus(result.data)
      if (!result.data.connected) setRecords(null)
      if (request.action === "connect" && "authorizationUrl" in result.data) {
        const safe = prepareCorosMcpRedirect({ authorizationUrl: result.data.authorizationUrl, region: request.region,
          revision: result.revision, owner: ownerId })
        if (!safe) { setProblem("CALLBACK_INVALID"); return }
        if (navigate) navigate(safe)
        else await openCorosMcpAuthorization(safe, ownerId, isCurrent)
      } else if (request.action === "complete") {
        setNotice(result.data.connected ? "코로스 계정을 연결했어요. 이제 운동을 불러올 수 있어요." : "코로스 연결을 완료하지 않았어요.")
      } else if (request.action === "disconnect") {
        forgetCorosMcpAttempt(ownerId)
        setDisconnectReview(false)
        setConfirmed(false)
        setNotice("트레인오라클에서 코로스 연결을 끊었어요. 코로스에서도 권한을 지우려면 코로스 설정을 확인해 주세요.")
      }
    } catch {
      if (isCurrent()) {
        setAutoRefresh(false)
        setLastRead(null)
        setProblem("UNAVAILABLE")
      }
    } finally {
      if (operation.current === controller) {
        operation.current = null
        setBusy(false)
      }
    }
  }, [ownerId, ownsScope, transport, navigate])

  useEffect(() => {
    let active = true
    const invalidate = () => {
      setReceipts([])
      setRecheck(false)
      setLastRead(null)
      setAutoRefresh(false)
      operation.current?.abort()
      operation.current = null
      setBusy(false)
      setStatus(null)
      setRecords(null)
      setProblem("STALE")
      setNotice("")
      setConfirmed(false)
      setDisconnectReview(false)
    }
    const stopScope = onLocalJournalScopeChange(invalidate)
    const stopDeletion = onAccountDeletionBoundaryChange(owner => { if (owner === ownerId) invalidate() })
    const stopReturn = watchCorosMcpCallback(ownerId, () => active && ownsScope(), (request, revision) => {
      operation.current?.abort()
      operation.current = null
      void send(request, revision)
    })
    const onStorage = () => { if (!ownsScope()) invalidate() }
    window.addEventListener("storage", onStorage)
    queueMicrotask(() => {
      if (!active || !ownsScope()) return
      if (operation.current) return
      if (hasCorosMcpCallback()) {
        const callback = takeCorosMcpCallback(ownerId)
        if (callback) void send(callback.request, callback.revision)
        else setProblem("CALLBACK_INVALID")
      } else void send({ action: "status" })
    })
    return () => {
      active = false
      operation.current?.abort()
      operation.current = null
      stopScope()
      stopDeletion()
      stopReturn()
      window.removeEventListener("storage", onStorage)
    }
  }, [ownerId, ownsScope, send])

  useEffect(() => {
    if (!autoRefresh || !lastRead || !status?.connected || busy || disconnectReview || problem || recheck) return
    const resume = () => {
      if (document.visibilityState !== "visible" || Date.now() - lastRead.at < 60000 || !ownsScope()) return
      void send({ action: "sync" }, lastRead.revision)
    }
    document.addEventListener("visibilitychange", resume)
    return () => document.removeEventListener("visibilitychange", resume)
  }, [autoRefresh, lastRead, status, busy, disconnectReview, problem, recheck, ownsScope, send])

  return <section aria-labelledby={id} className="coros-panel" aria-busy={busy}>
    <h3 id={id}>코로스</h3>
    {notice && <p role="status">{notice}</p>}
    {problem && <RecordNotice kind="blocked" title={errors[problem]} announce>
      {problem === "STORAGE_CONSENT_REQUIRED" && (onOpenStorageSettings ?? onOpenAccount)
        ? <RecordAction priority="secondary" onClick={onOpenStorageSettings ?? onOpenAccount}>기록 보관 설정 확인</RecordAction>
        : <RecordAction priority="secondary" disabled={busy} onClick={() => void send({ action: "status" })}>연결 상태 다시 확인</RecordAction>}
    </RecordNotice>}
    {status?.connected ? <>
      <p>최근 7일 운동을 불러옵니다. 새로고침만으로는 일지에 저장되지 않아요.</p>
      {lastRead && records && <p role="status">{timeFormat.format(lastRead.at)} 확인, 운동 {records.length}건</p>}
      {lastRead && <label><input type="checkbox" checked={autoRefresh} disabled={busy || disconnectReview}
        onChange={event => setAutoRefresh(event.target.checked)} />이 화면에 돌아오면 새로고침</label>}
      <div className="coros-panel__actions">
        <RecordAction disabled={busy || disconnectReview} onClick={() => void send({ action: "sync" })}>{busy && records === null ? "확인 중…" : "최근 운동 불러오기"}</RecordAction>
        <RecordAction priority="secondary" disabled={busy || disconnectReview} onClick={() => setDisconnectReview(true)}>연결 끊기</RecordAction>
      </div>
    </> : status?.pending ? <>
      <p>코로스 로그인이 끝나지 않았어요.</p>
      <div className="coros-panel__actions">
        <RecordAction disabled={busy || disconnectReview} priority="secondary" onClick={() => setDisconnectReview(true)}>연결 요청 취소</RecordAction>
        <RecordAction disabled={busy || disconnectReview} priority="secondary" onClick={() => void send({ action: "status" })}>현재 상태 확인</RecordAction>
      </div>
    </> : status ? <>
      <p>{status.reauthRequired ? "코로스 계정에 다시 로그인해 주세요." : "내 코로스 계정의 운동 기록을 이 화면에서 확인할 수 있어요."}</p>
      <label htmlFor={id + "-region"}>코로스 계정 지역</label>
      <p>지금 있는 곳이 아니라 코로스 계정을 등록한 지역을 골라 주세요.</p>
      <select id={id + "-region"} value={region} disabled={busy} onChange={event => {
        const value = event.target.value
        if (value === "" || value === "us" || value === "eu" || value === "cn") { setRegion(value); setConfirmed(false) }
      }}>
        <option value="">지역 선택</option>
        <option value="us">미국</option>
        <option value="eu">유럽</option>
        <option value="cn">중국 본토</option>
      </select>
      <label className="coros-panel__consent">
        <input type="checkbox" checked={confirmed} disabled={busy} onChange={event => setConfirmed(event.target.checked)} />
        <span>코로스 계정을 연결하고 내가 요청할 때 최근 운동을 불러오는 데 동의해요.</span>
      </label>
      <RecordAction disabled={busy || !confirmed || !region} onClick={() => {
        if (region && confirmed) void send({ action: "connect", region, consent: true })
      }}>{status.reauthRequired ? "코로스 다시 연결" : "코로스 연결"}</RecordAction>
    </> : !problem && <p role="status">코로스 연결 상태를 확인하고 있어요.</p>}
    {disconnectReview && <div className="coros-panel__confirmation">
      <p>{status?.connected ? "트레인오라클에서 코로스 연결을 끊을까요?" : "진행 중인 연결 요청을 취소할까요?"}</p>
      <div className="coros-panel__actions">
        <RecordAction disabled={busy} onClick={() => void send({ action: "disconnect" })}>{status?.connected ? "연결 끊기 확인" : "연결 요청 취소 확인"}</RecordAction>
        <RecordAction priority="secondary" disabled={busy} onClick={() => setDisconnectReview(false)}>돌아가기</RecordAction>
      </div>
    </div>}
    {records?.some(row => row.startedAt && (row.durationS || row.distanceM)) && !disconnectReview && <>
      <p>저장하면 운동 날짜, 종류, 거리와 시간이 내 계정 일지에 남아요. 비슷한 기록은 건너뜁니다.</p>
      {recheck && <RecordAction disabled={busy} onClick={() => void saveToJournal(true)}>저장 상태 확인</RecordAction>}
      <RecordAction disabled={busy} onClick={() => void saveToJournal()}>새 운동을 일지에 저장</RecordAction>
      {onOpenJournalRecord && receipts.map(({ id: entryId, date }, index) =>
        <RecordAction key={entryId} priority="secondary" disabled={busy} onClick={async () => {
          const scope = localJournalScopeGeneration()
          const current = () => ownsScope() && scope === localJournalScopeGeneration()
          const result = await onOpenJournalRecord(date, entryId, current)
          if (current() && result === "UNAVAILABLE") setNotice("일지를 다시 열지 못했어요. 일지에서 날짜를 확인해 주세요.")
        }}>{date} 일지 열기{receipts.length > 1 ? " " + (index + 1) : ""}</RecordAction>)}
    </>}
    {records !== null && (records.length === 0
      ? <p role="status">코로스에서 최근 7일 운동을 찾지 못했어요.</p>
      : <ul className="coros-panel__records" aria-label="최근 코로스 운동">
        {records.map(record => <li key={record.id}>
          <strong>{record.sport}</strong>
          <span>{[
            record.startedAt ? timeFormat.format(new Date(record.startedAt)) : null,
            record.distanceM === undefined ? null : (record.distanceM / 1000).toLocaleString("ko-KR", { maximumFractionDigits: 2 }) + " km",
            record.durationS === undefined ? null : Math.floor(record.durationS / 60) + "분 " + Math.floor(record.durationS % 60) + "초",
          ].filter(value => value !== null).join(" · ")}</span>
        </li>)}
      </ul>)}
  </section>
}
