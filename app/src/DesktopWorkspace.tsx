import React from "react"
import { MobileFrame } from "./components/MobileFrame"
import { todayISO } from "./domain/journal-store"
import { Guide } from "./screens/Guide"
import { Home } from "./screens/Home"
import { LogDetail } from "./screens/LogDetail"
import { LogEntry } from "./screens/LogEntry"
import { PlanBeta } from "./screens/PlanBeta"
import { Trends } from "./screens/Trends"
import type { AppShellMultiPlanRuntime } from "./AppShell"

export default function DesktopWorkspace({ multiPlanRuntime }: { readonly multiPlanRuntime?: AppShellMultiPlanRuntime } = {}) {
  const [, refreshAccountJournals] = React.useReducer((revision: number) => revision + 1, 0)
  React.useEffect(() => {
    window.addEventListener("trainoracle:account-journals-changed", refreshAccountJournals)
    return () => window.removeEventListener("trainoracle:account-journals-changed", refreshAccountJournals)
  }, [])
  return (
    <div style={{
      minHeight: "100vh",
      background: "var(--ui-bg)",
      padding: "40px 30px",
      display: "flex", flexDirection: "column", gap: 20,
      fontFamily: "var(--sans)", color: "var(--ink)",
    }}>
      <Header />
      <div style={{
        display: "flex", flexWrap: "wrap", gap: 40,
        padding: "0 0 30px", justifyContent: "flex-start",
      }}>
        <MobileFrame label="훈련 계획 (베타)">
          <PlanBeta onWriteLog={() => {}} {...multiPlanRuntime} />
        </MobileFrame>
        <MobileFrame label="홈">
          <Home onWriteLog={() => {}} onOpenDay={() => {}} onOpenGuide={() => {}} onOpenMore={() => {}} />
        </MobileFrame>
        <MobileFrame label="기록 선택">
          <LogEntry entryType="choose" onBack={() => {}} onDone={() => {}} />
        </MobileFrame>
        <MobileFrame label="운동 일지">
          <LogEntry entryType="post-session" onBack={() => {}} />
        </MobileFrame>
        <MobileFrame label="저녁 기록">
          <LogEntry entryType="evening" onBack={() => {}} />
        </MobileFrame>
        <MobileFrame label="경기 일지">
          <LogEntry entryType="race" onBack={() => {}} />
        </MobileFrame>
        <div className="print-target">
          <MobileFrame label="오늘의 일지">
            <LogDetail date={todayISO()} onBack={() => {}} />
          </MobileFrame>
        </div>
        <MobileFrame label="운동 분석">
          <Trends onBack={() => {}} />
        </MobileFrame>
        <MobileFrame label="예시 일지와 도움말">
          <Guide onWriteLog={() => {}} />
        </MobileFrame>
      </div>
    </div>
  )
}

function Header() {
  return (
    <div style={{
      display: "flex", alignItems: "baseline", justifyContent: "space-between",
      padding: "0 4px", marginBottom: 4, gap: 14,
    }}>
      <div>
        <div style={{ fontFamily: "var(--sans)", fontSize: 22, fontWeight: 600, letterSpacing: "0.03em", color: "var(--ink)" }}>
          TRAIN<Dot />O<Dot />RACLE
        </div>
      </div>
      <div style={{
        fontFamily: "var(--mono)", fontSize: 10.5, color: "var(--ink-3)",
        letterSpacing: "0.04em", textAlign: "right", lineHeight: 1.6, maxWidth: 380,
      }}>
        여기서 저장한 일지는 내 기록에 남아요.
      </div>
    </div>
  )
}

function Dot() {
  return <span style={{ display: "inline-block", width: 4, height: 4, background: "var(--brand)", borderRadius: "50%", margin: "0 2px", transform: "translateY(-4px)" }} />
}
