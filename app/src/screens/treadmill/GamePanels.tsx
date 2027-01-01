/**
 * Game-side panels: tour map, character picker, and the menu sheet (settings / help / open source).
 * Everything here is game-only. Nothing reads or writes training data or reward points.
 */
import React from "react"
import { Check, ChevronLeft, ChevronRight, Flame, Flower2, Footprints, Lock, MapPin, MoveUp, Pause, Rainbow, Star, X, ChevronsRight, Zap } from "lucide-react"
import { RewardActionButton } from "../../components/rewards/RewardActionButton"
import { TOUR_CITIES, TOUR_SEASONS, citiesOf } from "../../domain/minigame/tour"
import type { TourCity, TourSeasonId } from "../../domain/minigame/tour"
import {
  MINIGAME_CHARACTERS, characterUnlocked, cityUnlocked, seasonUnlocked, totalStars, unlockLabel,
} from "../../domain/minigame/progress"
import type { MinigameProgress, MinigameSettings } from "../../domain/minigame/progress"
import type { MinigameStorageStatus } from "../../domain/minigame/progress-store"
import { medalBalance, medalsEarned, runMedalsLeftToday, MINIGAME_REWARD_RULES, TRAIL_ITEMS } from "../../domain/minigame/rewards"
import { medalsOf } from "../../domain/minigame/progress"
import { TREADMILL_RULES, TREADMILL_UPGRADES, type TreadmillUpgrade } from "../../domain/minigame/treadmill"
import { drawRunner, gamePalette } from "./sprites"
import { loadToriArt } from "./runner-art"
import { CityPreview } from "./CityPreview"
import { PartyIcon } from "./PartyIcon"
import type { RunnerCharacter } from "./sprites"

const NO_UPGRADES: readonly TreadmillUpgrade[] = []

export function CharacterPortrait({ character, size = 64, pose = "idle", label, upgrades = NO_UPGRADES }: {
  readonly character: RunnerCharacter; readonly size?: number; readonly pose?: "idle" | "cheer" | "hit"; readonly label?: string
  readonly upgrades?: readonly TreadmillUpgrade[]
}) {
  const ref = React.useRef<HTMLCanvasElement>(null)
  React.useEffect(() => {
    const canvas = ref.current, context = canvas?.getContext("2d")
    if (!canvas || !context) return
    const ratio = Math.min(window.devicePixelRatio || 1, 2)
    canvas.width = size * ratio; canvas.height = size * ratio
    let mounted = true
    const paint = () => {
      if (!mounted) return
      context.setTransform(ratio, 0, 0, ratio, 0, 0); context.clearRect(0, 0, size, size)
      context.translate(size / 2, size * 0.9); context.scale(size / 90, size / 90)
      drawRunner(context, gamePalette(canvas), { pose, phase: 0, upgrades, character })
    }
    paint()
    if (character === "tori") void loadToriArt().then(paint)
    return () => { mounted = false }
  }, [character, size, pose, upgrades])
  return <canvas ref={ref} className="treadmill-game__mini-portrait" style={{ width: size, height: size }}
    {...(label ? { role: "img", "aria-label": label } : { "aria-hidden": true })} />
}

function CityStars({ count }: { readonly count: number }) {
  return <span className="treadmill-game__city-stars" aria-label={`별 ${count}개`}>
    {[0, 1, 2].map(index => <Star key={index} size={13} aria-hidden="true" data-on={index < count || undefined} />)}
  </span>
}

export function TourMap({ progress, season, onSeason, onPlay, onPractice, status, onShop }: {
  readonly progress: MinigameProgress; readonly season: TourSeasonId
  readonly onShop: () => void
  readonly onSeason: (season: TourSeasonId) => void
  readonly onPlay: (city: TourCity) => void; readonly onPractice: () => void
  readonly status: MinigameStorageStatus
}) {
  const info = TOUR_SEASONS.find(item => item.id === season)!
  const open = seasonUnlocked(progress, season)
  const cities = citiesOf(season)
  const index = TOUR_SEASONS.findIndex(item => item.id === season)
  return <section className="treadmill-game__map" aria-labelledby="treadmill-map-title" data-season={season}>
    <div className="treadmill-game__map-head">
      <button type="button" className="treadmill-game__icon" disabled={index === 0} aria-label="이전 시즌" onClick={() => onSeason(TOUR_SEASONS[index - 1]!.id)}><ChevronLeft size={20} aria-hidden="true" /></button>
      <div>
        <h2 id="treadmill-map-title">{info.name}</h2>
        <p>{info.subtitle} · 모은 별 <strong>{totalStars(progress)}</strong>/{TOUR_CITIES.length * 3}</p>
      </div>
      <button type="button" className="treadmill-game__icon" disabled={index === TOUR_SEASONS.length - 1} aria-label="다음 시즌" onClick={() => onSeason(TOUR_SEASONS[index + 1]!.id)}><ChevronRight size={20} aria-hidden="true" /></button>
    </div>
    {!open && <p className="treadmill-game__map-lock"><Lock size={14} aria-hidden="true" />{TOUR_SEASONS[index - 1]!.name.split(" · ")[1]}의 마지막 도시를 완주하면 열려요</p>}
    <ol className="treadmill-game__route">
      {cities.map((city, order) => {
        const unlocked = cityUnlocked(progress, city)
        const stars = progress.cities[city.id]?.stars ?? 0
        return <li key={city.id} data-side={order % 2 ? "right" : "left"}>
          <button type="button" className="treadmill-game__city" data-city={city.id} data-state={stars > 0 ? "done" : unlocked ? "open" : "locked"}
            disabled={!unlocked} onClick={() => onPlay(city)}
            aria-label={`${city.name}${unlocked ? "" : " (잠김)"} · ${city.tagline}${stars ? ` · 별 ${stars}개` : ""}`}>
            {(city.id === "seoul" || city.season === "fantasia") && <CityPreview city={city} />}
            <b className="treadmill-game__city-pin" aria-hidden="true"><PartyIcon id="track-island" size={58} fallback={<MapPin size={18} />} />{!unlocked && <Lock className="treadmill-game__city-lock-badge" size={16} />}</b>
            <span className="treadmill-game__city-text">
              <strong>{city.name}<small>{city.country}</small></strong>
              <span>{city.tagline}</span>
              <CityStars count={stars} />
            </span>
          </button>
        </li>
      })}
    </ol>
    <div className="treadmill-game__map-foot">
      <button type="button" className="treadmill-game__ghost" onClick={onPractice}>러닝머신 연습</button>
      <button type="button" className="treadmill-game__medals" onClick={onShop} aria-label={`메달 ${medalBalance(medalsOf(progress))}개 · 꾸미기 상점 열기`}>
        <b aria-hidden="true">🏅</b>{medalBalance(medalsOf(progress))}<small>상점</small>
      </button>
      <span className="treadmill-game__sync" data-status={status}>{storageLabel(status)}</span>
    </div>
  </section>
}

export function storageLabel(status: MinigameStorageStatus): string {
  if (status === "SYNCED") return "계정에 저장됨"
  if (status === "SYNCING") return "계정에 저장 중…"
  if (status === "PENDING") return "이 기기에 저장 · 연결되면 계정에 올려요"
  if (status === "UPGRADE_REQUIRED") return "앱을 업데이트하면 계정에 저장돼요"
  if (status === "LOCAL_ONLY") return "이 기기에 저장 (계정 저장 준비 중)"
  return "이 기기에 저장"
}

export function CharacterPicker({ progress, selected, onSelect }: {
  readonly progress: MinigameProgress; readonly selected: string; readonly onSelect: (id: RunnerCharacter) => void
}) {
  return <div className="treadmill-game__characters" role="radiogroup" aria-label="캐릭터">
    {MINIGAME_CHARACTERS.map(character => {
      const open = characterUnlocked(progress, character.id)
      return <button type="button" key={character.id} role="radio" aria-checked={selected === character.id} disabled={!open}
        data-character={character.id} onClick={() => onSelect(character.id)}
        aria-label={`${character.name} · ${character.line}${open ? "" : ` · 잠김: ${unlockLabel(character.unlock)}`}`}>
        <CharacterPortrait character={character.id} size={56} />
        <strong>{character.name}</strong>
        <small>{open ? character.line : <><Lock size={10} aria-hidden="true" />{unlockLabel(character.unlock)}</>}</small>
        {selected === character.id && <i aria-hidden="true"><Check size={12} /></i>}
      </button>
    })}
  </div>
}

type Tab = "settings" | "shop" | "help" | "licenses"
const TRAIL_ICON: Record<string, typeof Star> = { stardust: Star, petals: Flower2, spark: Zap, flame: Flame, rainbow: Rainbow }

function Toggle({ label, hint, checked, onChange }: { readonly label: string; readonly hint?: string; readonly checked: boolean; readonly onChange: (value: boolean) => void }) {
  return <label className="treadmill-game__setting">
    <span><strong>{label}</strong>{hint && <small>{hint}</small>}</span>
    <input type="checkbox" role="switch" checked={checked} onChange={event => onChange(event.currentTarget.checked)} />
  </label>
}

function Choice<T extends string>({ label, hint, value, options, onChange }: {
  readonly label: string; readonly hint?: string; readonly value: T
  readonly options: readonly { value: T; label: string }[]; readonly onChange: (value: T) => void
}) {
  const name = React.useId()
  return <div className="treadmill-game__setting treadmill-game__setting--choice" role="radiogroup" aria-labelledby={`${name}-label`}>
    <span id={`${name}-label`}><strong>{label}</strong>{hint && <small>{hint}</small>}</span>
    <div>{options.map(option => <label key={option.value} data-on={value === option.value || undefined}>
      <input type="radio" name={name} checked={value === option.value} onChange={() => onChange(option.value)} />{option.label}
    </label>)}</div>
  </div>
}

export function GameMenu({ progress, status, onClose, onSettings, onCharacter, onReset, onBuy, onEquip, onMap, onExit, onContinue, initialTab = "settings" }: {
  readonly progress: MinigameProgress; readonly status: MinigameStorageStatus
  readonly onMap?: () => void
  readonly onExit?: () => void
  readonly onContinue?: () => void
  readonly onBuy: (id: string) => boolean
  readonly onEquip: (id: string | null) => void
  readonly initialTab?: "settings" | "shop"
  readonly onClose: () => void
  readonly onSettings: (patch: Partial<MinigameSettings>) => void
  readonly onCharacter: (id: RunnerCharacter) => void
  readonly onReset: () => Promise<boolean>
}) {
  const [tab, setTab] = React.useState<Tab>(initialTab)
  const [confirm, setConfirm] = React.useState(false)
  const [resetMessage, setResetMessage] = React.useState<string | null>(null)
  const close = React.useRef<HTMLButtonElement>(null)
  React.useEffect(() => { close.current?.focus() }, [])
  const s = progress.settings
  const tabs: readonly { id: Tab; label: string }[] = [{ id: "settings", label: "설정" }, { id: "shop", label: "상점" }, { id: "help", label: "도움말" }, { id: "licenses", label: "오픈소스" }]
  const medals = medalsOf(progress)
  const balance = medalBalance(medals)
  const runsLeft = Math.max(0, runMedalsLeftToday(medals, new Date()))
  const rewardPolicyId = React.useId()
  return <div className="treadmill-game__sheet-backdrop" onClick={event => { if (event.target === event.currentTarget) onClose() }}
    onKeyDown={event => { if (event.key === "Escape") { event.stopPropagation(); onClose() } }}>
    <section className="treadmill-game__sheet" data-navigation={!!(onContinue || onMap || onExit) || undefined} role="dialog" aria-modal="true" aria-labelledby="treadmill-menu-title">
      <header>
        <h2 id="treadmill-menu-title">게임 메뉴</h2>
        <button ref={close} type="button" className="treadmill-game__icon" aria-label="메뉴 닫기" onClick={onClose}><X size={20} aria-hidden="true" /></button>
      </header>
      {(onContinue || onMap || onExit) && <nav className="treadmill-game__menu-nav" aria-label="게임 이동">
        {onContinue && <button type="button" className="treadmill-game__cta" onClick={onContinue}>게임 계속하기</button>}
        {onMap && <button type="button" className="treadmill-game__ghost" onClick={onMap}>지도로 나가기</button>}
        {onExit && <button type="button" className="treadmill-game__text-button" onClick={onExit}>게임 나가기</button>}
      </nav>}
      <div className="treadmill-game__tabs" role="tablist" aria-label="게임 메뉴">
        {tabs.map(item => <button type="button" key={item.id} role="tab" id={`treadmill-tab-${item.id}`} aria-selected={tab === item.id}
          aria-controls={`treadmill-panel-${item.id}`} onClick={() => setTab(item.id)}>{item.label}</button>)}
      </div>

      {tab === "settings" && <div role="tabpanel" id="treadmill-panel-settings" aria-labelledby="treadmill-tab-settings" className="treadmill-game__panel">
        <h3>캐릭터</h3>
        <CharacterPicker progress={progress} selected={progress.character} onSelect={onCharacter} />
        <p className="treadmill-game__fine">모습만 다르고 속도, 점프, 판정은 같아요.</p>
        <h3>소리와 진동</h3>
        <Toggle label="효과음" checked={s.sound} onChange={sound => onSettings({ sound })} />
        <Toggle label="진동" hint="부딪히거나 떨어질 때 (지원하는 기기만)" checked={s.vibration} onChange={vibration => onSettings({ vibration })} />
        <h3>화면</h3>
        <Choice label="시점" value={s.view} onChange={view => onSettings({ view })}
          options={[{ value: "auto", label: "2.5D 도시" }, { value: "flat", label: "클래식 옆모습" }]} />
        <Choice label="그래픽 효과" hint="낮음은 셰이더 배경을 끄고 입자를 줄여 배터리를 아껴요" value={s.effects} onChange={effects => onSettings({ effects })}
          options={[{ value: "high", label: "높음" }, { value: "low", label: "낮음" }]} />
        <Choice label="움직임 줄이기" hint="이 게임에서 화면 흔들림과 날씨 움직임을 멈춰요" value={s.motion} onChange={motion => onSettings({ motion })}
          options={[{ value: "system", label: "기기 설정" }, { value: "reduce", label: "항상 줄이기" }]} />
        <h3>조작</h3>
        <p>화면 꾹 달리기 · 위로 스와이프 점프 · 두 번 누르기 대시</p>
        <Toggle label="점프 타이밍 표시" hint="바닥의 금색 띠가 빛날 때 점프하면 넘어요" checked={s.jumpGuide} onChange={jumpGuide => onSettings({ jumpGuide })} />
        <h3>저장</h3>
        <p className="treadmill-game__fine"><span className="treadmill-game__sync" data-status={status}>{storageLabel(status)}</span><br />
          별, 도시 기록, 캐릭터, 설정만 저장해요. 점수와 별은 실제 훈련이나 포인트(P)와 무관해요.</p>
        {!confirm
          ? <button type="button" className="treadmill-game__ghost treadmill-game__danger" onClick={() => { setConfirm(true); setResetMessage(null) }}>투어 처음부터 다시 하기</button>
          : <div className="treadmill-game__confirm" role="alertdialog" aria-labelledby="treadmill-reset-title">
            <p id="treadmill-reset-title">모든 도시의 별과 기록, 중간 저장한 판을 지울까요? 진행 중인 판도 끝나요. 캐릭터와 설정은 남아요.</p>
            <div className="treadmill-game__card-actions">
              <button type="button" className="treadmill-game__ghost" onClick={() => setConfirm(false)}>취소</button>
              <button type="button" className="treadmill-game__ghost treadmill-game__danger" onClick={() => {
                void onReset().then(ok => { setConfirm(false); setResetMessage(ok ? "투어 기록을 지웠어요." : "지금은 지울 수 없어요. 연결을 확인하고 다시 시도해 주세요.") })
              }}>지우기</button>
            </div>
          </div>}
        {resetMessage && <p className="treadmill-game__fine" role="status">{resetMessage}</p>}
      </div>}

      {tab === "shop" && <div role="tabpanel" id="treadmill-panel-shop" aria-labelledby="treadmill-tab-shop" className="treadmill-game__panel">
        <div className="game-reward-actions__header" aria-label="게임 메달과 오늘 남은 기회">
          <span className="game-reward-actions__medal" aria-hidden="true">🏅</span>
          <div><span>보유 메달</span><strong>{balance}<small>개</small></strong></div>
          <div className="game-reward-actions__remaining"><span>오늘 남은 기회</span><strong>{runsLeft}<small>회</small></strong></div>
        </div>
        <p id={rewardPolicyId} className="treadmill-game__fine">모은 메달 {medalsEarned(medals)}개 · 한 판 {MINIGAME_REWARD_RULES.minRunSeconds}초 이상 · 결과와 상관없이 {MINIGAME_REWARD_RULES.medalsPerRun}개 자동 지급 · 하루 {MINIGAME_REWARD_RULES.runMedalsPerDay}회. 메달은 게임 꾸미기에만 쓰고 포인트(P)·현금으로 바꿀 수 없어요.</p>
        <h3>달리기 효과</h3>
        <ul className="treadmill-game__shop game-reward-actions__list" aria-describedby={rewardPolicyId}>
          {TRAIL_ITEMS.map(item => {
            const owned = medals.owned.includes(item.id), equipped = medals.trail === item.id
            const Icon = TRAIL_ICON[item.id] ?? Star
            return <li key={item.id} data-trail={item.id} data-owned={owned || undefined}>
              <span className="game-reward-actions__item-icon" aria-hidden="true"><Icon size={24} /></span>
              <span className="game-reward-actions__item-copy"><strong>{item.name}</strong><small>{item.line}</small>
                <span className="game-reward-actions__price">{owned ? (equipped ? "내 효과 · 장착 중" : "내 효과") : `메달 ${item.price}개`}</span>
              </span>
              {owned
                ? <RewardActionButton type="button" tone="quiet" className="game-reward-actions__button" aria-pressed={equipped} onClick={() => onEquip(equipped ? null : item.id)}>{equipped ? "장착 중" : "장착"}</RewardActionButton>
                : <RewardActionButton type="button" tone="primary" className="game-reward-actions__button" disabled={balance < item.price} onClick={() => onBuy(item.id)} aria-label={`${item.name} 메달 ${item.price}개로 열기`}>받기</RewardActionButton>}
            </li>
          })}
        </ul>
        <p className="treadmill-game__fine">모습만 달라져요. 속도, 점프, 판정은 같아요.</p>
      </div>}

      {tab === "help" && <div role="tabpanel" id="treadmill-panel-help" aria-labelledby="treadmill-tab-help" className="treadmill-game__panel treadmill-game__help">
        <h3>목표</h3>
        <p>도시마다 30초씩 세 구간, 총 90초를 완주해요. 장애물을 피한 횟수와 연속 횟수를 기록해요. 콤보 배수는 없어요.</p>
        <h3>보급소를 이용하는 이유</h3>
        <p>다음 장애물 묶음에 쓸 에너지를 준비하는 곳이에요. 각 구간 10초·20초에 3초 동안 열려요. 초록 구역에서 착지한 채 손을 {TREADMILL_RULES.aidRestSeconds}초 놓으면 한 번만 최대 +{TREADMILL_RULES.aidEnergy}를 받아요. 기본 달리기 5초와 점프 4회에 드는 양이고, 에너지 100을 넘겨 쌓이지 않아요. 계속 달리거나 공중에 있으면 받을 수 없어요.</p>
        <p>손을 놓으면 뒤로 밀려요. 앞쪽 공간을 확보하고 받자마자 다시 달리세요. 보급소 밖에서도 손을 놓으면 회복돼요. 구간 완주 후 안전 발판에서 최대 +30을 회복해요.</p>
        <p className="treadmill-game__fine">보급량과 시간은 게임의 선택을 위한 규칙이에요. 실제 달리기의 수분·영양 섭취 기준이 아니에요.</p>
        <h3>조작</h3>
        <ul className="treadmill-game__rules">
          <li><b><Footprints size={18} aria-hidden="true" /></b><span><strong>화면 꾹 · 달리기</strong>장면 어디든 누르면 앞으로 가고 에너지를 써요. 떼면 회복하지만 뒤로 밀려요.</span></li>
          <li><b><MoveUp size={18} aria-hidden="true" /></b><span><strong>위로 스와이프 · 점프</strong>위나 대각선 위로 쓸어 올려요. 누른 채 올려도 돼요. 에너지 {TREADMILL_RULES.jumpCost}을 써요 (강화에 따라 달라져요).</span></li>
          <li><b><ChevronsRight size={18} aria-hidden="true" /></b><span><strong>두 번 누르기 · 대시</strong>같은 곳을 빠르게 두 번 눌러요. 쓰고 나면 잠시 충전돼요.</span></li>
          <li><b><Pause size={18} aria-hidden="true" /></b><span><strong>일시정지</strong>오른쪽 위 버튼, 키보드 Esc·P. 다른 앱으로 가도 자동으로 멈춰요.</span></li>
        </ul>
        <p className="treadmill-game__fine">키보드: → 달리기 · Space/↑ 점프 · D 대시 · Esc 정지</p>
        <h3>쉬었다 이어하기</h3>
        <p>일시정지에서 ‘저장하고 지도로 나가기’를 누르면 시간·에너지·강화를 보관해요. 지도 위의 ‘저장한 판 이어하기’로 돌아오세요. 중간 저장은 이 기기와 브라우저에 한 판만 남고, 다른 기기로 옮겨지지 않아요. 새 판을 시작하거나 투어 기록을 초기화하면 지워져요.</p>
        <h3>구간</h3>
        <dl className="treadmill-game__glossary">
          <div><dt>낮 구간</dt><dd>기본 속도. 허들에 부딪히면 뒤로 밀리고 에너지가 줄어요.</dd></div>
          <div><dt>노을 구간</dt><dd>비·모래·꽃잎 길처럼 달려도 덜 나아가요. 앞쪽 공간을 미리 벌어 두세요.</dd></div>
          <div><dt>밤 구간</dt><dd>못판은 한 번만 닿아도 끝. 점프할 에너지를 남겨 두세요.</dd></div>
        </dl>
        <h3>강화</h3>
        <dl className="treadmill-game__glossary">
          {TREADMILL_UPGRADES.map(item => <div key={item.id}><dt>{item.name}</dt><dd>+ {item.benefit}<br />− {item.cost}</dd></div>)}
        </dl>
        <h3>별과 해금</h3>
        <ul className="treadmill-game__bullets">
          <li><Star size={12} aria-hidden="true" /> 완주 1개 · 한 번만 부딪히면 2개 · 부딪힘 없이 3개</li>
          <li>도시를 완주하면 다음 도시가 열려요. 부산을 완주하면 시즌 2 월드 투어가 열려요.</li>
          <li>도시 완주와 별 개수로 캐릭터가 열려요. 캐릭터는 모습만 달라요.</li>
          <li>도시가 뒤로 갈수록 바닥이 조금 빨라지고 장애물이 늘어요.</li>
          <li>2·3구간에서 떨어지면 그 구간부터 다시 할 수 있어요. 강화는 그대로, 그 판의 별은 1개까지예요.</li>
          <li>한 판에 {MINIGAME_REWARD_RULES.minRunSeconds}초 이상 플레이하면 결과와 상관없이 메달 {MINIGAME_REWARD_RULES.medalsPerRun}개를 받아요. 하루 {MINIGAME_REWARD_RULES.runMedalsPerDay}회까지 받으며 상점에서 달리기 효과에 써요.</li>
        </ul>
        <h3>훈련과의 관계</h3>
        <p><Zap size={12} aria-hidden="true" /> 게임 에너지·점수·별은 게임 안에서만 쓰여요. 실제 훈련 기록·몸 상태·포인트(P)를 읽거나 바꾸지 않아요.</p>
      </div>}

      {tab === "licenses" && <div role="tabpanel" id="treadmill-panel-licenses" aria-labelledby="treadmill-tab-licenses" className="treadmill-game__panel">
        <p>토리와 서울 코스의 나무·바위·허들·체크포인트·러닝화·전망탑은 Tripo Studio에서 생성하고 Blender에서 가공한 그림이에요. 나머지 캐릭터·도시 배경과 효과음은 코드로 직접 그리거나 합성했어요. 전망탑은 실제 건축물을 단순화한 가상의 미니어처예요.</p>
        <p>미니 트랙 섬·리젠 비콘·점프 발판·보급 캡슐·강화 코어도 Tripo 생성 원형을 가공했어요. 보급 링·입자 효과는 Blender에서 제작했어요. 트랙 섬은 도시의 실제 지도를 뜻하지 않는 공통 코스 아이콘이에요.</p>
        <p><a href="https://www.tripo3d.ai/terms" target="_blank" rel="noreferrer">Tripo 에셋 이용약관</a> · 아래 오픈소스 라이선스와 캐릭터 그림의 사용 권한은 별개예요.</p>
        <p className="treadmill-game__fine">달리기 동작 참고: Eadweard Muybridge, 《Animal Locomotion》 Plate 65 “Running full speed”(1887), 퍼블릭 도메인 · Boston Public Library / <a href="https://commons.wikimedia.org/wiki/File:Animal_locomotion._Plate_65_(Boston_Public_Library).jpg" target="_blank" rel="noreferrer">Wikimedia Commons</a>. 사진을 옮기지 않고 관절 각도만 참고했어요.</p>
        <ul className="treadmill-game__licenses">
          {LICENSES.map(item => <li key={item.name}>
            <strong>{item.name} <small>{item.version}</small></strong>
            <span>{item.use}</span>
            <span>{item.license} · {item.copyright}</span>
            <a href={item.file} target="_blank" rel="noreferrer">라이선스 전문 보기</a>
          </li>)}
        </ul>
        <p className="treadmill-game__fine">앱 전체에 포함된 소프트웨어 전체 목록:
          <a href="legal/third-party-notices.html" target="_blank" rel="noreferrer">오픈소스 소프트웨어 고지</a>(더보기에서도 볼 수 있어요)</p>
      </div>}
    </section>
  </div>
}

/** In-game notice for what the minigame ships. Versions follow app/package-lock.json (checked by a test). */
export const LICENSES = [
  { name: "Phaser", version: "3.90.0", license: "MIT", copyright: "© 2024 Richard Davey, Phaser Studio Inc.", use: "디펜스 전장·애니메이션·음향 (게임 입장 시 내려받음)", file: "game/defense-v5/PHASER-LICENSE.txt" },
  { name: "EventEmitter3", version: "5.0.4", license: "MIT", copyright: "© 2014 Arnout Kazemier", use: "Phaser가 쓰는 이벤트 도구", file: "game/defense-v5/EVENTEMITTER3-LICENSE.txt" },
  { name: "shaders", version: "4.0.2", license: "MIT", copyright: "© 2026 Shader Effects Inc.", use: "WebGPU 하늘·완주 연출 (지원 기기에서만 내려받음)", file: "licenses/shaders-MIT.txt" },
  { name: "TypeGPU", version: "0.12.3", license: "MIT", copyright: "© 2025 Software Mansion", use: "shaders가 쓰는 WebGPU 도구", file: "licenses/typegpu-MIT.txt" },
  { name: "tinyest", version: "0.3.4", license: "MIT", copyright: "© 2025 Software Mansion", use: "TypeGPU가 쓰는 코드 변환 도구", file: "licenses/tinyest-MIT.txt" },
  { name: "typed-binary", version: "4.3.3", license: "MIT", copyright: "© 2022 Iwo Plaza", use: "TypeGPU가 쓰는 데이터 형식 도구", file: "licenses/typed-binary-MIT.txt" },
  { name: "tsover-runtime", version: "0.0.7", license: "Apache-2.0", copyright: "Software Mansion (TypeGPU 프로젝트)", use: "TypeGPU가 쓰는 연산자 런타임 (수정 없이 사용)", file: "licenses/tsover-runtime-Apache-2.0.txt" },
  { name: "Lucide", version: "0.468.0", license: "ISC", copyright: "© Lucide Contributors, Cole Bemis (Feather, MIT)", use: "버튼 아이콘", file: "licenses/lucide-ISC.txt" },
  { name: "Pretendard", version: "", license: "SIL OFL 1.1", copyright: "© 2021 Kil Hyung-jin", use: "글꼴", file: "fonts/Pretendard-LICENSE.txt" },
] as const
