import { Bookmark, ChevronRight, Compass } from "lucide-react"
import { MenuAction } from "./MenuAction"

export function RunBtiLink({ showSaved = true }: { showSaved?: boolean }) {
  return <>
    <MenuAction category="oracle" icon={Compass} label="런비티아이 해보기"
      detail="달릴 때 무엇을 좋아하는지 알아봐요. 약 4분"
      href={`${import.meta.env.BASE_URL}run-bti/index.html?edition=train`} target="_blank" />
    {showSaved && <a
      className="run-bti-profile-link"
      href={`${import.meta.env.BASE_URL}?run-bti-profile=saved`}>
      <Bookmark size={17} aria-hidden="true" />
      프로필에 담은 런비티아이 보기
      <ChevronRight size={17} aria-hidden="true" />
    </a>}
  </>
}
