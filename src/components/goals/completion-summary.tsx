import { ListChecks } from "lucide-react"

/** The box that says in plain words what completes a Tile. */
export function CompletionSummary({ text }: { text: string }) {
  return (
    <div className="bg-muted/40 flex items-start gap-2 rounded-md border px-3 py-2 text-sm">
      <ListChecks
        aria-hidden="true"
        className="text-primary mt-0.5 h-4 w-4 shrink-0"
      />
      <p>{text}</p>
    </div>
  )
}
