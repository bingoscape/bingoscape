/**
 * @jest-environment node
 */
import { version } from "../../../package.json"

jest.mock("@/lib/logger", () => ({
  logger: { error: jest.fn(), info: jest.fn(), warn: jest.fn(), debug: jest.fn() },
}))

const USER_AGENT = `Bingoscape/${version} (https://bingoscape.org; discord: ansaschubert; +https://github.com/bingoscape/bingoscape)`

const fetchMock = jest.fn()
const ok = () =>
  new Response(JSON.stringify({ id: 1 }), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  })
const tooMany = (retryAfter: string) =>
  new Response(JSON.stringify({ message: "Too many requests" }), {
    status: 429,
    headers: { "Retry-After": retryAfter },
  })

/** A fresh client and budget per test: the budget lives in module state. */
async function load() {
  jest.resetModules()
  return {
    client: await import("@/server/wom-client"),
    budget: await import("@/server/wom-budget"),
    logger: await import("@/lib/logger"),
  }
}

describe("shared WOM client", () => {
  const originalKey = process.env.WISEOLDMAN_API_KEY

  beforeEach(() => {
    jest.useFakeTimers({ now: new Date("2026-12-22T12:00:00Z") })
    fetchMock.mockReset()
    global.fetch = fetchMock
    process.env.WISEOLDMAN_API_KEY = "test-key"
  })

  afterEach(() => {
    jest.useRealTimers()
    process.env.WISEOLDMAN_API_KEY = originalKey
  })

  it("identifies Bingoscape with a contact User-Agent and sends the API key", async () => {
    fetchMock.mockResolvedValue(ok())
    const { client } = await load()

    await client.womClient.competitions.getCompetitionDetails(1)

    const headers = fetchMock.mock.calls[0]![1].headers
    expect(headers["User-Agent"]).toBe(USER_AGENT)
    expect(headers["x-user-agent"]).toBe(USER_AGENT)
    expect(headers["x-api-key"]).toBe("test-key")
  })

  it("warns when no API key is configured", async () => {
    delete process.env.WISEOLDMAN_API_KEY
    const { logger } = await load()
    expect(logger.logger.warn).toHaveBeenCalledWith(
      expect.stringContaining("WISEOLDMAN_API_KEY")
    )
  })

  it("spaces WOM requests about a second apart, across sub-clients", async () => {
    fetchMock.mockImplementation(async () => ok())
    const { client } = await load()

    const first = client.womClient.competitions.getCompetitionDetails(1)
    const second = client.womClient.players.getPlayerDetails("zezima")
    await jest.advanceTimersByTimeAsync(0)
    expect(fetchMock).toHaveBeenCalledTimes(1)

    await jest.advanceTimersByTimeAsync(999)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    await jest.advanceTimersByTimeAsync(1)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    await Promise.all([first, second])
  })

  it("pauses every WOM request until Retry-After after a 429", async () => {
    fetchMock.mockResolvedValueOnce(tooMany("120"))
    const { client, budget } = await load()

    await expect(
      client.womClient.competitions.getCompetitionDetails(1)
    ).rejects.toMatchObject({ statusCode: 429 })
    expect(budget.womPausedUntil()).toEqual(new Date("2026-12-22T12:02:00Z"))

    await expect(
      client.womClient.players.getPlayerDetails("zezima")
    ).rejects.toBeInstanceOf(budget.WomPausedError)
    expect(fetchMock).toHaveBeenCalledTimes(1)

    await jest.advanceTimersByTimeAsync(120_000)
    expect(budget.womPausedUntil()).toBeNull()
    fetchMock.mockResolvedValueOnce(ok())
    await client.womClient.players.getPlayerDetails("zezima")
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it("reads an HTTP-date Retry-After", async () => {
    fetchMock.mockResolvedValueOnce(tooMany("Tue, 22 Dec 2026 12:05:00 GMT"))
    const { client, budget } = await load()

    await expect(
      client.womClient.competitions.getCompetitionDetails(1)
    ).rejects.toMatchObject({ statusCode: 429 })
    expect(budget.womPausedUntil()).toEqual(new Date("2026-12-22T12:05:00Z"))
  })
})
