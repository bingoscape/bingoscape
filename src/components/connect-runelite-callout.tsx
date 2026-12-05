import Link from "next/link"
import { Plug } from "lucide-react"

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"

interface ConnectRuneLiteCalloutProps {
  /** Where it is shown; the event version talks about the team. */
  context?: "profile" | "event"
}

/** A neutral invitation to connect the RuneLite plugin (no API key yet). */
export function ConnectRuneLiteCallout({
  context = "profile",
}: ConnectRuneLiteCalloutProps) {
  return (
    <Alert>
      <Plug className="h-4 w-4" />
      <AlertTitle>Connect RuneLite</AlertTitle>
      <AlertDescription className="flex flex-wrap items-center justify-between gap-2">
        <span>
          {context === "event"
            ? "Use the BingoScape RuneLite plugin to submit drops for your team and see the board in game."
            : "Use the BingoScape RuneLite plugin to submit drops and see your boards in game."}
        </span>
        <Button asChild size="sm" variant="outline">
          <Link href="/profile/runelite">Connect RuneLite</Link>
        </Button>
      </AlertDescription>
    </Alert>
  )
}
