export type Platform = 'mac' | 'linux' | 'windows'

/** Platform for setup instructions (fixFor). `platform` is navigator.userAgentData?.platform or navigator.platform. */
export function detectPlatform(ua: string, platform?: string): Platform {
  for (const s of [platform ?? '', ua]) {
    if (/mac/i.test(s)) return 'mac'
    if (/win/i.test(s)) return 'windows'
    if (/linux|x11|cros/i.test(s)) return 'linux'
  }
  return 'linux'
}

/** detectPlatform for the current browser (UI pages only). */
export function currentPlatform(): Platform {
  if (typeof navigator === 'undefined') return 'linux'
  const nav = navigator as Navigator & { userAgentData?: { platform?: string } }
  return detectPlatform(nav.userAgent ?? '', nav.userAgentData?.platform || nav.platform || undefined)
}
