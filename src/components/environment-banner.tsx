/**
 * A strip at the top of every page that names a non-production environment
 * and the build it runs, e.g. "TEST · feature/foo @ abc1234" (#282).
 *
 * `ENV_BANNER` is read per request, never at build time: staging and
 * production run the same image, and production leaves it unset, so it shows
 * nothing there. `GIT_REF` and `GIT_SHA` are baked into the image by CI.
 * Plain server-rendered markup with no inline script or style, so every
 * CSP_MODE allows it.
 */
export interface EnvironmentBannerEnv {
  ENV_BANNER?: string
  GIT_REF?: string
  GIT_SHA?: string
}

export function environmentBannerText(
  env: EnvironmentBannerEnv
): string | null {
  const label = env.ENV_BANNER?.trim()
  if (!label) return null
  const ref = env.GIT_REF?.trim()
  const sha = env.GIT_SHA?.trim().slice(0, 7)
  const build = [ref, sha && `@ ${sha}`].filter(Boolean).join(" ")
  return build ? `${label} · ${build}` : label
}

interface EnvironmentBannerProps {
  env?: EnvironmentBannerEnv
}

export function EnvironmentBanner({
  env = {
    ENV_BANNER: process.env.ENV_BANNER,
    GIT_REF: process.env.GIT_REF,
    GIT_SHA: process.env.GIT_SHA,
  },
}: EnvironmentBannerProps) {
  const text = environmentBannerText(env)
  if (!text) return null
  return (
    <div
      role="status"
      className="bg-amber-500 px-4 py-1 text-center font-mono text-xs font-semibold text-black"
    >
      {text}
    </div>
  )
}
