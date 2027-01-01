import { calculateCatalogWorkout, ALL_WORKOUT_CATALOG } from "@impl/prescription/all-workout-calculator"
import { catalogDeliveryProfile } from "@impl/prescription/catalog-delivery"
import { CatalogBoard } from "../../components/WorkoutPicture"
import { trainingVisualContent } from "../../domain/training-visual-content"
import TermPicture from "./TermPicture"
import "./article-pictures.css"

/** Every number here comes from the article or glossary entry beside it, or from one reviewed catalog workout. */
function Picture({ title, label, children }: { readonly title: string; readonly label: string; readonly children: React.ReactNode }) {
  return <section className="article-picture" aria-label={title} data-training-visual-interactive="true">
    <p>예시</p>
    <div role="img" aria-label={label}>{children}</div>
  </section>
}

function Reps({ count, rest }: { readonly count: number; readonly rest: string }) {
  return <span className="article-picture__reps">{Array.from({ length: count }, (_, index) => <span key={index}>
    {index > 0 && <small>{rest}</small>}<b>400m</b>
  </span>)}</span>
}

/** The same 4 × 400m with two kinds of recovery. Widths are not time: one rest is not given. */
export function RecoveryCompare() {
  const { title } = trainingVisualContent("SAME_REPEATS_DIFFERENT_RECOVERY")
  return <Picture title={title} label="400m 4회, 반복 사이 회복 60초. 400m 2회씩 2세트, 세트 사이에 따로 회복, 회복 시간은 미제시. 둘 다 운동 거리 1600m">
    <strong>400m 4회</strong>
    <Reps count={4} rest="60초" />
    <strong>400m 2회씩 2세트</strong>
    <span className="article-picture__sets"><Reps count={2} rest="?" /><em>세트 사이 회복 ?</em><Reps count={2} rest="?" /></span>
    <span className="article-picture__note">?는 회복 시간이 표시되지 않았다는 뜻이에요</span>
  </Picture>
}

function Notation() {
  return <Picture title="훈련표 예시 그림" label="5km 경기 페이스로 400m 10회씩 2세트. 반복 사이 60초 조깅, 세트 사이 3분 걷기">
    <strong>5km 경기 페이스</strong>
    {[1, 2].map(set => <span key={set} className="article-picture__set">
      {set === 2 && <em>세트 사이 3분 걷기</em>}
      <small>{set}세트, 400m 10회</small>
      <span className="article-picture__ticks">{Array.from({ length: 10 }, (_, index) => <b key={index} />)}</span>
    </span>)}
    <span className="article-picture__note">반복 사이 60초 조깅</span>
  </Picture>
}

function TwoSessions() {
  return <Picture title="하루에 두 세션" label="하루 날짜 안에 오전 5km, 오후 3km 두 세션">
    <strong>하루</strong>
    <span className="article-picture__day"><b style={{ flexGrow: 5 }}>오전 5km</b><b style={{ flexGrow: 3 }}>오후 3km</b></span>
  </Picture>
}

const TIMES = [92, 91, 93, 94, 92, 95] as const

function TargetRange() {
  return <Picture title="목표 범위와 실제 시간" label={`400m 6회, 목표 90~94초, 실제 ${TIMES.join(", ")}초. 마지막 반복만 범위 밖`}>
    <strong>400m 목표 90~94초</strong>
    <span className="article-picture__range">{TIMES.map((seconds, index) => <span key={index} data-out={seconds > 94 || undefined}>
      <i style={{ bottom: `${(seconds - 89) * 14}%` }}>{seconds}</i>
    </span>)}</span>
    <span className="article-picture__note">색칠한 띠가 목표, 시간 단위는 초</span>
  </Picture>
}

function Hill() {
  const entry = ALL_WORKOUT_CATALOG.find(item => item.id === "X-HILL-01")!
  const workout = calculateCatalogWorkout(entry.id, { eventDistanceM: entry.eventDistances[0]!, experience: "EXPERIENCED", availableSeconds: null, confirmedRequirements: [...entry.requirements], fiveK: null, segmentPaces: [] })
  return workout && <CatalogBoard workout={workout} name={catalogDeliveryProfile(entry).name} when="예시" />
}

export default function ArticlePicture({ topic }: { readonly topic: string }) {
  if (topic === "D03" || topic === "H04") return <RecoveryCompare />
  if (topic === "D04") return <Hill />
  if (topic === "D05") return <div className="method-pictures"><TermPicture term="atp" /><TermPicture term="gly" /></div>
  if (topic === "H05") return <TwoSessions />
  if (topic === "H06") return <TargetRange />
  if (topic === "training-notation") return <Notation />
  return null
}
