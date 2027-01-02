import { resolveCatalogBinding } from "@impl/prescription/catalog-session-binding"
import type { PlanBetaStateV3 } from "./plan-beta-schema"
import { createPlannedSessionLogDraft } from "./planned-session-link"
import type { PostSessionEntry } from "./journal-schema"
import { FIELD_PROVENANCE } from "./field-provenance"

export function linkedEvidence(predecessor: PlanBetaStateV3, rpe: number, savedAt: string, role = "QUALITY"): PostSessionEntry[] {
  return predecessor.activePlan.sessions.filter(s => s.role === role).map(s => {
    const draft = createPlannedSessionLogDraft(predecessor, s, savedAt)!
    return { id: `cycle-${draft.date}-${s.slot}`, kind: "post-session", date: draft.date, savedAt,
      syncState: "local", system: "", title: "", distanceKm: "", durationMin: "", avgPace: "", rpe,
      memo: "", activityOutcome: "COMPLETED", planExecutionRelation: "AS_PLANNED", activitySlot: s.slot, painCheckStatus: "NO_SIGNAL_REPORTED",
      fieldProvenance: { rpe: { provenance: FIELD_PROVENANCE.explicit },
        activityOutcome: { provenance: FIELD_PROVENANCE.explicit }, activitySlot: { provenance: FIELD_PROVENANCE.explicit },
        painCheckStatus: { provenance: FIELD_PROVENANCE.explicit },
        plannedSessionLink: { provenance: FIELD_PROVENANCE.explicit },
        planExecutionRelation: { provenance: FIELD_PROVENANCE.derived,
          derivationRuleId: "QUICK_PLAN_EXECUTION_RELATION_V2", derivedFrom: ["activityOutcome", "activitySlot", "plannedSessionLink"] } },
      plannedSessionLink: draft.link }
  })
}

export function withSegments(plan: PlanBetaStateV3, entry: PostSessionEntry, dose?: "no-segments" | "omit-last" | "shorten" | "change-recovery"): PostSessionEntry {
  if (dose === "no-segments") return entry
  const link = entry.plannedSessionLink!
  const session = plan.activePlan.sessions.find(s => s.day === link.sessionDay && s.slot === link.sessionSlot)!
  const p = session.prescription
  if (p.kind !== "RPE_TIME_RANGE" || !p.catalogWorkout) throw Error("No catalog workout")
  const calc = resolveCatalogBinding(p.catalogWorkout)!
  const main = calc.steps.filter(s => s.phase === "main")
  const last = main.filter(s => s.kind === "WORK").at(-1)
  const results = main.filter(s => dose !== "omit-last" || s !== last).map(s => ({
    key: s.key, ...(s.distanceM !== null && { distanceM: s.distanceM }),
    ...(s.seconds && { seconds: s.seconds.maximum + (s === last && dose === "shorten" ? -5
      : s.kind === "RECOVERY" && dose === "change-recovery" ? 30 : 0) }),
  }))
  return { ...entry, exerciseLog: { version: 1, source: "SELF_REPORTED", components: [], plannedSegments: {
    version: 1, source: "SELF_REPORTED", plannedSessionId: link.plannedSessionId,
    sessionContentFingerprint: link.sessionContentFingerprint, calculationFingerprint: calc.fingerprint, results,
  } } }
}

/** The same planned session, not done because it was too much that day. */
export function missedTooHard(entry: PostSessionEntry): PostSessionEntry {
  const { activitySlot: _slot, painCheckStatus: _pain, ...rest } = entry
  const { activitySlot: _s, painCheckStatus: _p, rpe: _r, ...fields } = entry.fieldProvenance!
  return { ...rest, rpe: 0, objectiveDataState: "NONE", activityOutcome: "SKIPPED", planExecutionRelation: "MODIFIED", planChangeReason: "TOO_HARD",
    fieldProvenance: { ...fields, rpe: { provenance: FIELD_PROVENANCE.missing }, planChangeReason: { provenance: FIELD_PROVENANCE.explicit } } }
}
