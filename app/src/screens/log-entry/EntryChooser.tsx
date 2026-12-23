import React from "react"
import { CalendarCheck, CheckCircle2, Flag, HeartPulse, PencilLine, Watch } from "lucide-react"
import { CategoryCard } from "../../components/CategoryCard"
import { useTaskFlowBack } from "../../hooks/useTaskFlowBack"
import { requestBrowserBackLayer } from "../../navigation/browserNavigation"
import "./EntryChooser.css"
import { compactDate, dowOf } from "../../domain/dates"
import { todayISO } from "../../domain/journal-store"
import { todaysUnloggedSession } from "../../domain/home-plan"
import type { PlannedSessionLogDraft } from "../../domain/planned-session-link"
import { sessionLabel, sessionSlotLabel } from "../plan-beta/labels"
import { useCalendarSnapshot } from "../../hooks/useCalendarEntries"
import { ContextualIllustration } from "../../components/ContextualIllustration"
import { AppHeading } from "../../components/AppHeading"
import { TopBar } from "./shared"
import type { LogEntryType } from "./shared"

interface EntryChooserProps {
  readonly onBack?: () => void
  readonly onPick?: (entryType: LogEntryType) => void
  readonly targetDate?: string
  /** 자동연동을 기본으로 여는 가져오기 입구. */
  readonly onOpenImport?: () => void
  /** Offers today's planned session first, already linked to the plan. */
  readonly onWritePlanned?: ((draft: PlannedSessionLogDraft) => void) | undefined
}

const ENTRY_OPTIONS = [
  { id: "quick-session", t: "빠르게 기록", d: "거리, 시간, 힘든 정도", Icon: CheckCircle2 },
  { id: "post-session", t: "자세히 기록", d: "운동별로 자세히", Icon: PencilLine },
  { id: "evening", t: "컨디션·메모", d: "수면·몸 상태·기분·메모", Icon: HeartPulse },
  { id: "race", t: "대회 기록", d: "경기 결과와 전후 컨디션", Icon: Flag },
] as const

export function EntryChooser({ onBack, onPick, onOpenImport, onWritePlanned, targetDate }: EntryChooserProps) {
  const headingRef = React.useRef<HTMLHeadingElement>(null)
  const manualRef = React.useRef<HTMLButtonElement>(null)
  const [manual, setManual] = React.useState(false)
  const choosingManual = !!onOpenImport && manual
  const closeManual = () => setManual(false)
  useTaskFlowBack({ enabled: choosingManual, onBack: closeManual })
  const back = () => {
    if (!choosingManual) return onBack?.()
    if (!requestBrowserBackLayer()) closeManual()
  }
  const today = todayISO()
  const entryDate = targetDate ?? today
  const journalSnapshot = useCalendarSnapshot()
  const entryCount = journalSnapshot.entries.filter(entry => entry.date === entryDate).length
  const hasEntries = entryCount > 0
  const confirmedEmpty = journalSnapshot.status === "READY" && !hasEntries
  // Only a complete read can say that today's session has no log yet.
  const planned = onWritePlanned && entryDate === today && journalSnapshot.status === "READY"
    ? todaysUnloggedSession(journalSnapshot.entries, today, new Date().toISOString()) : null
  const readMessage = journalSnapshot.status === "LOADING" ? "기록을 불러오는 중이에요."
    : journalSnapshot.status === "STALE" ? "기록의 최신 상태를 확인하지 못했어요. 보관된 기록은 계속 볼 수 있어요."
    : journalSnapshot.status === "ERROR" ? "기록을 불러오지 못했어요."
    : null
  const wasManual = React.useRef(false)
  React.useEffect(() => {
    if (wasManual.current && !choosingManual) manualRef.current?.focus()
    else headingRef.current?.focus()
    wasManual.current = choosingManual
  }, [choosingManual])

  return (
    <div className="entry-chooser">
      <TopBar onBack={back}>{choosingManual ? "직접 기록하기" : "새 일지"}</TopBar>
      <div className="entry-chooser__intro">
        <div className="entry-chooser__date">
          {entryDate.slice(0, 4) !== today.slice(0, 4) ? `${entryDate.slice(0, 4)}년 ` : ""}{compactDate(entryDate)} {dowOf(entryDate)}
          {hasEntries && <span> {journalSnapshot.status === "READY" ? "일지" : "보관된 일지"} {entryCount}개</span>}
        </div>
        <div className="contextual-entry-intro">
          <div className="contextual-entry-intro__copy">
            <AppHeading ref={headingRef} tabIndex={-1} as="h2" variant="screen" accent className="entry-chooser__title">
              {choosingManual ? "어떻게 기록할까요?" : "무엇을 기록할까요?"}
            </AppHeading>
            {readMessage !== null && <p role={journalSnapshot.status === "ERROR" ? "alert" : "status"}>
              {readMessage}
            </p>}
          </div>
          {confirmedEmpty && !choosingManual && <ContextualIllustration image="journal-guide" size="small" />}
        </div>
      </div>

      <div className="entry-chooser__options app-choice-group">
        {planned && !choosingManual && <CategoryCard variant="row" className="entry-chooser__option" category="training" icon={CalendarCheck}
          title="오늘 훈련 기록" description={`${sessionSlotLabel(planned.session.slot)} ${sessionLabel(planned.session)}`} data-testid="entry-choice-planned"
          onClick={() => onWritePlanned?.(planned.draft)} />}
        {onOpenImport && !choosingManual && <>
          <CategoryCard variant="row" className="entry-chooser__option" category="record" icon={Watch}
            title="운동 가져오기" aria-label="운동 가져오기" description="워치 연결 또는 운동 파일 선택"
            onClick={event => { event.currentTarget.focus({ preventScroll: true }); onOpenImport() }} />
          <CategoryCard ref={manualRef} variant="row" className="entry-chooser__option" category="record" icon={PencilLine}
            title="직접 기록하기" aria-label="직접 기록하기" description="빠른 기록, 상세 기록, 대회 기록"
            onClick={() => setManual(true)} />
          <CategoryCard variant="row" className="entry-chooser__option entry-chooser__memo" category="body" icon={HeartPulse}
            title="컨디션 메모" description="수면, 몸 상태, 기분이나 메모" data-testid="entry-choice-evening"
            onClick={() => onPick?.("evening")} />
        </>}
        {ENTRY_OPTIONS.filter(option => !onOpenImport || (choosingManual && option.id !== "evening")).map((option) => (
          <CategoryCard key={option.id} className="entry-chooser__option" data-testid={`entry-choice-${option.id}`}
            category={option.id === "evening" ? "body" : "record"} icon={option.Icon} title={option.t}
            description={option.d} variant="row" onClick={() => onPick?.(option.id)} />
        ))}
      </div>

    </div>
  )
}
