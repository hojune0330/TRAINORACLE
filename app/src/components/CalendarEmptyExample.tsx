import { useState } from "react"
import { ArrowRight } from "lucide-react"
import { MonthCalendar, calendarDayLabel } from "./MonthCalendar"
import { JournalTrainingMark } from "./JournalTrainingMark"
import { isoShift, isoToDate } from "../domain/dates"
import { PlanDayReader } from "../screens/plan-beta/PlanDayReader"
import { ContextualIllustration } from "./ContextualIllustration"
import { AppHeading } from "./AppHeading"

/** Isolated display-only example: never enters any journal or plan data collection. */
export function CalendarEmptyExample({ today, expanded, onExpand, onCalendar, onWrite, hasRealRecords, illustrationAllowed = true }: {
  today: string; expanded: boolean; onExpand: () => void; onCalendar: () => void; onWrite?: () => void; hasRealRecords: boolean; illustrationAllowed?: boolean;
}) {
  const start = isoShift(today, -6)
  const [month, setMonth] = useState(today.slice(0, 7))
  const [date, setDate] = useState<string | null>(null)
  const openDate = (value: string) => { setDate(value); setMonth(value.slice(0, 7)) }
  const examples = [
    { date: start, tone: "base" as const, label: "조깅", record: { effort: 3, amount: "8km" }, detail: "편하게 8km를 달린 날이에요." },
    { date: isoShift(start, 2), tone: "unknown" as const, label: "강한 훈련", record: { effort: 8, amount: "6km" }, detail: "힘든 훈련일수록 막대가 높아요." },
    { date: isoShift(start, 3), tone: "off" as const, label: "휴식", detail: "쉬었다고 남긴 날이에요." },
    { date: isoShift(start, 5), tone: "base" as const, label: "긴 달리기", record: { effort: 4, amount: "14km" }, detail: "천천히 오래 달린 날이에요." },
  ]
  const mark = (value: string) => {
    const item = examples.find(example => example.date === value)
    return item ? <JournalTrainingMark tone={item.tone} label={item.label} {...("record" in item && { record: item.record })} /> : null
  }
  return <section className="calendar-empty-example" aria-label="일지 달력 예시">
    <header>
      {illustrationAllowed && !hasRealRecords && <ContextualIllustration image="empty-journal" size="small" />}
      <div className="calendar-empty-example__copy">
        <AppHeading as="h2" variant="section" className={!expanded && onWrite ? "sr-only" : undefined}>{expanded ? "일지가 쌓인 달력" : "첫 일지를 남겨보세요"}</AppHeading>
        <p className="calendar-example-label">예시 · 내 기록에 저장되지 않아요</p>
      </div>
    </header>
    {hasRealRecords && <p role="status">내 기록도 도착했어요.</p>}
    <div className="calendar-guidance-actions">
      <button type="button" onClick={onCalendar}>내 달력</button>
      {onWrite && <button type="button" onClick={onWrite}>내 첫 기록 남기기 <ArrowRight size={16} aria-hidden="true" /></button>}
    </div>
    {expanded ? <MonthCalendar category="journal" presentation="journal-archive" month={month} today={today} selectedDate={date ?? undefined}
      onMonthChange={setMonth} onToday={value => { setMonth(value.slice(0, 7)); setDate(null) }}
      onSelectDate={openDate} trainingColors legendContext="journal"
      dayDescription={value => `예시 · ${examples.find(item => item.date === value)?.label ?? "기록 없는 날"}`}
      renderDay={mark} />
      : <button type="button" className="calendar-example-preview" onClick={onExpand} aria-label="예시 둘러보기">
        {Array.from({ length: 7 }, (_, index) => { const value = isoShift(start, index)
          return <span key={value}><small>{["일", "월", "화", "수", "목", "금", "토"][isoToDate(value).getDay()]}</small><strong>{Number(value.slice(-2))}</strong>{mark(value)}</span>
        })}<span className="calendar-example-preview__cta">예시 둘러보기 <ArrowRight size={16} aria-hidden="true" /></span>
      </button>}
    {date && <PlanDayReader date={date} sessions={[]} canPrevious canNext onPrevious={() => openDate(isoShift(date, -1))}
      onNext={() => openDate(isoShift(date, 1))} onClose={() => setDate(null)} notice={<p>예시 · 내 기록에 저장되지 않아요</p>}>
      <section className="calendar-journal-detail"><h3>{calendarDayLabel(date)}</h3><p>{examples.find(item => item.date === date)?.detail ?? "이날은 예시가 없어요. 내 달력에서 날짜를 눌러 기록하세요."}</p></section>
    </PlanDayReader>}
  </section>
}
