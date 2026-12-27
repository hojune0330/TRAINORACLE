import type { PlanBetaStateV3 } from "./plan-beta-schema"
import { createPlannedSessionLogDraft } from "./planned-session-link"
import type { PostSessionEntry } from "./journal-schema"
import { FIELD_PROVENANCE } from "./field-provenance"

export function linkedRest(entry: PostSessionEntry, outcome: "RESTED" | "SKIPPED" = "RESTED"): PostSessionEntry {
  return { ...entry, activityOutcome: outcome, activitySlot: undefined, painCheckStatus: undefined, rpe: 0,
    captureDepth: "QUICK", objectiveDataState: "NONE", planExecutionRelation: "MODIFIED", fieldProvenance: {
      activityOutcome: { provenance: FIELD_PROVENANCE.explicit }, plannedSessionLink: { provenance: FIELD_PROVENANCE.explicit },
      planExecutionRelation: { provenance: FIELD_PROVENANCE.derived,
        derivationRuleId: "QUICK_PLAN_EXECUTION_RELATION_V2", derivedFrom: ["activityOutcome", "activitySlot", "plannedSessionLink"] },
    } }
}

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
