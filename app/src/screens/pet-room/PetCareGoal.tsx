import React from 'react'
import { Check, ChevronRight } from 'lucide-react'
import { CARE_LABEL, petById, type CareAction, type PetId } from './pet-catalog'
import { canAdopt, type PetHome } from './pet-engine'
import { nextCare } from './pet-memories'

const GO: Record<CareAction, string> = { pet: '쓰다듬으러 가기', feed: '간식 주러 가기', play: '같이 놀러 가기', bed: '같이 잘 준비하기' }
export function PetCareGoal({ home, id, today, disabled, onCare, onAdopt }: {
  home: PetHome; id: PetId; today: string; disabled: boolean; onCare: (action: CareAction) => void; onAdopt: () => void
}) {
  const bond = home.pets[id]!
  if (bond.adoptedOn) return null
  const missions = petById(id).missions
  const next = nextCare(id, bond, today)
  const ready = canAdopt(home, id)
  const finished = missions.filter(item => bond.actions[item.action].length >= item.days).length
  return <section className="pet-care-goal" aria-label="입양 미션 진행">
    <div className="pet-care-goal__title"><h3>{ready ? '입양할 수 있어요' : '입양 미션'}</h3><span>{finished}/{missions.length} 완료</span></div>
    <ul>{missions.map(item => {
      const done = Math.min(item.days, bond.actions[item.action].length)
      return <li key={item.action}><span>{CARE_LABEL[item.action]}</span><progress max={item.days} value={done} aria-label={`${CARE_LABEL[item.action]} 미션`} /><strong>{done === item.days && <Check size={12} />}{done}/{item.days}일</strong></li>
    })}</ul>
    <p>{ready ? '입양한 친구는 매일 함께해요.' : '미션 모두 완료 또는 30일 돌보기. 하루 한 번만 세요.'}</p>
    {ready ? <button type="button" className="pet-secondary" disabled={disabled} onClick={onAdopt}>입양하러 가기<ChevronRight size={17} /></button>
      : next ? <button type="button" className="pet-secondary" disabled={disabled} onClick={() => onCare(next.action)}>{GO[next.action]}<ChevronRight size={17} /></button>
        : <p className="pet-care-goal__done"><Check size={16} />오늘 미션 완료. 다음에 이어서 해요.</p>}
  </section>
}
