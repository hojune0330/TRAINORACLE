import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { resolveCatalogBinding } from "@impl/prescription/catalog-session-binding"
import { createGoalTrainingProgramPreview } from "../../domain/goal-training-program"
import { GoalProgramPreviewOverview, GoalProgramSession } from "./GoalProgramPreviewOverview"

function fixture() {
  const result = createGoalTrainingProgramPreview({ goalMinutes: 30, dateChoice: { kind: "START", startDate: "2026-10-24" },
    today: "2026-10-24", generatedAt: "2026-10-24T00:00:00.000Z", experienceBand: "EXPERIENCED",
    availableDayCount: 3, trainingTimePreference: "VARIES", goalPaceConfirmed: true })
  if (result.kind !== "preview") throw new Error(result.kind)
  return result.preview
}
type ProgramDay = ReturnType<typeof fixture>["days"][number]
function firstWorkout() {
  return fixture().days.find(day => day.session.role !== "REST")!
}
function showSession(day: ProgramDay = firstWorkout()) {
  return render(<GoalProgramSession session={day.session} date={day.date} label="첫 훈련" />)
}
afterEach(cleanup)

describe("goal preview summary and shared prescription", () => {
  it("counts actual source days and separates initial defaults from personal recommendations", () => {
    const source = fixture(), before = JSON.stringify(source), edit = vi.fn()
    const view = render(<GoalProgramPreviewOverview source={source} scheduleOrigin="DEFAULT"
      onEditSchedule={edit} onEditBasis={vi.fn()} />)
    const composition = screen.getByRole("region", { name: "계획 구성" })
    expect(composition).toHaveTextContent("훈련 9회")
    expect(composition).toHaveTextContent("휴식 20일")
    expect(composition).toHaveTextContent("기본값 3일은 개인별로 계산한 횟수가 아니에요.")
    fireEvent.click(screen.getByText("계획을 만든 기준"))
    expect(screen.getByText(/개인별로 계산한 횟수가 아니에요/)).toBeVisible()
    fireEvent.click(screen.getByRole("button", { name: "훈련 횟수 바꾸기" }))
    expect(edit).toHaveBeenCalledOnce()
    expect(screen.queryByRole("region", { name: "선택한 훈련 구간" })).not.toBeInTheDocument()
    view.rerender(<GoalProgramPreviewOverview source={source} scheduleOrigin="USER" />)
    expect(composition).toHaveTextContent("직접 고른 훈련일 수예요.")
    expect(composition).not.toHaveTextContent("기본값 3일")
    view.rerender(<GoalProgramPreviewOverview source={source} />)
    expect(composition).toHaveTextContent("직접 고른 날 수인지 기본값인지 알 수 없어요.")
    expect(JSON.stringify(source)).toBe(before)
  })

  it("draws the verified workout with its exact parts, without extra repeats or a warmup", () => {
    const day = firstWorkout(), before = JSON.stringify(day)
    const binding = day.session.prescription.kind === "RPE_TIME_RANGE" && day.session.prescription.catalogWorkout
    if (!binding) throw new Error("Expected a bound first workout")
    // The real generated first workout is the catalog's 22 + 2 + 23 minute session.
    expect(resolveCatalogBinding(binding)!.steps.map(step => step.seconds?.minimum)).toEqual([1320, 120, 1380])
    showSession(day)
    const shown = screen.getByRole("region", { name: "선택한 훈련 구간" })
    expect(shown.querySelectorAll(".workout-profile [data-part=work]")).toHaveLength(2)
    expect(shown).toHaveTextContent("22, 23분")
    expect(shown).toHaveTextContent("총 47분")
    expect(shown).not.toHaveTextContent(/준비 운동|정리 운동/)
    expect(screen.getByText(/통증.*(멈추|중단)/)).toBeVisible()
    expect(screen.queryByRole("button", { name: /순서 재생|다음 구간|이전 구간/ })).not.toBeInTheDocument()
    expect(JSON.stringify(day)).toBe(before)
  })

  it("draws the newly chosen date and workout, leaving nothing of the last one", () => {
    const day = firstWorkout()
    const different = fixture().days.find(candidate => candidate.session.role !== "REST"
      && JSON.stringify(candidate.session.prescription) !== JSON.stringify(day.session.prescription))!
    const view = showSession(day)
    view.rerender(<GoalProgramSession session={different.session} date={different.date} label="선택한 훈련" />)
    const shown = screen.getByRole("region", { name: "선택한 훈련 구간" })
    expect(shown).toHaveTextContent("선택한 훈련")
    expect(shown).not.toHaveTextContent("첫 훈련")
    expect(shown).not.toHaveTextContent("22, 23분")
  })

  it("does not show unverified steps or substitute the old duration when the catalog fingerprint is damaged", () => {
    const day = firstWorkout()
    if (day.session.role === "REST" || day.session.prescription.kind !== "RPE_TIME_RANGE" || !day.session.prescription.catalogWorkout) throw new Error("Missing binding")
    const damaged: ProgramDay = { ...day, session: { ...day.session, prescription: {
      ...day.session.prescription, durationMinutes: { minimum: 123, maximum: 123 },
      catalogWorkout: { ...day.session.prescription.catalogWorkout, catalogFingerprint: "invalid" },
    } } }
    showSession(damaged)
    expect(screen.getByRole("alert")).toHaveTextContent("구간을 확인하지 못해 시간과 속도를 표시하지 않아요")
    const shown = screen.getByRole("region", { name: "선택한 훈련 구간" })
    expect(shown.querySelector(".workout-profile, .workout-board")).toBeNull()
    expect(shown).not.toHaveTextContent(/123분|47분|22|23분/)
  })

  it("shows explicit rest without a drawn workout or invented recovery tasks", () => {
    const rest = fixture().days.find(day => day.session.role === "REST")!
    showSession(rest)
    expect(screen.getByRole("region", { name: "선택한 날짜의 휴식" })).toHaveTextContent("휴식")
    expect(document.querySelector(".workout-profile")).toBeNull()
    expect(screen.queryByRole("button")).not.toBeInTheDocument()
  })
})
