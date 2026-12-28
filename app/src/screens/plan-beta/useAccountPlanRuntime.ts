import { createContext, useCallback, useEffect, useRef, useState } from "react"
import { ACCOUNT_PLAN_EVENT, accountPlanService, type AccountPlanMutation, type AccountPlanService, type AccountPlanResult } from "../../domain/account/account-plan-service"

type AccountPlanRuntime = {
  view: ReturnType<AccountPlanService["snapshot"]> | null;
  mutate: (command: AccountPlanMutation) => Promise<AccountPlanResult>;
  retry: (freshReview?: () => boolean) => Promise<AccountPlanResult>;
}

// A cached plan stays readable while this screen verifies its write baseline.
export const PlanProgressHold = createContext<string | null>(null)

export function progressHoldMessage(view: AccountPlanRuntime["view"]): string | null {
  if (!view) return null
  if (view.status === "LOADING" || view.status === "IDLE") return "계획을 불러온 뒤에 진행을 기록할 수 있어요."
  if (view.status === "FAILED") return "상세 화면을 닫고 계획 저장을 다시 확인해 주세요."
  if (view.status !== "READY" || !view.fingerprint || view.currentPlan?.kind !== "read_only")
    return "먼저 계획의 저장 상태를 확인해 주세요."
  if ("migrationRequired" in view && view.migrationRequired)
    return "진행을 기록하려면 훈련 화면에서 저장 방식을 먼저 옮겨 주세요."
  return null
}

function visibleSnapshot(service: AccountPlanService | null, checking: boolean): AccountPlanRuntime["view"] {
  const view = service?.snapshot() ?? null
  return checking && view?.status === "READY" && view.currentPlan ? { ...view, status: "LOADING" } : view
}

/** Parent mounts this once per account epoch; never writes the legacy device plan key. */
export function useAccountPlanRuntime(service: AccountPlanService | null = accountPlanService()): AccountPlanRuntime {
  const [stored, setStored] = useState<{ service: AccountPlanService | null; view: ReturnType<AccountPlanService["snapshot"]> | null }>(
    () => ({ service, view: visibleSnapshot(service, true) }))
  const view = stored.service === service ? stored.view : visibleSnapshot(service, true)
  const activeService = useRef(service)
  activeService.current = service
  useEffect(() => {
    let current = true, checking = true
    const refresh = () => { if (current) setStored({ service, view: visibleSnapshot(service, checking) }) }
    window.addEventListener(ACCOUNT_PLAN_EVENT, refresh)
    refresh()
    void service?.hydrate().finally(() => { checking = false; refresh() })
    return () => { current = false; window.removeEventListener(ACCOUNT_PLAN_EVENT, refresh) }
  }, [service])
  const mutate = useCallback(async (command: AccountPlanMutation) => {
    // Bind to the screen's rendered version, not whichever version is newest after a click.
    if (!service || !view?.fingerprint) return "STALE" as const
    const result = await service.mutate(command, view.fingerprint)
    if (activeService.current === service) setStored({ service, view: service.snapshot() })
    return result
  }, [service, view?.fingerprint])
  const retry = useCallback(async (freshReview?: () => boolean) => {
    if (!service) return "FAILED" as const
    const result = await service.retry(freshReview)
    if (activeService.current === service) setStored({ service, view: service.snapshot() })
    return result
  }, [service])
  return { view, mutate, retry }
}
