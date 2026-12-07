// A home-screen shortcut runs in its own browser storage partition. Starting a
// provider approval from it can lose the return trip, so the connection screens
// ask for a normal browser or the app instead of promising a shortcut flow.
export const homeScreenConnectionNotice = Object.freeze({
  title: "브라우저나 앱에서 연결해 주세요",
  body: "홈 화면 바로가기에서는 Garmin 승인 뒤 연결이 중간에 끊길 수 있어요. Safari나 Chrome 브라우저, 또는 TrainOracle 앱에서 연결해 주세요.",
})
export const homeScreenReturnNotice = "홈 화면 바로가기에서는 연결이 끝까지 이어지지 않을 수 있어요. Safari나 Chrome 브라우저, 또는 TrainOracle 앱에서 연결을 시작해 주세요."

type InstallNavigator = Navigator & { standalone?: boolean }
type NativeOAuthWindow = Window & { trainOracleOAuth?: { openAuthorization(url: string): Promise<void> } }

/** Installed web app (iOS `navigator.standalone` or `display-mode: standalone`). */
export function isHomeScreenShortcut(): boolean {
  if (typeof window === "undefined" || typeof navigator === "undefined") return false
  try {
    const installed = (navigator as InstallNavigator).standalone === true
    const displayMode = typeof window.matchMedia === "function" && window.matchMedia("(display-mode: standalone)").matches
    return installed || displayMode
  } catch {
    return false
  }
}

/** The signed app bundle opens the authorization itself and needs no wake link. */
export function hasNativeOAuthBridge(): boolean {
  if (typeof window === "undefined") return false
  return typeof (window as NativeOAuthWindow).trainOracleOAuth?.openAuthorization === "function"
}
