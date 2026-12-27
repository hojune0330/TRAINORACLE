// 전체 삭제 계약 테스트.
//
// 핵심 계약:
//  1) 일지·계획·계정 흔적이 모두 사라진다
//  2) **삭제 기록(tombstone)은 기본으로 남는다** — 안 남기면 다음 동기화에서
//     서버 사본이 되살아나 삭제가 무효가 된다
//  3) 명시적으로 요청하면 삭제 기록도 지운다
//  4) 실패를 숨기지 않는다
import { beforeEach, describe, expect, it } from "vitest"
import { ATHLETE_RECORDS_STORAGE_KEY } from "./athlete-records"
import { recoverPendingSync } from "./account/sync-recovery"
import { eraseAllLocalData, erasableKeys } from "./erase-local-data"
import { ENGAGEMENT_STORAGE_KEY } from "./engagement"
import { LOCAL_JOURNAL_OWNERSHIP_KEY } from "./account/local-journal-ownership"
import { ACCOUNT_DELETION_BOUNDARY_PREFIX, closeAccountDeletionBoundary, isAccountDeletionClosed } from "./account/account-deletion-boundary"

const JOURNAL = "trainoracle.journal.v1"
const TOMBSTONES = "trainoracle.sync.tombstones.v1"
const AUTH = "trainoracle.auth.v1"
const AUTH_CODE_VERIFIER = "trainoracle.auth.v1-code-verifier"
const AUTH_QUARANTINE = "trainoracle.auth.quarantine.v1"
const EMAIL_BROWSER_PROOF = "trainoracle.account.email-browser-proof.v1"
const AUTH_SCOPE_REFRESH = "trainoracle.auth.scope-refresh.v1"
const PLAN = "trainoracle.plan-beta.v1"
const PLAN_ADAPTATION = "trainoracle.plan-beta.adaptation.v1"
const PLAN_ADAPTATION_CONTEXT = "trainoracle.plan-adaptation-context.v1"
const CONSENT = "trainoracle.sync.consent.v1"
const SYNC_OWNER = "trainoracle.sync.owner.v1"
const SYNC_RECOVERY = "trainoracle.sync.recovery.v1"
const PRIVATE_MEMO_VAULT = "trainoracle.private-memo.v1"
const PRIVATE_NOTE_RECOVERY = "trainoracle.private-note.recovery.v1"
const DECORATIONS_V1 = "trainoracle.decorations.v1"
const DECORATIONS_V2 = "trainoracle.decorations.v2"
const JOURNAL_OWNERSHIP = LOCAL_JOURNAL_OWNERSHIP_KEY

beforeEach(() => {
  window.localStorage.clear()
  window.sessionStorage.clear()
})

it("preserves the account terminal record by default and erases durable traces only with the existing explicit option", () => {
  const owner = "erase-confirmed-deleted-owner"
  const key = ACCOUNT_DELETION_BOUNDARY_PREFIX + owner
  closeAccountDeletionBoundary(owner, "2026-10-07T00:00:00Z")
  expect(erasableKeys()).not.toContain(key)
  eraseAllLocalData()
  expect(localStorage.getItem(key)).toBe("2026-10-07T00:00:00Z")
  expect(erasableKeys({ includeDeletionRecord: true })).toContain(key)
  eraseAllLocalData({ includeDeletionRecord: true })
  expect(localStorage.getItem(key)).toBeNull()
  expect(isAccountDeletionClosed(owner)).toBe(true) // this tab's deleted session stays terminal
})

it.each([1, 3])("erases adjusted originals v%s for guest and every account without parsing private content", version => {
  const keys = [`trainoracle.adjusted-plan-originals.v${version}`,
    `trainoracle.adjusted-plan-originals.v${version}.account.athlete-a`,
    `trainoracle.adjusted-plan-originals.v${version}.account.athlete-b`]
  for (const key of keys) localStorage.setItem(key, "{unreadable-private-original")
  localStorage.setItem("another-app-data", "keep")
  eraseAllLocalData()
  for (const key of keys) expect(localStorage.getItem(key)).toBeNull()
  expect(localStorage.getItem("another-app-data")).toBe("keep")
})

it("erases goal-program wrappers and preserved whole-program history for guest and every owner without parsing private content", () => {
  const bases = ["trainoracle.goal-training-program.v1", "trainoracle.goal-training-program.history.v1"]
  const keys = bases.flatMap(base => [base, `${base}.account.athlete-a`, `${base}.account.athlete-b`])
  for (const key of keys) localStorage.setItem(key, "{unreadable-private-program")
  localStorage.setItem("another-app-data", "keep")
  expect(eraseAllLocalData().ok).toBe(true)
  for (const key of keys) expect(localStorage.getItem(key)).toBeNull()
  expect(localStorage.getItem("another-app-data")).toBe("keep")
})

function seed(): void {
  window.localStorage.setItem(JOURNAL, JSON.stringify([{ id: "a" }, { id: "b" }]))
  window.localStorage.setItem(
    ATHLETE_RECORDS_STORAGE_KEY,
    JSON.stringify([{ id: "pb-5000" }]),
  )
  window.localStorage.setItem(PLAN, JSON.stringify({ picked: "x" }))
  window.localStorage.setItem(PLAN_ADAPTATION, JSON.stringify({ pending: "next-frame" }))
  window.localStorage.setItem(PLAN_ADAPTATION_CONTEXT, JSON.stringify({ candidates: [] }))
  window.localStorage.setItem(AUTH, JSON.stringify({ token: "secret" }))
  window.localStorage.setItem(AUTH_CODE_VERIFIER, "pkce-secret")
  window.localStorage.setItem(AUTH_QUARANTINE, JSON.stringify({ attemptId: "a".repeat(32) }))
  window.localStorage.setItem(EMAIL_BROWSER_PROOF, JSON.stringify({ attemptId: "a".repeat(32) }))
  window.localStorage.setItem(AUTH_SCOPE_REFRESH, "old-refresh-nonce")
  window.localStorage.setItem(CONSENT, JSON.stringify({ enabled: true }))
  window.localStorage.setItem(SYNC_OWNER, "athlete-a")
  window.localStorage.setItem(SYNC_RECOVERY, JSON.stringify({
    version: 1,
    userId: "athlete-a",
    startedAt: "2026-08-02T00:00:00.000Z",
    entries: [{
      id: "recoverable-entry",
      kind: "post-session",
      date: "2026-08-02",
      savedAt: "2026-08-02T00:00:00.000Z",
      syncState: "local",
      system: "base",
      title: "recovery",
      distanceKm: "8",
      durationMin: "45",
      avgPace: "5:30",
      rpe: 4,
      memo: "",
    }],
    tombstones: [],
  }))
  window.localStorage.setItem(PRIVATE_MEMO_VAULT, JSON.stringify({
    version: 1,
    records: { private: { encrypted: { ciphertext: "secret" } } },
  }))
  window.sessionStorage.setItem(PRIVATE_NOTE_RECOVERY, "session-secret")
  window.localStorage.setItem(DECORATIONS_V1, JSON.stringify({ version: 1 }))
  window.localStorage.setItem(DECORATIONS_V2, JSON.stringify({ version: 2 }))
  window.localStorage.setItem(TOMBSTONES, JSON.stringify([{ id: "gone", deletedAt: "2026-07-20T00:00:00.000Z" }]))
  window.localStorage.setItem(JOURNAL_OWNERSHIP, JSON.stringify({
    schemaVersion: 1,
    ownerByEntryId: { a: "athlete-a", b: "athlete-a", gone: "athlete-a" },
  }))
}

describe("eraseAllLocalData", () => {
  it("removes preserved legacy-plan originals for guests and every local account", () => {
    const keys = ["trainoracle.plan-beta.legacy-originals.v1",
      "trainoracle.plan-beta.legacy-originals.v1.account.athlete-a",
      "trainoracle.plan-beta.legacy-originals.v1.account.athlete-b"]
    for (const key of keys) localStorage.setItem(key, "synthetic archived original")
    expect(eraseAllLocalData().ok).toBe(true)
    for (const key of keys) expect(localStorage.getItem(key)).toBeNull()
  })

  it("로그인 토큰과 진행 중이던 인증 보호 상태를 모두 지운다", () => {
    seed()
    const result = eraseAllLocalData()
    expect(result.ok).toBe(true)
    for (const key of [AUTH, AUTH_CODE_VERIFIER, AUTH_QUARANTINE, EMAIL_BROWSER_PROOF, AUTH_SCOPE_REFRESH]) {
      expect(erasableKeys()).toContain(key)
      expect(window.localStorage.getItem(key)).toBeNull()
    }
  })

  it("일지와 계획을 지운다", () => {
    seed()
    const result = eraseAllLocalData()
    expect(result.ok).toBe(true)
    expect(window.localStorage.getItem(JOURNAL)).toBeNull()
    expect(window.localStorage.getItem(PLAN)).toBeNull()
  })

  it("다음 계획 조정 결정과 후보 컨텍스트도 지운다", () => {
    seed()
    const result = eraseAllLocalData()
    expect(result.ok).toBe(true)
    expect(erasableKeys()).toContain(PLAN_ADAPTATION)
    expect(erasableKeys()).toContain("trainoracle.archived-pain-answers.v1")
    expect(erasableKeys()).toContain(PLAN_ADAPTATION_CONTEXT)
    expect(window.localStorage.getItem(PLAN_ADAPTATION)).toBeNull()
    expect(window.localStorage.getItem(PLAN_ADAPTATION_CONTEXT)).toBeNull()
  })

  it("구조화 선수 기록도 지운다", () => {
    seed()
    const result = eraseAllLocalData()
    expect(result.ok).toBe(true)
    expect(erasableKeys()).toContain(ATHLETE_RECORDS_STORAGE_KEY)
    expect(erasableKeys()).toContain(ENGAGEMENT_STORAGE_KEY)
    expect(window.localStorage.getItem(ATHLETE_RECORDS_STORAGE_KEY)).toBeNull()
  })

  it("꾸미기 보유·배치 상태와 이전 형식도 지운다", () => {
    seed()
    const result = eraseAllLocalData()
    expect(result.ok).toBe(true)
    expect(erasableKeys()).toContain(DECORATIONS_V1)
    expect(erasableKeys()).toContain(DECORATIONS_V2)
    expect(window.localStorage.getItem(DECORATIONS_V1)).toBeNull()
    expect(window.localStorage.getItem(DECORATIONS_V2)).toBeNull()
  })

  it("로그인 토큰과 동기화 동의를 지운다 (기기 양도 대비)", () => {
    seed()
    eraseAllLocalData()
    expect(window.localStorage.getItem(AUTH)).toBeNull()
    expect(window.localStorage.getItem(CONSENT)).toBeNull()
  })

  // 회귀 A-1: 이 키에는 계정 userId가 평문으로 들어 있다. 예전에는 삭제
  // 기록과 한 묶음이라 기본 삭제에서 빠졌고, 이 파일의 테스트가
  // `toBe("athlete-a")`로 그 상태를 **정상이라고 고정**하고 있었다. 화면은
  // "일지·계획·로그인 정보를 모두 지워요"라고 말하므로 그 상태는 거짓이었다.
  it("동기화 소유자 userId를 지운다 — 화면이 약속한 '로그인 정보 전부'에 포함된다", () => {
    seed()
    eraseAllLocalData()
    expect(window.localStorage.getItem(SYNC_OWNER)).toBeNull()
  })

  // 회귀 A-2: claimSyncOwner는 owner 키가 있으면 다른 userId의 동기화를
  // 영구히 막는다("다른 계정과 연결되어 있어요"). 기기를 넘겨받은 사람이
  // 전부 지웠는데도 자기 계정을 쓸 수 없으면 안 된다 — 화면에 이를 푸는
  // 수단이 없기 때문에 전체 삭제가 유일한 탈출구다.
  it("전체 삭제 후에는 다른 계정도 이 기기를 쓸 수 있다 (소유자 잠금이 풀린다)", () => {
    seed()
    eraseAllLocalData()
    // owner 키가 비어 있어야 claimSyncOwner가 새 userId를 받아들인다
    expect(window.localStorage.getItem(SYNC_OWNER)).toBeNull()
  })

  it("중단된 동기화 복구본도 지운다 — 삭제한 일지가 다시 살아나면 안 된다", () => {
    seed()
    eraseAllLocalData()
    expect(erasableKeys()).toContain(SYNC_RECOVERY)
    expect(window.localStorage.getItem(SYNC_RECOVERY)).toBeNull()
    expect(recoverPendingSync("athlete-a")).toEqual({ ok: true, recovered: false })
    expect(window.localStorage.getItem(JOURNAL)).toBeNull()
  })

  it("전체 삭제 뒤 새 계정의 동기화를 오래된 복구본이 막지 않는다", () => {
    seed()
    eraseAllLocalData()
    expect(recoverPendingSync("athlete-b")).toEqual({ ok: true, recovered: false })
  })

  it("암호화된 개인 메모 보관함과 현재 탭의 복구 코드도 지운다", () => {
    seed()
    eraseAllLocalData()
    expect(erasableKeys()).toContain(PRIVATE_MEMO_VAULT)
    expect(erasableKeys()).toContain(PRIVATE_NOTE_RECOVERY)
    expect(window.localStorage.getItem(PRIVATE_MEMO_VAULT)).toBeNull()
    expect(window.sessionStorage.getItem(PRIVATE_NOTE_RECOVERY)).toBeNull()
  })

  it("삭제 기록은 기본으로 **남긴다** — 서버 사본 부활 방지", () => {
    seed()
    eraseAllLocalData()
    // 이게 사라지면 다음 동기화에서 지운 일지가 전부 되돌아온다.
    // 부활 방지 근거가 실제로 적용되는 키는 이것 하나뿐이다.
    expect(window.localStorage.getItem(TOMBSTONES)).not.toBeNull()
    expect(JSON.parse(window.localStorage.getItem(JOURNAL_OWNERSHIP) ?? "{}").ownerByEntryId)
      .toEqual({ gone: "athlete-a" })
  })

  it("명시적으로 요청하면 삭제 기록도 지운다", () => {
    seed()
    const result = eraseAllLocalData({ includeDeletionRecord: true })
    expect(result.ok).toBe(true)
    expect(window.localStorage.getItem(TOMBSTONES)).toBeNull()
    expect(window.localStorage.getItem(JOURNAL_OWNERSHIP)).toBeNull()
  })

  it("지운 개수를 정확히 보고한다", () => {
    window.localStorage.setItem(JOURNAL, "[]")
    window.localStorage.setItem(AUTH, "{}")
    const result = eraseAllLocalData()
    // 존재하던 2개만 센다 — 없던 키를 지웠다고 부풀리지 않는다
    expect(result.cleared).toBe(2)
    expect(result.failed).toEqual([])
  })

  it("아무것도 없어도 안전하게 동작한다", () => {
    const result = eraseAllLocalData()
    expect(result.ok).toBe(true)
    expect(result.cleared).toBe(0)
  })

  it("지워질 키 목록을 미리 보여줄 수 있다", () => {
    expect(erasableKeys()).toContain(JOURNAL)
    // owner userId는 기본 목록에 **들어간다** — 화면이 지운다고 말하는 대상이다
    expect(erasableKeys()).toContain(SYNC_OWNER)
    // 삭제 기록만 기본에서 빠진다(부활 방지)
    expect(erasableKeys()).not.toContain(TOMBSTONES)
    expect(erasableKeys({ includeDeletionRecord: true })).toContain(TOMBSTONES)
    expect(erasableKeys({ includeDeletionRecord: true })).toContain(JOURNAL_OWNERSHIP)
  })

  it("전체 삭제 후 일지를 읽으면 비어 있다", () => {
    seed()
    eraseAllLocalData()
    const raw = window.localStorage.getItem(JOURNAL)
    expect(raw).toBeNull()
  })
  it("휴지통도 지운다 — 지운 일지의 메모 원문이 기기에 남으면 안 된다", () => {
    // 휴지통에는 되돌리기용으로 일지 원본(메모 포함)이 통째로 들어 있다.
    // 여기가 빠지면 "이 기기의 내 데이터 전부 지우기"가 거짓이 된다.
    const TRASH = "trainoracle.journal.trash.v1"
    window.localStorage.setItem(TRASH, JSON.stringify([
      { entry: { id: "a", kind: "post-session", memo: "사적인메모" }, deletedAt: "2026-07-20T00:00:00.000Z" },
    ]))
    expect(erasableKeys()).toContain(TRASH)
    const result = eraseAllLocalData()
    expect(result.ok).toBe(true)
    expect(window.localStorage.getItem(TRASH)).toBeNull()
  })
})
