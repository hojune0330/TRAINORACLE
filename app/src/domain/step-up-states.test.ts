import { describe, expect, it } from "vitest"
import { reduceAcceptance as acceptTrial, reduceOutcome as finishCycle, prescribedIds, readyForTrial, startStepUp, STEP_UP_ENABLED, STEP_UP_TABLE,
  type CycleOutcome, type StepUpPolicy, type StepUpState } from "./step-up-states"

const policy: StepUpPolicy = { cleanBeforeTrial: 2, cleanToGraduate: 2, cooldownCycles: 1, undecidedLimit: 2 }
const OUTCOMES = Object.keys(STEP_UP_TABLE.BASELINE) as CycleOutcome[]
const level = (id: string) => Number(id.split(":")[1])
/** Says yes to every offer, always for the first workout that earned it: the most eager athlete possible. */
const accept = (state: StepUpState) => {
  const item = readyForTrial(state, policy)[0]
  return item ? acceptTrial(state, item.key, item.baselineId.split(":")[0] + ":" + (level(item.baselineId) + 1), policy) : state
}
const play = (outcomes: string, state = startStepUp(["A:0", "B:0"])) => {
  const short: Record<string, CycleOutcome> = { o: "CLEAN", x: "OVERLOAD", e: "OTHER_HARD", m: "MISSING", p: "PAIN" }
  return [...outcomes].reduce((s, o) => accept(finishCycle(s, short[o]!, policy)), state)
}

describe("step-up states", () => {
  it("is off", () => { expect(STEP_UP_ENABLED).toBe(false) })
  it("goes on trial, then graduates", () => {
    expect(play("oo").phase).toMatchObject({ kind: "TRIAL", key: "MAIN_1", trialId: "A:1" })
    expect(play("oooo")).toMatchObject({ items: [{ baselineId: "A:1", failures: 0 }, { baselineId: "B:0" }], phase: { kind: "BASELINE", clean: 0 } })
  })
  it("returns to the confirmed amount after overload, rests, and asks for one more clean cycle next time", () => {
    const back = play("oox")
    expect(back.phase).toEqual({ kind: "COOLDOWN", remaining: 1 })
    expect(prescribedIds(back)).toEqual(["A:0", "B:0"])
    expect(back.items[0]!.failures).toBe(1)
    const waited = finishCycle(finishCycle(finishCycle(back, "CLEAN", policy), "CLEAN", policy), "CLEAN", policy)
    expect(readyForTrial(waited, policy).map(i => i.key)).toEqual(["MAIN_2"])
  })
  it("holds on a missing log without rolling back, and keeps what was already shown", () => {
    const held = play("ooom")
    expect(held.phase).toMatchObject({ kind: "HOLD", trialId: "A:1", clean: 1 })
    expect(held.items[0]!.failures).toBe(0)
    expect(finishCycle(held, "CLEAN", policy).items[0]!.baselineId).toBe("A:1")
  })
  it("does not keep an unproven amount forever, and does not call that a failure", () => {
    for (const silent of ["oomm", "ooee", "oome"]) {
      expect(play(silent)).toMatchObject({ items: [{ baselineId: "A:0", failures: 0 }, {}], phase: { kind: "BASELINE" } })
    }
  })
  it("does not count pain as proof that the amount was too much", () => {
    expect(play("oop")).toMatchObject({ items: [{ failures: 0 }, {}], phase: { kind: "COOLDOWN" } })
  })
  it("ignores a second trial and an unearned one", () => {
    const trial = play("oo")
    expect(acceptTrial(trial, "MAIN_2", "B:1", policy)).toBe(trial)
    const early = play("o")
    expect(acceptTrial(early, "MAIN_1", "A:1", policy)).toBe(early)
  })
  it("holds its promises for every possible eight cycles", () => {
    let paths = 0
    const walk = (state: StepUpState, depth: number, sinceRollback: number, unanswered: number) => {
      if (depth === 8) { paths++; return }
      for (const outcome of OUTCOMES) {
        const before = prescribedIds(state), read = finishCycle(state, outcome, policy), next = accept(read), after = prescribedIds(next)
        const ups = after.filter((id, i) => level(id) > level(before[i]!)).length
        const raised = after.filter((id, i) => id !== next.items[i]!.baselineId).length
        if (ups > 1 || raised > 1 || after.some((id, i) => level(id) - level(before[i]!) > 1)) throw Error("more than one step")
        if (ups && outcome !== "CLEAN") throw Error("raised without a clean cycle")
        if (ups && sinceRollback < policy.cooldownCycles + policy.cleanBeforeTrial - 1) throw Error("raised again too soon")
        if (outcome === "OVERLOAD" && raised) throw Error("still raised after overload")
        const waiting = raised && (outcome === "MISSING" || outcome === "OTHER_HARD") ? unanswered + 1 : 0
        if (waiting >= policy.undecidedLimit) throw Error("unproven amount kept")
        walk(next, depth + 1, read.phase.kind === "COOLDOWN" && state.phase.kind !== "COOLDOWN" ? 0 : sinceRollback + 1, waiting)
      }
    }
    walk(startStepUp(["A:0", "B:0"]), 0, 99, 0)
    expect(paths).toBe(5 ** 8)
  })
})
