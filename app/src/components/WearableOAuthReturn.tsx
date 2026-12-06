import { useEffect, useState } from "react"
import { canFinishWearableReturnHere, depositWearableReturn, hasPendingWearableReturn, wearableWakeUrl, type captureExternalWearableReturn } from "../domain/account/wearable-oauth-handoff"

type Captured = NonNullable<ReturnType<typeof captureExternalWearableReturn>>

export function WearableOAuthReturn({ result }: { result: Captured }) {
  const [retry, setRetry] = useState(0)
  const [status, setStatus] = useState<"sending" | "sent" | "failed">("sending")
  useEffect(() => {
    if (result === "invalid") return
    const controller = new AbortController()
    setStatus("sending")
    // The DB accepts duplicate delivery idempotently. React can remount while sending.
    void depositWearableReturn(result).then(async () => {
      if (controller.signal.aborted) return
      setStatus("sent")
      if (await canFinishWearableReturnHere(result, controller.signal).catch(() => false)) window.location.replace("/")
    }, () => { if (!controller.signal.aborted) setStatus("failed") })
    return () => controller.abort()
  }, [result, retry])

  const invalid = result === "invalid"
  const title = invalid ? "연결 요청을 확인할 수 없어요" : status === "sending" ? "승인 결과를 전달하고 있어요"
    : status === "failed" ? "승인 결과를 전달하지 못했어요" : "트레인오라클로 돌아가세요"
  return <main className="wearable-return">
    <h1 aria-live="polite">{title}</h1>
    {invalid ? <p>연결을 시작한 앱이나 탭에서 다시 시도해 주세요.</p> : status === "sent" ? <>
      <p>연결을 시작한 화면에서 결과를 확인할 수 있어요. 홈 화면에 설치했다면 트레인오라클 아이콘을 눌러 주세요.</p>
      <a href={wearableWakeUrl}>설치한 앱 열기</a>
      {hasPendingWearableReturn() && <a href="/">이 브라우저에서 확인</a>}
    </> : status === "failed" ? <>
      <p>인터넷 연결을 확인하고 이 화면에서 다시 시도해 주세요.</p>
      <button type="button" onClick={() => setRetry(n => n + 1)}>다시 전달하기</button>
    </> : <p>잠시만 기다려 주세요.</p>}
  </main>
}
