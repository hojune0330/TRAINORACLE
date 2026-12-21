import React from "react"
import { BookOpen, CalendarDays, Check, Redo2, Undo2, X } from "lucide-react"
import { AppHeading } from "../../components/AppHeading"
import { ContextualIllustration } from "../../components/ContextualIllustration"

type StudioTarget = "JOURNAL" | "CALENDAR"
type StudioHeaderProps = {
  readonly headingId: string
  readonly target: StudioTarget
  readonly showArt: boolean
  readonly onTarget: (target: StudioTarget) => void
  readonly onClose: () => void
  readonly onUndo?: (() => void) | undefined
  readonly onRedo?: (() => void) | undefined
}

export function DecorationStudioHeader({
  headingId, target, showArt, onTarget, onClose, onUndo, onRedo,
}: StudioHeaderProps) {
  const closeRef = React.useRef<HTMLButtonElement>(null)
  React.useEffect(() => { closeRef.current?.focus({ preventScroll: true }) }, [])
  const journal = target === "JOURNAL"

  return <header className="journal-decoration-unified__header">
    <div className="studio-heading">
      <button type="button" ref={closeRef} onClick={onClose} aria-label="꾸미기 편집기 닫기" title="닫기">
        <X aria-hidden="true" size={21} />
      </button>
      <div className="contextual-entry-intro">
        <AppHeading id={headingId} as="h1" variant="screen">{journal ? "일지 꾸미기" : "달력 꾸미기"}</AppHeading>
        {showArt && <ContextualIllustration image="decorating-kit-v2" />}
      </div>
      <div className="studio-heading__actions">
        {journal && onUndo && <button type="button" onClick={onUndo} aria-label="꾸미기 되돌리기" title="되돌리기">
          <Undo2 aria-hidden="true" size={20} />
        </button>}
        {journal && onRedo && <button type="button" onClick={onRedo} aria-label="꾸미기 다시 실행" title="다시 실행">
          <Redo2 aria-hidden="true" size={20} />
        </button>}
        <button type="button" onClick={onClose} className="studio-heading__done" aria-label="꾸미기 완료" title="완료">
          <Check aria-hidden="true" size={18} strokeWidth={2.6} />완료
        </button>
      </div>
    </div>
    <div className="studio-tabs app-choice-group" role="group" aria-label="꾸밀 대상">
      <button className="app-choice-control" type="button" aria-pressed={journal} onClick={() => onTarget("JOURNAL")}>
        <BookOpen size={17} aria-hidden="true" />일지
      </button>
      <button className="app-choice-control" type="button" aria-pressed={!journal} onClick={() => onTarget("CALENDAR")}>
        <CalendarDays size={17} aria-hidden="true" />달력
      </button>
    </div>
  </header>
}
