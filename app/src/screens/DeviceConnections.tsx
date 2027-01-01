import { useCallback, useRef, useState } from "react"
import { FileUp, Watch, Heart, Activity } from "lucide-react"
import { AppHeading } from "../components/AppHeading"
import { MenuAction } from "../components/MenuAction"
import { InfoDisclosure } from "../components/InfoDisclosure"
import { GarminConnectionPanel, type GarminConnectionPanelProps, type OpenGarminJournalRecord, type StorageConnectionReadiness } from "../components/GarminConnectionPanel"
import { RecordAction } from "../components/RecordUI"
import { CorosConnectionPanel } from "../components/CorosConnectionPanel"
import { HealthJournalPanel, useHealthWorkoutPicker } from "../components/HealthJournalPanel"
import { corosMcpEndpoint } from "../domain/account/coros-mcp-integration"
import { accountJournalConfigured } from "../domain/account/account-journal-api"
import { garminEndpoint, garminIntegrationEnabled } from "../domain/account/garmin-integration"
import { useActiveContentScroll } from "../hooks/useActiveContentScroll"
import { StorageConsentPanel } from "./account/StorageConsentPanel"
import "./device-connections.css"

function WatchConnectionWithConsent(props: GarminConnectionPanelProps & { ownerId: string }) {
  const [readiness, setReadiness] = useState<StorageConnectionReadiness>("checking")
  const [editing, setEditing] = useState(false)
  const storageRef = useRef<HTMLDivElement>(null)
  const watchRef = useRef<HTMLDivElement>(null)
  const activeRef = editing ? storageRef : watchRef
  useActiveContentScroll(editing ? "storage" : "watch", activeRef, activeRef, true)

  return <>
    <div ref={watchRef} tabIndex={-1} hidden={editing} className="account-watch-entry">
      <GarminConnectionPanel {...props} inlineSetup storageReadiness={readiness} onOpenStorageSettings={() => setEditing(true)} />
    </div>
    <div ref={storageRef} tabIndex={-1} hidden={!editing} className="account-storage-entry">
      <StorageConsentPanel userId={props.ownerId} onStatus={setReadiness} onGranted={() => setEditing(false)} />
      <RecordAction priority="secondary" onClick={() => setEditing(false)}>워치 연결로 돌아가기</RecordAction>
    </div>
  </>
}

/** Connection and receipt come only from the authenticated service, never a build flag. */
export function DeviceConnections({ onOpenImport, ownerId = null, onOpenAccount, onOpenJournalRecord, onSubviewChange, showFileEntry = true, inlineSetup = false, onOpenStorageSettings, storageReadiness }: {
  readonly onOpenImport?: () => void
  readonly ownerId?: string | null
  readonly onOpenAccount?: () => void
  readonly onOpenJournalRecord?: OpenGarminJournalRecord
  readonly onSubviewChange?: (active: boolean) => void
  readonly showFileEntry?: boolean
  readonly inlineSetup?: boolean
  readonly storageReadiness?: StorageConnectionReadiness
  readonly onOpenStorageSettings?: () => void
}) {
  const corosEnabled = corosMcpEndpoint() !== null
  const workoutPicker = useHealthWorkoutPicker()
  const providerStatus = (platform: "ios" | "android") => {
    if (!workoutPicker) return platform === "ios" ? "iOS 앱 연결 준비 중" : "Android 앱 연결 준비 중"
    return workoutPicker.platform === platform ? "이 기기에서 확인 가능" : "다른 기기 필요"
  }
  const [subview, setSubview] = useState(false)
  const changeSubview = useCallback((active: boolean) => { setSubview(active); onSubviewChange?.(active) }, [onSubviewChange])
  const garminProps = { onSubviewChange: changeSubview, ownerId, onOpenAccount, onOpenJournalRecord, onOpenImport }
  return <div className="device-connections">
    <section aria-labelledby="connection-auto-title">
      <div hidden={subview}>
      <HealthJournalPanel api={workoutPicker} {...{ ownerId, onOpenAccount, onOpenJournalRecord }} />
        <AppHeading as="h2" variant="section" id="connection-auto-title" className={inlineSetup ? undefined : "sr-only"}>{inlineSetup ? "내 워치와 운동 기록" : "워치 연결"}</AppHeading>
      </div>
      {ownerId && storageReadiness === undefined && garminEndpoint() && garminIntegrationEnabled() && accountJournalConfigured()
        ? <WatchConnectionWithConsent key={ownerId} {...garminProps} ownerId={ownerId} />
        : <GarminConnectionPanel {...garminProps} inlineSetup={inlineSetup} onOpenStorageSettings={onOpenStorageSettings} storageReadiness={storageReadiness} />}
      <div hidden={subview}>
      <CorosConnectionPanel {...{ ownerId, onOpenAccount, onOpenStorageSettings, onOpenJournalRecord }} />
      <InfoDisclosure title={corosEnabled ? "애플, 삼성" : "COROS, 애플, 삼성"}>
      {workoutPicker && <p>자동으로 가져오지 않아요. 로그인 후 기록 보관에 동의하면 선택한 운동만 일지에 저장할 수 있어요.</p>}
      <ul className="device-connections__providers" aria-label="다른 기기 연결 제공 여부">
        {!corosEnabled && <li><Watch aria-hidden="true" size={24} /><strong>COROS</strong><span>자동연동 준비 중</span></li>}
        <li><Heart aria-hidden="true" size={24} /><strong>Apple 건강</strong><span>{providerStatus("ios")}</span></li>
        <li><Activity aria-hidden="true" size={24} /><strong>삼성 헬스와 Health Connect</strong><span>{providerStatus("android")}</span></li>
      </ul>
      <p>건강앱 전체 백업은 읽지 못해요. 파일 가져오기에서 개별 운동의 지원 형식을 확인하세요.</p>
      </InfoDisclosure>
      <InfoDisclosure title="가져오는 내용">
        <dl>
          <dt>Garmin 운동</dt><dd>권한 허용 후 Garmin Connect에 올라온 운동의 거리와 원본 시간을 보여줘요. 이전 기록은 파일로 가져오세요.</dd>
          <dt>운동 중 심박·경로·구간</dt><dd>받은 값만 표시해요. 빠진 값은 0으로 채우지 않아요.</dd>
          <dt>수면·하루 심박·HRV</dt><dd>아직 자동 수집하지 않아요. 홈의 수면과 안정시 심박은 일지 입력값이에요.</dd>
          <dt>제조사 운동부하·회복 점수</dt><dd>아직 자동 수집하지 않아요. 제조사별 점수는 합치지 않아요.</dd>
        </dl>
      </InfoDisclosure>
      </div>
    </section>
    {showFileEntry && <section hidden={subview} aria-labelledby="connection-file-title">
      <AppHeading as="h2" variant="section" id="connection-file-title" className={onOpenImport ? "sr-only" : undefined}>이전 기록은 파일로 가져오기</AppHeading>
      <p>이전에 내보낸 운동 파일이나 자동연동을 지원하지 않는 기기의 기록을 가져오세요.</p>
      {onOpenImport && <MenuAction category="record" icon={FileUp} label="워치 파일 가져오기" onClick={onOpenImport} />}
      <p className="device-connections__detail">원본은 그대로예요. 다음 화면에서 저장할 운동을 골라요.</p>
    </section>}
  </div>
}
