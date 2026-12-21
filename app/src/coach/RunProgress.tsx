import { Flag } from "lucide-react"
import { ContextualIllustration } from "../components/ContextualIllustration"
import "./run-progress.css"

const courses = {
  plan: ["거리", "기록", "경험", "일정", "몸 상태"],
  race: ["종목", "시간", "확인"],
  intake: ["경험", "일정", "몸 상태"],
  log: ["운동", "시간", "강도", "몸 상태", "확인"],
  rest: ["운동", "확인"],
} as const

const courseTitles: Record<keyof typeof courses, string> = {
  plan: "계획 만들기",
  intake: "훈련 질문",
  race: "경기 기록",
  log: "빠르게 기록",
  rest: "빠르게 기록",
}

type Props = {
  readonly course: keyof typeof courses
  readonly current: number
}

// The shoe marks the current question, not a successful save.
export function RunProgress({ course, current }: Props) {
  const stages = courses[course]
  const label = stages[current - 1]
  return (
    <div className="run-progress" role="progressbar" aria-label={courseTitles[course]}
      aria-valuemin={1} aria-valuemax={stages.length} aria-valuenow={current}
      aria-valuetext={`전체 ${stages.length}단계 중 ${current}단계, ${label}`}>
      <span className="run-progress__label">{course === "intake" ? `질문 ${current}/${stages.length}` : <>{label} <b>{current}/{stages.length}</b></>}</span>
      <span className="run-progress__track" aria-hidden="true">
        {stages.map((stage, index) => (
          <span key={stage} className="run-progress__leg" data-passed={index < current - 1 || undefined}>
            {index === current - 1 && <ContextualIllustration image="running-shoe" />}
          </span>
        ))}
        <Flag size={16} strokeWidth={2.4} />
      </span>
    </div>
  )
}
