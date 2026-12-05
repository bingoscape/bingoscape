import { Copy } from "lucide-react"

interface DuplicateImageNoticeProps {
  /** `submissions.duplicate_of_submission_id`: the earlier submission with the same bytes. */
  duplicateOfSubmissionId: string | null | undefined
}

/** Review hint for a screenshot whose exact bytes were already submitted in the event. */
export function DuplicateImageNotice({ duplicateOfSubmissionId }: DuplicateImageNoticeProps) {
  if (!duplicateOfSubmissionId) return null
  return (
    <div className="border-warning bg-warning/10 text-warning flex items-start gap-2 rounded-md border p-3 text-sm">
      <Copy className="mt-0.5 h-4 w-4 shrink-0" />
      <span>
        The same screenshot was already submitted in this event. Check it is
        not reused proof.
      </span>
    </div>
  )
}
