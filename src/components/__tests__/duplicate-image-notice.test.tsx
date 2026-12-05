import { render, screen } from "@testing-library/react"

import { DuplicateImageNotice } from "@/components/duplicate-image-notice"

describe("DuplicateImageNotice", () => {
  it("tells reviewers the screenshot was already submitted in the event", () => {
    render(<DuplicateImageNotice duplicateOfSubmissionId="s1" />)

    expect(screen.getByText(/same screenshot was already submitted/i)).toBeInTheDocument()
  })

  it("renders nothing for an original screenshot", () => {
    const { container } = render(<DuplicateImageNotice duplicateOfSubmissionId={null} />)

    expect(container).toBeEmptyDOMElement()
  })
})
