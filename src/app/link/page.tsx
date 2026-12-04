import { redirect } from "next/navigation"

interface LinkPageProps {
  searchParams: Promise<{ code?: string | string[] }>
}

/**
 * The short address RuneLite shows (`bingoscape.org/link`): forwards to the
 * RuneLite page, keeping the code. Sign-in keeps it too (`src/proxy.ts`).
 */
export default async function LinkPage({ searchParams }: LinkPageProps) {
  const { code } = await searchParams
  const target =
    typeof code === "string" && code
      ? `/profile/runelite?code=${encodeURIComponent(code)}`
      : "/profile/runelite"
  redirect(target)
}
