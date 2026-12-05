import { render, screen } from "@testing-library/react"

import { ConnectRuneLiteCallout } from "@/components/connect-runelite-callout"

describe("ConnectRuneLiteCallout", () => {
  it("links to the RuneLite page of the profile", () => {
    render(<ConnectRuneLiteCallout />)

    expect(
      screen.getByRole("link", { name: /connect runelite/i })
    ).toHaveAttribute("href", "/profile/runelite")
  })

  it("explains what the plugin is for at an event", () => {
    render(<ConnectRuneLiteCallout context="event" />)

    expect(screen.getByText(/submit drops for your team/i)).toBeInTheDocument()
  })
})
