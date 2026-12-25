import { ArrowUpRight, Bookmark, ChevronRight } from "lucide-react"
import "../styles/menu-action.css"
import "./run-bti-entry.css"

export function RunBtiLink({ showSaved = true }: { showSaved?: boolean }) {
  return <>
    <a className="menu-action run-bti-entry" data-category="oracle"
      href={`${import.meta.env.BASE_URL}run-bti/index.html?edition=train`} target="_blank" rel="noreferrer"
      aria-label="런비티아이 해보기 (새 창)">
      <span className="run-bti-entry__character" aria-hidden="true"
        style={{ backgroundImage: `url("${import.meta.env.BASE_URL}run-bti/art/club-animal-explore.webp")` }} />
      <span className="menu-action__copy">
        <strong>런비티아이 해보기</strong>
      </span>
      <ArrowUpRight className="menu-action__arrow" size={18} aria-hidden="true" />
    </a>
    {showSaved && <a
      className="run-bti-profile-link"
      href={`${import.meta.env.BASE_URL}?run-bti-profile=saved`}>
      <Bookmark size={17} aria-hidden="true" />
      담아 둔 결과
      <ChevronRight size={17} aria-hidden="true" />
    </a>}
  </>
}
