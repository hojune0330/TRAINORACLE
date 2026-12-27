import React from "react"
import { SectionLb } from "../../components/JournalPrimitives"
import {
  requestServerAccountDeletion,
  savePrivateProfile,
} from "../../domain/account/account-service"
import type {
  AccountActionResult,
  SaveProfileInput,
} from "../../domain/account/account-service"
import { profileFromBirthDate } from "../../domain/account/profile"
import type { AccountLegalDocument } from "../../domain/account/config"
import { inputStyle, primaryBtn, secondaryBtn } from "./styles"
import { formatBirthDateInput } from "./birth-date-input"

type BetaAccountSettingsProps = {
  readonly userId: string
  readonly today: string
  readonly legalDocuments: {
    readonly privacyPolicy: AccountLegalDocument
    readonly termsOfService: AccountLegalDocument
  }
  readonly initialPrivacyAcknowledged?: boolean
  readonly initialTermsAcknowledged?: boolean
  readonly profileSetupComplete?: boolean
  readonly completionOnly?: boolean
  readonly dataRightsOnly?: boolean
  readonly onCompleted?: () => void
  readonly onSaveProfile?: (input: SaveProfileInput) => Promise<AccountActionResult>
  readonly onRequestDeletion?: (userId: string) => Promise<AccountActionResult>
  readonly onDeletionCompleted?: (() => AccountActionResult | Promise<AccountActionResult>) | undefined
}

export function BetaAccountSettings({
  userId,
  today,
  legalDocuments,
  initialPrivacyAcknowledged = false,
  initialTermsAcknowledged = false,
  profileSetupComplete = false,
  completionOnly = false,
  dataRightsOnly = false,
  onCompleted,
  onSaveProfile = savePrivateProfile,
  onRequestDeletion = requestServerAccountDeletion,
  onDeletionCompleted,
}: BetaAccountSettingsProps) {
  const [birthDate, setBirthDate] = React.useState("")
  const [ageMessage, setAgeMessage] = React.useState<string | null>(null)
  const [notice, setNotice] = React.useState<string | null>(null)
  const [deletionConfirming, setDeletionConfirming] = React.useState(false)
  const [busy, setBusy] = React.useState(false)
  const [privacyAcknowledged, setPrivacyAcknowledged] = React.useState(initialPrivacyAcknowledged)
  const [termsAcknowledged, setTermsAcknowledged] = React.useState(initialTermsAcknowledged)

  const save = async () => {
    setNotice(null)
    try {
      const profile = profileFromBirthDate(birthDate, today)
      if (profile.ageBand === "UNDER_14") {
        setAgeMessage("온라인 계정은 만 14세부터 만들 수 있어요. 기기 일지와 훈련 계획은 그대로 사용할 수 있어요.")
        return
      }
      setAgeMessage("계정 기능을 사용할 수 있는 나이예요.")
    } catch (error) {
      if (error instanceof RangeError) {
        setNotice("생년월일을 확인해 주세요.")
        return
      }
      throw error
    }
    setBusy(true)
    const result = await onSaveProfile({
      userId,
      birthDate,
      privacyPolicyVersion: legalDocuments.privacyPolicy.version,
      termsOfServiceVersion: legalDocuments.termsOfService.version,
    })
    setBusy(false)
    setNotice(result.message)
    if (result.ok) onCompleted?.()
  }

  const requestDeletion = async () => {
    setBusy(true)
    try {
      let result: AccountActionResult
      try {
        result = await onRequestDeletion(userId)
      } catch {
        result = { ok: false, message: "계정 삭제 요청을 보내지 못했어요." }
      }
      if (!result.ok || onDeletionCompleted === undefined) {
        setNotice(result.message)
        return
      }
      try {
        const exitResult = await onDeletionCompleted()
        setNotice(exitResult.message)
      } catch {
        setNotice("계정 삭제 요청은 저장했지만 로그아웃 상태를 확인하지 못했어요.")
      }
    } finally {
      setBusy(false)
      setDeletionConfirming(false)
    }
  }

  return (
    <div aria-busy={busy} style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <SectionLb>{dataRightsOnly ? "기존 계정 삭제 요청" : completionOnly ? "가입 마무리" : "계정 정보와 개인정보"}</SectionLb>
      {dataRightsOnly ? null : profileSetupComplete ? (
        <p style={{ fontFamily: "var(--sans)", fontSize: "calc(12.5 * var(--app-px, 1px))", lineHeight: 1.6, color: "var(--ink-2)", margin: 0 }}>
          가입에 필요한 나이 확인과 필수 약관 동의를 저장했어요. 생년월일은 나이 확인에만 쓰고 코치, 분석, 포인트에는 보내지 않아요.
        </p>
      ) : (
        <>
          <label htmlFor="account-birth-date" style={{ fontFamily: "var(--mono)", fontSize: "calc(11 * var(--app-px, 1px))", color: "var(--ink-3)" }}>생년월일</label>
          <input
            id="account-birth-date"
            type="text"
            inputMode="numeric"
            autoComplete="bday"
            maxLength={10}
            placeholder="예: 2000-01-01"
            value={birthDate}
            onChange={(event) => setBirthDate(formatBirthDateInput(event.target.value))}
            style={inputStyle}
          />
          <p style={{ fontFamily: "var(--sans)", fontSize: "calc(11.5 * var(--app-px, 1px))", lineHeight: 1.6, color: "var(--ink-3)", margin: 0 }}>
            생년월일은 나이 확인에만 쓰고 코치, 분석, 포인트에는 보내지 않아요.
          </p>
          <label style={{ display: "flex", alignItems: "flex-start", gap: 8, fontFamily: "var(--sans)", fontSize: "calc(12 * var(--app-px, 1px))", lineHeight: 1.55, color: "var(--ink-2)" }}>
            <input type="checkbox" checked={privacyAcknowledged} onChange={(event) => setPrivacyAcknowledged(event.target.checked)} />
            <span><a href={legalDocuments.privacyPolicy.url} target="_blank" rel="noreferrer">개인정보 처리방침</a>을 읽었어요.</span>
          </label>
          <label style={{ display: "flex", alignItems: "flex-start", gap: 8, fontFamily: "var(--sans)", fontSize: "calc(12 * var(--app-px, 1px))", lineHeight: 1.55, color: "var(--ink-2)" }}>
            <input type="checkbox" checked={termsAcknowledged} onChange={(event) => setTermsAcknowledged(event.target.checked)} />
            <span><a href={legalDocuments.termsOfService.url} target="_blank" rel="noreferrer">이용약관</a>을 읽었어요.</span>
          </label>
          <button type="button" style={primaryBtn} disabled={busy || birthDate === "" || !privacyAcknowledged || !termsAcknowledged} onClick={() => void save()}>
            {busy ? "가입 확인 중…" : completionOnly ? "회원가입 완료" : "계정 정보 저장"}
          </button>
        </>
      )}
      {ageMessage !== null && <p role="status" style={{ fontFamily: "var(--sans)", fontSize: "calc(12.5 * var(--app-px, 1px))", lineHeight: 1.6, margin: 0 }}>{ageMessage}</p>}

      {!completionOnly && (
        <>
          <SectionLb>계정 삭제</SectionLb>
          <p style={{ fontFamily: "var(--sans)", fontSize: "calc(12 * var(--app-px, 1px))", lineHeight: 1.6, color: "var(--ink-2)", margin: 0 }}>
            요청이 서버에 저장되면 계정 접근을 막고 온라인 건강·일지 보관 자료와 교체본·휴지통을 함께 삭제해요. 나머지 계정 정보도 지체 없이 정리할 대상으로 접수하며, 모든 계정·백업 사본의 삭제 완료를 뜻하지는 않아요. 기기 기록은 그대로예요. 남은 정리 항목과 백업 조건은 개인정보처리방침을 확인해 주세요.
          </p>
          {deletionConfirming ? (
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              <button type="button" style={primaryBtn} disabled={busy} onClick={() => void requestDeletion()}>
                네, 계정 삭제를 요청할게요
              </button>
              <button type="button" style={secondaryBtn} disabled={busy} onClick={() => setDeletionConfirming(false)}>
                그만두기
              </button>
            </div>
          ) : (
            <button type="button" style={secondaryBtn} onClick={() => setDeletionConfirming(true)}>
              계정 삭제 요청
            </button>
          )}
        </>
      )}
      {notice !== null && <p role="status" style={{ fontFamily: "var(--mono)", fontSize: "calc(11 * var(--app-px, 1px))", color: "var(--ink-2)", margin: 0 }}>{notice}</p>}
    </div>
  )
}
