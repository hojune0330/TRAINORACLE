import type { ReactNode } from "react"

export function EntryDeleteRow({ entryId, onDelete }: { entryId: string; onDelete: () => void }) {
  return (
    <div className="journal-delete-row">
      <button id={`journal-delete-${entryId}`} type="button" onClick={onDelete}>이 일지 지우기</button>
    </div>
  )
}

export function SyncChip({ label }: { readonly label: string }) {
  return <span className="journal-chip">{label}</span>
}

/**
 * 가져온 기록 출처 배지 — 실측/자동/수기를 섞어 보여주지 않기 위한 표시.
 * 가져온 값은 주간 통계·추이·훈련계획에서 제외되므로, 왜 숫자가 합계에
 * 안 잡히는지 사용자가 알 수 있어야 한다.
 */
export function ImportedChip() {
  return (
    <span
      data-testid="imported-chip"
      title="워치 파일에서 가져온 기록이에요. 직접 확인한 값만 통계에 들어가요."
      className="journal-chip"
    >가져옴</span>
  )
}

export function CheckinRow({ lb, v, right, last }: { lb: string; v: string; right?: ReactNode; last?: boolean }) {
  return (
    <div style={{
      display: "grid", gridTemplateColumns: "90px 1fr auto",
      gap: 12, padding: "11px 14px", alignItems: "center",
      borderBottom: last ? 0 : "1px solid var(--line)",
      fontFamily: "var(--sans)",
    }}>
      <span style={{ fontSize: "calc(15 * var(--app-px, 1px))", color: "var(--ink-2)" }}>{lb}</span>
      <span style={{ fontSize: "calc(16 * var(--app-px, 1px))", color: "var(--ink)", fontWeight: 600 }}>{v}</span>
      <span>{right}</span>
    </div>
  )
}

export function TopBar2({ onBack, children }: { onBack?: (() => void) | undefined; children: ReactNode }) {
  return (
    <div style={{
      padding: "12px 16px", borderBottom: "1px solid var(--line)",
      display: "grid", gridTemplateColumns: "64px minmax(0, 1fr) 64px",
      alignItems: "center",
      background: "var(--bg)",
    }}>
      <button onClick={onBack} style={{
        background: "transparent", border: 0, cursor: "pointer",
        padding: 4, minWidth: 64, minHeight: 44,
        fontFamily: "var(--sans)", fontSize: "calc(15 * var(--app-px, 1px))", color: "var(--ink-2)",
      }}>← 뒤로</button>
      <div style={{
        minWidth: 0, fontFamily: "var(--sans)", fontSize: "calc(16 * var(--app-px, 1px))", fontWeight: 700,
        color: "var(--ink)",
        textAlign: "center",
      }}>{children}</div>
      <div aria-hidden="true"></div>
    </div>
  )
}
