import { ArrowUpRight, Bookmark, ChevronRight } from "lucide-react"
import { useId } from "react"
import "../styles/menu-action.css"
import "./run-bti-entry.css"

export function RunBtiLink({ showSaved = true }: { showSaved?: boolean }) {
  const description = useId()
  return <>
    <a className="menu-action run-bti-entry" data-category="oracle"
      href={`${import.meta.env.BASE_URL}run-bti/index.html?edition=train`} target="_blank" rel="noreferrer"
      aria-label="런비티아이 해보기 (새 창)" aria-describedby={description}>
      <span className="run-bti-entry__character" aria-hidden="true"
        style={{ backgroundImage: `url("${import.meta.env.BASE_URL}run-bti/art/club-animal-explore.webp")` }} />
      <span className="menu-action__copy">
        <strong>런비티아이 해보기</strong>
        <small id={description}>내 러닝 취향과 닮은 캐릭터는? 약 4분</small>
      </span>
      <ArrowUpRight className="menu-action__arrow" size={18} aria-hidden="true" />
    </a>
    {showSaved && <a
      className="run-bti-profile-link"
      href={`${import.meta.env.BASE_URL}?run-bti-profile=saved`}>
      <Bookmark size={17} aria-hidden="true" />
      프로필에 담은 런비티아이 보기
      <ChevronRight size={17} aria-hidden="true" />
    </a>}
  </>
}
