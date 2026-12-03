/**
 * @jest-environment node
 */
import { NOINDEX_HEADER, isNoindex } from "@/lib/noindex"

const original = process.env.NOINDEX

function setNoindex(value: string | undefined) {
  if (value === undefined) delete process.env.NOINDEX
  else process.env.NOINDEX = value
}

afterEach(() => setNoindex(original))

describe("isNoindex", () => {
  it("is on for 1 and true only", () => {
    expect(isNoindex("1")).toBe(true)
    expect(isNoindex(" TRUE ")).toBe(true)
    expect(isNoindex(undefined)).toBe(false)
    expect(isNoindex("")).toBe(false)
    expect(isNoindex("0")).toBe(false)
    expect(isNoindex("false")).toBe(false)
  })

  it("reads process.env.NOINDEX at call time", () => {
    setNoindex("1")
    expect(isNoindex()).toBe(true)
    setNoindex(undefined)
    expect(isNoindex()).toBe(false)
  })
})

describe("proxy", () => {
  async function run(path: string) {
    const { NextRequest } = await import("next/server")
    const { proxy } = await import("@/proxy")
    return proxy(new NextRequest(`http://localhost:3000${path}`))
  }

  it("sends X-Robots-Tag on every response when NOINDEX=1", async () => {
    setNoindex("1")
    const page = await run("/")
    expect(page.headers.get("X-Robots-Tag")).toBe("noindex, nofollow")
    expect(NOINDEX_HEADER.value).toBe("noindex, nofollow")
    // The sign-in redirect of a protected page carries it too.
    const redirect = await run("/events")
    expect(redirect.status).toBe(307)
    expect(redirect.headers.get("X-Robots-Tag")).toBe("noindex, nofollow")
  })

  it("sends no X-Robots-Tag without NOINDEX", async () => {
    setNoindex(undefined)
    expect((await run("/")).headers.get("X-Robots-Tag")).toBeNull()
    expect((await run("/events")).headers.get("X-Robots-Tag")).toBeNull()
  })
})

describe("robots.txt", () => {
  async function robots() {
    const mod = await import("@/app/robots")
    return { rules: mod.default().rules, dynamic: mod.dynamic }
  }

  it("is rendered per request, so the image does not bake NOINDEX in", async () => {
    expect((await robots()).dynamic).toBe("force-dynamic")
  })

  it("allows everything by default", async () => {
    setNoindex(undefined)
    expect((await robots()).rules).toEqual({ userAgent: "*", allow: "/" })
  })

  it("disallows everything when NOINDEX=1", async () => {
    setNoindex("1")
    expect((await robots()).rules).toEqual({ userAgent: "*", disallow: "/" })
  })
})
