import { act, fireEvent, render, screen, waitFor } from "@testing-library/react"

import { ApiKeyManager } from "@/components/api-key-manager"
import { createApiKey } from "@/app/actions/api-keys"
import { toast } from "@/hooks/use-toast"

jest.mock("@/app/actions/api-keys", () => ({
  createApiKey: jest.fn(),
  deleteApiKey: jest.fn(),
  revokeApiKey: jest.fn(),
}))
jest.mock("@/hooks/use-toast", () => ({ toast: jest.fn() }))

const create = createApiKey as jest.Mock
const toastMock = toast as jest.Mock

function createdKey(scopes: string[] = ["read", "submit"]) {
  return {
    success: true,
    key: {
      id: "k1",
      name: "RuneLite",
      description: null,
      createdAt: new Date(),
      keyPrefix: "bsn_abcd",
      scopes,
      key: "bsn_abcdefghijklmnop",
    },
  }
}

function setClipboard(writeText: jest.Mock) {
  Object.defineProperty(navigator, "clipboard", {
    value: { writeText },
    configurable: true,
  })
}

async function createDefaultKey() {
  render(<ApiKeyManager initialKeys={[]} />)
  await act(async () => {
    fireEvent.click(screen.getAllByRole("button", { name: /create runelite key/i })[0]!)
  })
}

beforeEach(() => {
  jest.clearAllMocks()
})

describe("ApiKeyManager", () => {
  it("creates a key named RuneLite with one click", async () => {
    create.mockResolvedValue(createdKey())

    await createDefaultKey()

    await waitFor(() => expect(create).toHaveBeenCalled())
    const formData = create.mock.calls[0]![1] as FormData
    expect(formData.get("name")).toBe("RuneLite")
  })

  it("shows where to paste the new key in RuneLite", async () => {
    create.mockResolvedValue(createdKey())

    await createDefaultKey()

    expect(
      await screen.findByText(/RuneLite → Configuration → BingoScape → API Key/)
    ).toBeInTheDocument()
    expect(screen.getByDisplayValue("bsn_abcdefghijklmnop")).toBeInTheDocument()
    expect(screen.getByRole("link", { name: /plugin hub/i })).toHaveAttribute(
      "href",
      expect.stringContaining("runelite.net/plugin-hub")
    )
  })

  it("warns that a read-only key cannot submit drops", async () => {
    create.mockResolvedValue(createdKey(["read"]))

    await createDefaultKey()

    expect(
      await screen.findByText(/read-only key cannot submit/i)
    ).toBeInTheDocument()
  })

  it("says Copied only when the clipboard write worked", async () => {
    create.mockResolvedValue(createdKey())
    setClipboard(jest.fn().mockResolvedValue(undefined))
    await createDefaultKey()
    await screen.findByDisplayValue("bsn_abcdefghijklmnop")
    toastMock.mockClear()

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Copy API key" }))
    })

    expect(toastMock).toHaveBeenCalledWith(
      expect.objectContaining({ title: "Copied" })
    )
  })

  it("tells the user to copy by hand when the clipboard write fails", async () => {
    create.mockResolvedValue(createdKey())
    setClipboard(jest.fn().mockRejectedValue(new Error("denied")))
    await createDefaultKey()
    await screen.findByDisplayValue("bsn_abcdefghijklmnop")
    toastMock.mockClear()

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Copy API key" }))
    })

    expect(toastMock).not.toHaveBeenCalledWith(
      expect.objectContaining({ title: "Copied" })
    )
    expect(toastMock).toHaveBeenCalledWith(
      expect.objectContaining({ title: "Could not copy", variant: "destructive" })
    )
  })
})
