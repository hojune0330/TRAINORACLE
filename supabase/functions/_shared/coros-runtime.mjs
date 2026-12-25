// Supabase Edge exposes window, but not a browser document.
export function isCorosServerRuntime() {
  return typeof document === 'undefined' &&
    (typeof window === 'undefined' || typeof globalThis.Deno?.env?.get === 'function')
}
