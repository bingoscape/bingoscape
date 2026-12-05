import { render, screen } from "@testing-library/react"

import { EnvironmentBanner } from "@/components/environment-banner"

describe("EnvironmentBanner", () => {
  it.each([
    ["unset", {}],
    ["empty", { ENV_BANNER: "" }],
    ["blank", { ENV_BANNER: "   " }],
  ])("renders nothing when ENV_BANNER is %s", (_, env) => {
    const { container } = render(
      <EnvironmentBanner
        env={{ ...env, GIT_REF: "feature/foo", GIT_SHA: "abc1234def" }}
      />
    )

    expect(container).toBeEmptyDOMElement()
  })

  it("shows the label, branch and short commit", () => {
    render(
      <EnvironmentBanner
        env={{
          ENV_BANNER: "TEST",
          GIT_REF: "feature/foo",
          GIT_SHA: "abc1234def5678",
        }}
      />
    )

    expect(screen.getByRole("status")).toHaveTextContent(
      "TEST · feature/foo @ abc1234"
    )
  })

  it("shows only the label when the image carries no build information", () => {
    render(<EnvironmentBanner env={{ ENV_BANNER: "STAGING" }} />)

    expect(screen.getByRole("status")).toHaveTextContent(/^STAGING$/)
  })
})
