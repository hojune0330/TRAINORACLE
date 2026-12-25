/** Native-history coordination only. No record, draft, account or purchase data belongs here. */
export const BROWSER_BACK_LAYER_HISTORY_KEY = "trainoracleBackLayer"

type BackLayerOptions = {
  readonly id: string
  /** A whole screen rather than something open above one: it takes Back, but
   * never Escape or focus from the dialogs and editors shown inside it. */
  readonly page?: boolean
  readonly canClose: () => boolean
  readonly onClose: () => void
}

type BackLayer = {
  readonly id: string
  /** Push order. History keeps later entries above earlier ones. */
  order: number
  ownsEntry: boolean
  active: boolean
  pendingBack: boolean
  waitingForParentBack: boolean
  revision: number
  options: BackLayerOptions | null
}

let navigationEpoch = 0
let pushOrder = 0
let restoringPopScroll = false
let restorationFrame: number | undefined
let observedLayer: string | null = null
let recoveringLayer: BackLayer | null = null
let pendingBackLayerId: string | null = null
const layers = new Map<string, BackLayer>()
const popListeners = new Set<() => void>()
const consumedPopEvents = new WeakSet<PopStateEvent>()
const inspectedPopEvents = new WeakSet<PopStateEvent>()
let captureInstalled = false
/** Entries handed over by a screen that then moved on. They show nothing, so Back must not stop on them. */
const releasedEntries = new Map<string, string>()
let drainingReleasedEntry = false

/** Browser-assigned and unique per entry, unlike state that the shell copies between entries. */
function currentEntryKey(): string | null {
  const key = (window as { navigation?: { currentEntry?: { key?: unknown } | null } }).navigation?.currentEntry?.key
  return typeof key === "string" ? key : null
}

/** The entry on screen has been emptied by a screen that moved on. */
export function markBrowserEntryReleased(): void {
  const key = currentEntryKey()
  if (key !== null) releasedEntries.set(key, JSON.stringify(window.history.state))
}

/** False once anything has written to the entry again: it is in use. */
function takeReleasedEntry(): boolean {
  const key = currentEntryKey()
  if (key === null) return false
  const released = releasedEntries.get(key)
  releasedEntries.delete(key)
  return released !== undefined && released === JSON.stringify(window.history.state)
}

/** A new screen takes the emptied entry over; otherwise it adds its own. */
export function openBrowserEntry(state: unknown): void {
  window.history[takeReleasedEntry() ? "replaceState" : "pushState"](state, "", window.location.href)
}

type NavigationEntries = EventTarget & { readonly currentEntry: { readonly index: number } | null }
let handlingPop = 0
let lastTraversal: { readonly from: number; readonly to: number } | null = null
let watchedNavigation: NavigationEntries | null = null

/** Only the Navigation API tells Back from Forward. Without it a blocked Back keeps the browser's own question. */
export function watchBrowserTraversal(): void {
  const navigation = (window as { navigation?: NavigationEntries }).navigation
  if (navigation === undefined || navigation === watchedNavigation) return
  watchedNavigation = navigation
  navigation.addEventListener("currententrychange", event => {
    const { navigationType, from } = event as Event & { readonly navigationType?: string | null; readonly from?: { readonly index: number } }
    const to = navigation.currentEntry?.index
    lastTraversal = navigationType === "traverse" && from !== undefined && to !== undefined ? { from: from.index, to } : null
  })
}

/** Runs a native Back/Forward handler. Questions asked inside it cannot wait for an answer. */
export function whileHandlingBrowserPop<T>(handle: () => T): T {
  handlingPop += 1
  try { return handle() } finally { handlingPop -= 1 }
}

export function isHandlingBrowserPop(): boolean { return handlingPop > 0 }

/** For a one-step Back that is being refused: wait until the refused screen owns its entry again. */
export function refusedBrowserBack(): { readonly whenRestored: (run: () => void) => void } | null {
  const traversal = lastTraversal, navigation = watchedNavigation
  if (handlingPop === 0 || navigation === null || traversal === null || traversal.from !== traversal.to + 1) return null
  return { whenRestored: run => {
    let checks = 0
    const check = () => {
      if (navigation.currentEntry?.index === traversal.from && pendingBackLayerId === null) run()
      // Give up quietly: the input is still there and Back can be pressed again.
      else if (++checks < 40) window.setTimeout(check, 25)
    }
    window.setTimeout(check, 0)
  } }
}

/** The step below must be this running app, never the site the person came from. */
function appEntryBelow(): boolean {
  const navigation = (window as { navigation?: { entries?: () => readonly { readonly sameDocument: boolean }[], currentEntry?: { readonly index: number } | null } }).navigation
  const index = navigation?.currentEntry?.index
  return index !== undefined && navigation?.entries?.()[index - 1]?.sameDocument === true
}

function layerMarker(state: unknown): string | null {
  if (state === null || typeof state !== "object") return null
  const marker = (state as Record<string, unknown>)[BROWSER_BACK_LAYER_HISTORY_KEY]
  return typeof marker === "string" ? marker : null
}

export function getBrowserNavigationEpoch(): number { return navigationEpoch }

/** Called by the shell before it handles a native Back/Forward event. */
export function beginBrowserPopNavigation(): number {
  navigationEpoch += 1
  restoringPopScroll = true
  for (const listener of popListeners) listener()
  if (restorationFrame !== undefined) window.cancelAnimationFrame(restorationFrame)
  restorationFrame = window.requestAnimationFrame(() => {
    restoringPopScroll = false
    restorationFrame = undefined
  })
  return navigationEpoch
}

export function isBrowserPopScrollRestoration(): boolean { return restoringPopScroll }

/** A reader closes itself with native Back and only then runs the action chosen
 * inside it. That action opens a new page, so it must start at its own top. */
export function continueForwardAfterPop(): void {
  restoringPopScroll = false
  if (restorationFrame !== undefined) window.cancelAnimationFrame(restorationFrame)
  restorationFrame = undefined
}

/** A question closes with its own Back. That is not the person moving elsewhere,
 * so it must not cancel the move they were just asked about. */
export function forgetOwnPop(epochBefore: number): void {
  if (navigationEpoch === epochBefore + 1) navigationEpoch = epochBefore
}

export function subscribeBrowserPopNavigation(listener: () => void): () => void {
  popListeners.add(listener)
  return () => { popListeners.delete(listener) }
}

/** Other native-history readers must not also act on a top layer's POP. */
export function isBrowserPopNavigationConsumed(event: PopStateEvent): boolean {
  return consumedPopEvents.has(event)
}

export function hasActiveBrowserBackLayer(): boolean {
  return [...layers.values()].some(layer => layer.active && layer.options?.page !== true)
}

/** Read-only: a new native reader must not replace a layer's queued Back target. */
export function hasPendingBrowserBackLayer(): boolean {
  return pendingBackLayerId !== null || drainingReleasedEntry
}

/** On a root screen nothing will take over a released entry, so step off it now. */
export function drainReleasedBrowserEntry(): void {
  if (pendingBackLayerId !== null || drainingReleasedEntry || recoveringLayer !== null) return
  if ([...layers.values()].some(layer => layer.active)) return
  const state: unknown = window.history.state
  // Any other marker belongs to the shell or a reader and may still need restoring.
  if ((state !== null && Object.keys(state as object).length > 0) || !appEntryBelow() || !takeReleasedEntry()) return
  drainingReleasedEntry = true
  window.history.back()
}

/** Let a screen's Back button consume its owned entry before restoring its
 * parent. Closing the screen first queues a disposal POP that can cancel the
 * parent's focus/scroll return frame. False means no owned layer handled it. */
export function requestBrowserBackLayer(): boolean {
  if (pendingBackLayerId !== null || drainingReleasedEntry) return true
  const marker = layerMarker(window.history.state)
  const layer = marker === null ? undefined : layers.get(marker)
  if (!layer?.active || !layer.ownsEntry) return false
  if (layer.pendingBack || !mayClose(layer)) return true
  layer.pendingBack = true
  window.history.back()
  return true
}

function mayClose(layer: BackLayer): boolean {
  try { return layer.options?.canClose() === true }
  catch { return false }
}

function closeLayer(layer: BackLayer): void {
  if (!layer.active) return
  const close = layer.options?.onClose
  // Consume before callbacks: duplicate Back/Escape cannot run an action twice.
  layer.active = false
  layer.pendingBack = false
  layer.options = null
  close?.()
}

function pushLayerEntry(layer: BackLayer): void {
  layer.waitingForParentBack = false
  try {
    openBrowserEntry({ ...window.history.state, [BROWSER_BACK_LAYER_HISTORY_KEY]: layer.id })
    layer.ownsEntry = true
    layer.order = ++pushOrder
    // A page arms itself while its own reading position is still being restored.
    if (layer.options?.page !== true) navigationEpoch += 1
  } catch {
    layer.ownsEntry = false
    // A denied history write must not trap a normal browser/site Back.
  }
  observedLayer = layerMarker(window.history.state)
}

/** Closing by button and Back consumes the same opaque entry, never its parent. */
export function registerBrowserBackLayer(options: BackLayerOptions): {
  readonly close: () => void
  readonly dispose: () => void
  readonly releaseForNavigation: () => boolean
} {
  if (!captureInstalled) {
    // Capture precedes both the shell and independently mounted editor readers.
    window.addEventListener("popstate", consumeBrowserBackLayer, true)
    captureInstalled = true
  }
  const currentMarker = layerMarker(window.history.state)
  let layer = layers.get(options.id)
  if (layer === undefined) {
    layer = { id: options.id, order: 0, ownsEntry: false, active: false, pendingBack: false, waitingForParentBack: false, revision: 0, options: null }
    layers.set(options.id, layer)
  }
  const registered = layer
  registered.active = true
  registered.options = options
  registered.revision += 1
  if (pendingBackLayerId !== null || drainingReleasedEntry) {
    // A previously closed layer's native Back is asynchronous. Wait for its
    // departure before putting a new (even same-id) layer above the parent.
    registered.waitingForParentBack = true
    registered.ownsEntry = false
    registered.pendingBack = false
    if (options.page !== true) navigationEpoch += 1
  } else if (currentMarker !== registered.id) pushLayerEntry(registered)
  observedLayer = layerMarker(window.history.state)

  return {
    // Explicit handoff to a child screen that replaces this exact sentinel.
    // Never transfer a pending POP or a marker owned by another layer.
    releaseForNavigation: () => {
      if (pendingBackLayerId !== null || drainingReleasedEntry || !registered.active || !mayClose(registered)) return false
      if (!registered.ownsEntry) {
        registered.active = false; registered.options = null; registered.revision += 1
        return true
      }
      if (layerMarker(window.history.state) !== registered.id) return false
      const { [BROWSER_BACK_LAYER_HISTORY_KEY]: _marker, ...state } = window.history.state
      try { window.history.replaceState(state, "", window.location.href) }
      catch { return false }
      markBrowserEntryReleased()
      registered.active = false
      registered.ownsEntry = false
      registered.options = null
      registered.revision += 1
      observedLayer = layerMarker(window.history.state)
      return true
    },
    close: () => {
      if (!registered.active || registered.pendingBack || !mayClose(registered)) return
      if (registered.ownsEntry && layerMarker(window.history.state) === registered.id) {
        pendingBackLayerId = registered.id
        closeLayer(registered)
        registered.pendingBack = true
        window.history.back()
      } else closeLayer(registered)
    },
    dispose: () => {
      registered.active = false
      registered.options = null
      const revision = ++registered.revision
      // StrictMode replays effect cleanup/setup synchronously. Do not consume
      // its entry if the same mounted layer has already registered again.
      queueMicrotask(() => {
        if (registered.active || registered.revision !== revision || registered.pendingBack) return
        if (registered.ownsEntry && layerMarker(window.history.state) === registered.id) {
          registered.pendingBack = true
          pendingBackLayerId = registered.id
          window.history.back()
        }
      })
    },
  }
}

/** True means this POP belongs to a layer, not to the parent screen. */
export function consumeBrowserBackLayer(event: PopStateEvent): boolean {
  return whileHandlingBrowserPop(() => consumePop(event))
}

function consumePop(event: PopStateEvent): boolean {
  // A shell callback may synchronously mount a new flow before the window's
  // other listener sees this same event. That new flow did not own this POP.
  if (inspectedPopEvents.has(event)) return isBrowserPopNavigationConsumed(event)
  inspectedPopEvents.add(event)
  const consume = () => { consumedPopEvents.add(event); return true }
  const nextMarker = layerMarker(event.state)
  const previousMarker = observedLayer
  const departed = previousMarker === null ? undefined : layers.get(previousMarker)
  observedLayer = nextMarker

  if (drainingReleasedEntry) {
    drainingReleasedEntry = false
    consume()
    for (const layer of layers.values()) {
      if (layer.active && layer.waitingForParentBack) pushLayerEntry(layer)
    }
    return true
  }

  if (pendingBackLayerId !== null && previousMarker === pendingBackLayerId) {
    consume()
    // A child may inherit a marker, or replace a flow before its old sentinel
    // departs. Drain only owned, completed sentinels; stop at a live parent or
    // ordinary shell history. Never replay callbacks or release a new reader
    // until the whole obsolete chain has departed.
    const nextLayer = nextMarker === null ? undefined : layers.get(nextMarker)
    if (nextMarker === pendingBackLayerId || (nextLayer?.ownsEntry && !nextLayer.active)) {
      const prior = layers.get(pendingBackLayerId)
      if (prior !== undefined) prior.pendingBack = false
      pendingBackLayerId = nextMarker
      if (nextLayer !== undefined) nextLayer.pendingBack = true
      window.history.back()
      return true
    }
    const pending = layers.get(pendingBackLayerId)
    if (pending !== undefined) pending.pendingBack = false
    pendingBackLayerId = null
    for (const layer of layers.values()) {
      if (layer.active && layer.waitingForParentBack) pushLayerEntry(layer)
    }
    return true
  }

  if (recoveringLayer !== null && recoveringLayer.active) {
    if (nextMarker === recoveringLayer.id) {
      recoveringLayer.pendingBack = false
      recoveringLayer = null
    } else window.history.forward()
    return consume()
  }
  recoveringLayer = null

  // Forward from an open parent into its completed child leaves the parent open.
  const target = nextMarker === null ? undefined : layers.get(nextMarker)
  if (departed?.active && target?.ownsEntry && !target.active && target.order > departed.order) return consume()

  if (departed?.ownsEntry && departed.id !== nextMarker) {
    consume()
    departed.pendingBack = false
    if (departed.active) {
      if (!mayClose(departed)) {
        departed.pendingBack = false
        recoveringLayer = departed
        // The entry still exists. Restore it, without pushing duplicate history.
        window.history.forward()
      } else closeLayer(departed)
    }
    return consume()
  }
  // Forward into a completed layer is not an instruction to reopen, delete,
  // save input, or repeat a purchase. An unchanged marker may belong to a
  // different entry (such as a reader) above that inactive layer.
  if (nextMarker !== null && nextMarker !== previousMarker) {
    const next = layers.get(nextMarker)
    if (next?.ownsEntry && !next.active) return consume()
  }
  return false
}
