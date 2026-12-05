import { act, fireEvent, render, screen, waitFor } from "@testing-library/react"

import {
  approveDeviceLink,
  denyDeviceLink,
  deviceLinkStatus,
  linkGameAccount,
  revokeDevice,
  unlinkGameAccount,
} from "@/app/actions/runelite-link"
import {
  DeviceCodeForm,
  DeviceLinkApproval,
  GameAccountsList,
  LegacyKeyNotice,
  LinkedDevicesList,
} from "@/components/runelite-link"

jest.mock("@/app/actions/runelite-link", () => ({
  approveDeviceLink: jest.fn(),
  denyDeviceLink: jest.fn(),
  deviceLinkStatus: jest.fn(),
  linkGameAccount: jest.fn(),
  revokeDevice: jest.fn(),
  unlinkGameAccount: jest.fn(),
}))
jest.mock("@/hooks/use-toast", () => ({ toast: jest.fn() }))
jest.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: jest.fn(), push: jest.fn() }),
}))

const approve = approveDeviceLink as jest.Mock
const deny = denyDeviceLink as jest.Mock
const status = deviceLinkStatus as jest.Mock
const revoke = revokeDevice as jest.Mock
const linkAccount = linkGameAccount as jest.Mock
const unlinkAccount = unlinkGameAccount as jest.Mock

const link = {
  userCode: "K7Q-4MX",
  deviceName: "RuneLite",
  rsn: "Iron Member",
  pluginVersion: "1.2.0",
}

beforeEach(() => {
  jest.clearAllMocks()
})

describe("DeviceCodeForm", () => {
  it("prefills the code from the link the plugin opened", () => {
    render(<DeviceCodeForm defaultCode="K7Q-4MX" />)

    expect(screen.getByLabelText(/code/i)).toHaveValue("K7Q-4MX")
    expect(screen.getByRole("button", { name: /continue/i })).toBeInTheDocument()
  })
})

describe("DeviceLinkApproval", () => {
  it("shows what is being linked and what it may do", () => {
    render(<DeviceLinkApproval link={link} profileRsn={null} />)

    expect(screen.getByText("K7Q-4MX")).toBeInTheDocument()
    expect(screen.getByText("Iron Member")).toBeInTheDocument()
    expect(screen.getByText(/submit drops/i)).toBeInTheDocument()
  })

  it("approves, waits for RuneLite and then says it is connected", async () => {
    approve.mockResolvedValue({ success: true })
    status
      .mockResolvedValueOnce({ status: "approved" })
      .mockResolvedValue({ status: "connected" })
    render(<DeviceLinkApproval link={link} profileRsn={null} pollMs={10} />)

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /approve/i }))
    })

    expect(approve).toHaveBeenCalledWith({ userCode: "K7Q-4MX", useRsn: true })
    expect(await screen.findByText(/waiting for runelite/i)).toBeInTheDocument()
    expect(await screen.findByText(/runelite is connected/i)).toBeInTheDocument()
  })

  it("does not change the profile RSN unless asked when one is already set", async () => {
    approve.mockResolvedValue({ success: true })
    status.mockResolvedValue({ status: "connected" })
    render(
      <DeviceLinkApproval link={link} profileRsn="Main Account" pollMs={10} />
    )

    expect(screen.getByRole("checkbox", { name: /use iron member/i })).not.toBeChecked()
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /approve/i }))
    })

    expect(approve).toHaveBeenCalledWith({ userCode: "K7Q-4MX", useRsn: false })
  })

  it("shows the server's error when approving fails", async () => {
    approve.mockResolvedValue({ success: false, error: "This code has expired" })
    render(<DeviceLinkApproval link={link} profileRsn={null} />)

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /approve/i }))
    })

    expect(await screen.findByText("This code has expired")).toBeInTheDocument()
  })

  it("denies the link", async () => {
    deny.mockResolvedValue({ success: true })
    render(<DeviceLinkApproval link={link} profileRsn={null} />)

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /deny/i }))
    })

    expect(deny).toHaveBeenCalledWith({ userCode: "K7Q-4MX" })
    expect(await screen.findByText(/not linked/i)).toBeInTheDocument()
  })
})

describe("LinkedDevicesList", () => {
  const device = {
    id: "d1",
    name: "RuneLite",
    rsn: "Iron Member",
    lastPluginVersion: "1.2.0",
    lastUsedAt: new Date("2026-12-01T10:00:00Z").toISOString(),
    createdAt: new Date("2026-11-01T10:00:00Z").toISOString(),
    revokedAt: null,
  }

  it("says when nothing is linked yet", () => {
    render(<LinkedDevicesList devices={[]} />)

    expect(screen.getByText(/no runelite linked yet/i)).toBeInTheDocument()
  })

  it("unlinks a device", async () => {
    revoke.mockResolvedValue({ success: true })
    render(<LinkedDevicesList devices={[device]} />)

    expect(screen.getByText(/Iron Member/)).toBeInTheDocument()
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /unlink/i }))
    })
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /^unlink$/i }))
    })

    await waitFor(() => expect(revoke).toHaveBeenCalledWith({ deviceId: "d1" }))
  })
})

describe("GameAccountsList", () => {
  const seen = new Date("2026-12-01T10:00:00Z").toISOString()
  const main = { accountHash: "1", lastRsn: "Main Acc", linked: true, claimed: false, lastSeenAt: seen }
  const alt = { accountHash: "2", lastRsn: "Alt Acc", linked: false, claimed: false, lastSeenAt: seen }
  const borrowed = {
    accountHash: "3",
    lastRsn: "Friend Acc",
    linked: false,
    claimed: true,
    lastSeenAt: seen,
  }

  it("lists the game accounts with their last name and whether they are linked", () => {
    render(<GameAccountsList accounts={[main, alt]} />)

    expect(screen.getByText("Main Acc")).toBeInTheDocument()
    expect(screen.getByText("Alt Acc")).toBeInTheDocument()
    expect(screen.getByText("Linked")).toBeInTheDocument()
    expect(screen.getByText(/not linked/i)).toBeInTheDocument()
  })

  it("links an account that is not linked", async () => {
    linkAccount.mockResolvedValue({ success: true })
    render(<GameAccountsList accounts={[alt]} />)

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /link alt acc/i }))
    })

    expect(linkAccount).toHaveBeenCalledWith({ accountHash: "2" })
  })

  it("unlinks a linked account after confirming", async () => {
    unlinkAccount.mockResolvedValue({ success: true })
    render(<GameAccountsList accounts={[main]} />)

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /unlink main acc/i }))
    })
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /^unlink$/i }))
    })

    await waitFor(() => expect(unlinkAccount).toHaveBeenCalledWith({ accountHash: "1" }))
  })

  it("shows an account another player linked as claimed, with how to get it released", () => {
    render(<GameAccountsList accounts={[borrowed]} />)

    expect(screen.getByText("Claimed")).toBeInTheDocument()
    expect(screen.getByText(/linked to another player/i)).toBeInTheDocument()
    expect(screen.getByText(/site administrator/i)).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: /link friend acc/i })).not.toBeInTheDocument()
  })

  it("renders nothing before the plugin reported an account", () => {
    const { container } = render(<GameAccountsList accounts={[]} />)

    expect(container).toBeEmptyDOMElement()
  })
})

describe("LegacyKeyNotice", () => {
  it("asks the user to link instead of using a legacy API key", () => {
    render(
      <LegacyKeyNotice
        usage={{ activeKeys: 2, lastUsedAt: new Date().toISOString() }}
      />
    )

    expect(screen.getByText(/legacy API key in use/i)).toBeInTheDocument()
    expect(screen.getByText(/2 API keys/)).toBeInTheDocument()
    expect(
      screen.getByRole("link", { name: /manage API keys/i })
    ).toHaveAttribute("href", "/profile/api-keys")
  })

  it("shows nothing while no legacy key is active", () => {
    const { container } = render(
      <LegacyKeyNotice usage={{ activeKeys: 0, lastUsedAt: null }} />
    )

    expect(container).toBeEmptyDOMElement()
  })
})
