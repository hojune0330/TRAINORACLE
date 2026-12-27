import { useId } from "react"
import { ChevronDown, ChevronRight } from "lucide-react"
import { AppHeading } from "../../components/AppHeading"
import type { JournalEntry } from "../../domain/journal-schema"
import { connectedWeeklyFacts, withGarminWeeklyDistance, type WeeklyFactPeriod } from "../../domain/connected-weekly-facts"
import { activityDuration } from "../../components/ImportedActivityMetrics"
import { useGarminWeeklyDistance } from "./useGarminWeeklyDistance"

const clockLabel = { TIMER: "타이머 시간", MOVING: "이동 시간", ELAPSED: "전체 경과 시간" } as const
const localKm = new Intl.NumberFormat("ko-KR", { maximumFractionDigits: 2 })
const garminNumber = new Intl.NumberFormat("ko-KR", { maximumFractionDigits: 3 })
const sourceLabel = { DIRECT: "직접 기록", IMPORTED: "가져온 기록", GARMIN: "Garmin 기록" }
const shortDate = (date: string) => `${Number(date.slice(5, 7))}월 ${Number(date.slice(8))}일`
function distance(km: number, garmin: boolean) {
  if (garmin && km > 0 && km < 1) return garminNumber.format(km * 1000) + " m"
  return (garmin ? garminNumber : localKm).format(km) + " km"
}
export function ConnectedWeeklyFacts({ entries, today, onOpenDay, garminConnection = null }: {
  entries: readonly JournalEntry[]; today: string; onOpenDay?: (date: string, id?: string) => void
  garminConnection?: string | null
}) {
  const titleId = useId()
  const facts = connectedWeeklyFacts(entries, today)
  const garmin = useGarminWeeklyDistance(facts, garminConnection)
  if (!facts || (!facts.current.records.length && !facts.previous.records.length
    && !facts.current.conflictingIds && !facts.previous.conflictingIds)) return null
  const current = withGarminWeeklyDistance(facts.current, garmin?.current)
  const previous = withGarminWeeklyDistance(facts.previous, garmin?.previous)
  const groups = [...new Set([...current.groups, ...previous.groups].map(group => group.id))]
  const records = (period: WeeklyFactPeriod, label: string) => {
    const notes = [
      period.excludedDistance > 0 && `거리 비교에서 ${period.excludedDistance}개 뺐어요.`,
      period.excludedTime > 0 && `시간 비교에서 ${period.excludedTime}개 뺐어요.`,
      Boolean(period.garminExcludedCount) && `Garmin 거리 소계에서 빠진 기록 ${period.garminExcludedCount}개`,
      period.conflictingIds > 0 && `서로 다른 수정본 ${period.conflictingIds}개는 제외했어요.`,
      period.duplicateCopies > 0 && `같은 기록의 사본 ${period.duplicateCopies}개는 합계에서 한 번만 셌어요.`,
    ].filter((note): note is string => typeof note === "string")
    if (period.records.length === 0 && notes.length === 0) return null
    return <section className="home-weekly__period" aria-label={label + " 근거 기록"}>
      <h3>{label} <span>{shortDate(period.start)}~{shortDate(period.end)}</span></h3>
      <ul>{period.records.map(record => <li key={record.id}>{onOpenDay
        ? <button type="button" onClick={() => onOpenDay(record.date, record.id)}
          aria-label={label + " " + record.date + " 운동 일지 열기"}>
          <span>{shortDate(record.date)}</span><span>{sourceLabel[record.source]}<ChevronRight size={16} aria-hidden="true" /></span>
        </button>
        : <span>{shortDate(record.date)} {sourceLabel[record.source]}</span>}
        {record.importedDistanceExcluded && <p>가져온 거리는 일지에서 볼 수 있어요. 주간 합계에서는 빠졌어요.</p>}
      </li>)}</ul>
      {notes.map(note => <p key={note}>{note}</p>)}
    </section>
  }
  return <section className="home-weekly" aria-labelledby={titleId}>
    <AppHeading as="h2" variant="section" id={titleId}>이번 주 운동 기록</AppHeading>
    <div className="home-weekly__counts">
      {/* A week with nothing yet is already said by the board above. */}
      {current.records.length > 0 && <div><span>이번 주</span><strong>{current.records.length}<small>개</small></strong></div>}
      <div><span>지난주</span><strong>{previous.records.length}<small>개</small></strong></div>
    </div>
    <details className="home-weekly__basis"><summary>{groups.length > 0 ? "거리와 시간 비교" : "비교 기준"}<ChevronDown size={16} aria-hidden="true" /></summary>
    {groups.map(id => {
      const a = current.groups.find(group => group.id === id), b = previous.groups.find(group => group.id === id)
      const clocks = [...new Set([...(a?.times ?? []), ...(b?.times ?? [])].map(time => time.clock))]
      const km = (group: typeof a) => group?.distanceKm == null ? null
        : { size: group.distanceKm, text: distance(group.distanceKm, id.startsWith("GARMIN_")) + " (" + group.distanceSamples + "개)" }
      const clockValue = (group: typeof a, clock: string) => {
        const time = group?.times.find(value => value.clock === clock)
        return time ? { size: time.seconds, text: activityDuration(time.seconds) + " (" + time.samples + "개)" } : null
      }
      return <div key={id} className="home-weekly__group"><h3>{(a ?? b)!.label}</h3>
        {(a?.distanceKm != null || b?.distanceKm != null) && <Compare name="거리" now={km(a)} before={km(b)} />}
        {clocks.map(clock => <Compare key={clock} name={clockLabel[clock]} now={clockValue(a, clock)} before={clockValue(b, clock)} />)}
      </div>
    })}
    <p className="home-weekly__coverage">지난주도 같은 요일까지만 비교해요. 받지 않았거나 적지 않은 운동은 빠져 있어요.</p>
    {(current.excludedTime > 0 || previous.excludedTime > 0) &&
      <p className="home-weekly__coverage">직접 적은 시간은 타이머 시간이나 이동 시간과 합치지 않아요.</p>}
    {records(current, "이번 주")}{records(previous, "지난주")}</details>
  </section>
}

type Value = { readonly size: number; readonly text: string } | null

/** Two bars on one scale with their numbers; a missing value is never drawn as zero. */
function Compare({ name, now, before }: { readonly name: string; readonly now: Value; readonly before: Value }) {
  const longest = Math.max(now?.size ?? 0, before?.size ?? 0) || 1
  return <div className="home-weekly__compare">
    <h4>{name}</h4><dl>
    {([["이번 주", now], ["지난주", before]] as const).map(([when, value]) => <div key={when}>
      <dt>{when}</dt>
      <dd>{value && <i aria-hidden="true" style={{ width: `${value.size / longest * 100}%` }} />}</dd>
      <dd>{value ? value.text : "없음"}</dd>
    </div>)}
  </dl></div>
}
