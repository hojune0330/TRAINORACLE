import React from "react"
import { accountFeatureEnabled } from "../../domain/account/config"
import { feedbackConfig } from "../../domain/feedback/feedback-config"
import { productFeatures } from "../../domain/product-features"

type FaqItem = {
  readonly question: string
  readonly answer: React.ReactNode
}

export function feedbackAvailabilityMessage(available: boolean): string {
  return available
    ? "문의 게시판에 의견을 남겨 주세요."
    : "문의 게시판은 지금 준비 중이에요. 열리면 앱 안에서 알려드릴게요."
}

function faqItems(feedbackAvailable: boolean): readonly FaqItem[] {
  const accountEnabled = accountFeatureEnabled()
  const features = productFeatures()
  return [
  {
    question: "지금 무료인가요?",
    answer: accountEnabled
      ? "네. 무료예요. Google이나 이메일 확인 링크로 로그인해 첫 200명 무료 계정 베타에 참여하는 걸 권해요. 로그인하면 기록을 계정과 연결해 안전하게 남길 준비가 돼요."
      : "네. 지금은 로그인 없이 이 기기에서 일지를 쓸 수 있어요. 계정 기능을 열 때는 첫 200명에게 열리는 무료 베타로 시작할 예정이에요.",
  },
  {
    question: "지금 무엇을 할 수 있나요?",
    answer: accountEnabled
      ? "오늘의 일지, 달력과 9.5일 보기, 지난 일지, 백업·복원, 꾸미기와 로그인을 사용할 수 있어요. 기록을 안전하게 남기려면 로그인한 상태로 쓰는 걸 권해요."
      : "오늘의 일지, 달력과 9.5일 보기, 지난 일지, 백업·복원, 꾸미기를 사용할 수 있어요. 기록은 지금 이 기기에 저장돼요.",
  },
  {
    question: "아직 준비 중인 기능은 무엇인가요?",
    answer: `계정 동기화, 코치 연결, 사용자가 확인하지 않은 자동 계획 변경은 아직 열지 않았어요. ${feedbackAvailabilityMessage(feedbackAvailable)} 새 기능을 열기 전에는 앱에서 먼저 알려드려요.`,
  },
  {
    question: "나중에도 계속 무료인가요?",
    answer: "기본 무료 기능을 이어 가는 방향이지만, 운영 상황에 따라 상품 구성이 바뀔 수 있어요. 바뀌기 전에는 앱에서 먼저 알려드려요.",
  },
  {
    question: "나중에 월 구독이나 광고가 생길 수 있나요?",
    answer: "위 안내처럼 지금은 무료 베타예요. 구독·광고형 선택 상품이나 가격 변경이 정해지면 적용 전에 앱 안에서 먼저 알려드려요.",
  },
  {
    question: "무료 기능이 갑자기 사라지나요?",
    answer: "갑자기 바꾸지 않아요. 중요한 변경은 적용 전에 앱에서 알려드려요.",
  },
  {
    question: "내 일지와 메모는 누가 볼 수 있나요?",
    answer: features.sharing
      ? "기본은 사용자 본인만 봐요. 연결한 코치·지원자에게 보여 줄 범위는 사용자가 정하고, 나만의 메모는 공유하지 않아요."
      : "지금은 이 기기를 쓰는 사용자만 봐요. 코치 연결과 다른 사람 공유는 아직 열지 않았고, 나만의 메모는 기기에서 암호화해요.",
  },
  {
    question: "나만의 메모는 서비스 운영자도 볼 수 없나요?",
    answer: "기기의 별도 비밀 메모 금고는 복구 코드를 가진 사용자만 다시 읽을 수 있어요. 다만 건강정보·메모의 계정 보관에 따로 동의해 옮긴 일지·메모는 서비스가 복호화할 수 있는 방식으로 서버에 암호화해 보관해요. 계정 보관은 종단간 암호화가 아니며, 비밀 글의 분석·공유와 원문의 외부 AI 전송은 하지 않아요.",
  },
  {
    question: "코치는 무엇을 볼 수 있나요?",
    answer: features.sharing
      ? "사용자가 연결한 동안 훈련 기록, 훈련 메모, 통증, 기분, 몸 상태를 볼 수 있어요. 나만의 메모는 볼 수 없어요."
      : "코치 연결은 아직 열지 않았어요. 나중에 열리면 사용자가 고른 범위만 볼 수 있고, 나만의 메모는 볼 수 없어요.",
  },
  {
    question: "코치는 실제 자격을 확인한 사람인가요?",
    answer: features.sharing
      ? "아닐 수 있어요. 누구나 사용자의 초대를 받아 코치·지원자가 될 수 있고, 확인되지 않은 사람은 자격 미확인으로 표시해요."
      : "코치 연결은 아직 열지 않았어요. 나중에 열 때 자격을 확인하지 않은 사람은 자격 미확인으로 표시할 예정이에요.",
  },
  {
    question: "훈련계획은 자동으로 바뀌나요?",
    answer: features.planProposals
      ? "아니요. 코치가 바꾸거나 달력에서 옮겨도 먼저 제안으로 남아요. 선수가 확인해야 새 계획이 시작돼요."
      : "아니요. 자동으로 계획을 바꾸는 기능은 열지 않았어요. 지금 표시되는 것은 저장한 계획이나 검토할 계획안이며, 사용자의 확인 없이 활성 계획을 바꾸지 않아요.",
  },
  {
    question: "위험 경고가 뜨면 운동하면 안 되나요?",
    answer: "앱은 운동해도 되는지 판단할 수 없어요. 경고는 의료 진단이나 허가가 아니며, 통증이나 이상 증상이 있으면 보호자·지도자·의료진과 상의해 주세요.",
  },
  {
    question: "만 14세 미만도 사용할 수 있나요?",
    answer: "온라인 계정은 만 14세부터 제공해요. 만 14세가 되면 로그인해서 기록을 계정에 안전하게 남기는 걸 권해요. 그 전까지는 이 기기에서 일지를 쓰고 훈련 계획을 만들 수 있어요.",
  },
  {
    question: "계정을 삭제하면 데이터도 없어지나요?",
    answer: accountEnabled
      ? "삭제를 요청하면 계정 접근을 바로 막고, 서버와 백업의 계정 데이터는 30일 안에 삭제해요. 기기에만 있는 기록은 기기에서 따로 지울 수 있어요."
      : "현재는 계정을 사용하지 않아요. 일지는 이 기기에만 있고, 각 일지에서 직접 지울 수 있어요. 계정 기능을 열기 전에는 삭제 방법과 기간을 다시 알려드릴게요.",
  },
  {
    question: "문제가 생기면 앱 전체가 멈추나요?",
    answer: "아니요. 문제가 난 기능만 잠시 닫고, 일지처럼 다른 기능은 계속 쓸 수 있게 해요. 예를 들어 동기화 문제가 나면 이 기기에서 쓴 일지는 그대로 남아요. 서비스 운영자가 원인과 수정 결과를 확인한 뒤 다시 열어요.",
  },
  {
    question: "포인트를 돈으로 바꿀 수 있나요?",
    answer: "아니요. 베타 포인트는 테마, 스티커, 아바타처럼 일지를 꾸미는 데만 써요. 다른 사람에게 보내거나 현금으로 바꿀 수 없어요.",
  },
  ]
}

export function EasyFaq({ feedbackAvailable = feedbackConfig() !== null, headingLevel = 2 }: {
  readonly feedbackAvailable?: boolean
  readonly headingLevel?: 1 | 2
}) {
  const Title = headingLevel === 1 ? "h1" : "h2"
  return (
    <section aria-labelledby="easy-faq-title" style={{ padding: "30px 20px 0" }}>
      <div style={{ fontFamily: "var(--mono)", fontSize: "calc(10 * var(--app-px, 1px))", color: "var(--ink-3)", letterSpacing: "0.12em" }}>
        FAQ · 쉬운 안내
      </div>
      <Title id="easy-faq-title" style={{ fontFamily: "var(--sans)", fontSize: "calc(20 * var(--app-px, 1px))", fontWeight: 600, margin: "6px 0 0" }}>
        궁금한 점을 쉽게 풀어드려요
      </Title>
      <p
        data-testid="beta-price-notice"
        style={{
          border: "1px solid var(--line)",
          borderRadius: "var(--r-md)",
          fontFamily: "var(--sans)",
          fontSize: "calc(13 * var(--app-px, 1px))",
          lineHeight: 1.7,
          margin: "14px 0 0",
          padding: "12px 14px",
        }}
      >
        TrainOracle 베타는 현재 무료입니다. 서비스 운영을 위해 나중에 월 구독이나 광고가 포함된 선택 상품이 생길 수 있습니다. 가격이나 무료 기능이 바뀌기 전에는 앱에서 먼저 알려드립니다.
      </p>
      <p style={{ fontFamily: "var(--sans)", fontSize: "calc(12 * var(--app-px, 1px))", lineHeight: 1.65, color: "var(--ink-3)", margin: "8px 0 16px" }}>
        {accountFeatureEnabled()
          ? "이 페이지는 쉬운 설명이에요. 개인정보 처리방침이나 이용 약관을 대신하지 않아요. 정식 문서는 더보기와 가입 화면에서 언제든 확인할 수 있어요."
          : "이 페이지는 쉬운 설명이에요. 개인정보 처리방침이나 이용 약관을 대신하지 않아요. 정식 문서는 계정·공유 기능을 열기 전에 함께 제공해요."}
      </p>
      <div style={{ borderTop: "1px solid var(--line)" }}>
        {faqItems(feedbackAvailable).map((item) => (
          <details key={item.question} style={{ borderBottom: "1px solid var(--line)", padding: "2px 0" }}>
            <summary style={{ minHeight: 48, display: "flex", alignItems: "center", cursor: "pointer", fontFamily: "var(--sans)", fontSize: "calc(14 * var(--app-px, 1px))", fontWeight: 600 }}>
              {item.question}
            </summary>
            <div style={{ padding: "0 0 14px", fontFamily: "var(--sans)", fontSize: "calc(13 * var(--app-px, 1px))", lineHeight: 1.7, color: "var(--ink-2)" }}>
              {item.answer}
            </div>
          </details>
        ))}
      </div>
    </section>
  )
}
