import Link from "next/link"
import { eq } from "drizzle-orm"
import { redirect } from "next/navigation"

import {
  DeviceCodeForm,
  DeviceLinkApproval,
  GameAccountsList,
  LegacyKeyNotice,
  LinkedDevicesList,
} from "@/components/runelite-link"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { legacyKeyUsage } from "@/server/api-keys"
import { getServerAuthSession } from "@/server/auth"
import { db } from "@/server/db"
import { listPluginAccountsForUser } from "@/server/plugin-accounts"
import { users } from "@/server/db/schema"
import {
  listDevicesForUser,
  lookupDeviceLinkForUser,
} from "@/server/device-link"

const PLUGIN_HUB_URL = "https://runelite.net/plugin-hub/show/bingoscape-companion"

interface RuneLitePageProps {
  searchParams: Promise<{ code?: string | string[] }>
}

/**
 * Connecting RuneLite: the steps, the code entry (prefilled from the link the
 * plugin opens), the approval screen and the linked clients. Legacy API keys
 * live under "Advanced".
 */
export default async function RuneLitePage({ searchParams }: RuneLitePageProps) {
  const session = await getServerAuthSession()
  if (!session?.user) redirect("/login")
  const userId = session.user.id

  const { code: rawCode } = await searchParams
  const code = typeof rawCode === "string" ? rawCode.trim() : ""

  const [lookup, devices, profile, accounts, legacy] = await Promise.all([
    code ? lookupDeviceLinkForUser(userId, code) : Promise.resolve(null),
    listDevicesForUser(userId),
    db.query.users.findFirst({
      where: eq(users.id, userId),
      columns: { runescapeName: true },
    }),
    listPluginAccountsForUser(userId),
    legacyKeyUsage(userId),
  ])

  const rateLimited = lookup === "rate_limited"
  const link = rateLimited ? null : lookup

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Connect RuneLite</h1>
        <p className="text-muted-foreground">
          Submit drops and see your boards in game with the BingoScape plugin.
        </p>
      </div>

      <LegacyKeyNotice
        usage={{
          activeKeys: legacy.activeKeys,
          lastUsedAt: legacy.lastUsedAt?.toISOString() ?? null,
        }}
      />

      {link ? (
        <DeviceLinkApproval
          link={{
            userCode: link.userCode,
            deviceName: link.deviceName,
            rsn: link.rsn,
            pluginVersion: link.pluginVersion,
          }}
          state={link.state}
          profileRsn={profile?.runescapeName ?? null}
        />
      ) : (
        <>
          <Card>
            <CardHeader>
              <CardTitle>How to connect</CardTitle>
            </CardHeader>
            <CardContent>
              <ol className="list-decimal space-y-1 pl-5 text-sm">
                <li>
                  Install the BingoScape plugin from the{" "}
                  <a
                    href={PLUGIN_HUB_URL}
                    target="_blank"
                    rel="noreferrer"
                    className="underline"
                  >
                    RuneLite Plugin Hub
                  </a>
                  .
                </li>
                <li>
                  Open the BingoScape panel in RuneLite and press &ldquo;Link
                  account&rdquo;. Your browser opens this page with the code.
                </li>
                <li>Check the code matches and approve.</li>
              </ol>
            </CardContent>
          </Card>
          <DeviceCodeForm
            defaultCode={code}
            error={
              rateLimited
                ? "Too many codes tried. Wait a few minutes, then try again."
                : code
                ? "This code was not found or has expired. Press “Link account” in RuneLite again for a new code."
                : null
            }
          />
        </>
      )}

      <LinkedDevicesList
        devices={devices.map((d) => ({
          ...d,
          lastUsedAt: d.lastUsedAt?.toISOString() ?? null,
          createdAt: d.createdAt.toISOString(),
          revokedAt: d.revokedAt?.toISOString() ?? null,
        }))}
      />

      <GameAccountsList
        accounts={accounts.map((a) => ({
          accountHash: a.accountHash,
          lastRsn: a.lastRsn,
          linked: a.linked,
          claimed: a.claimed,
          lastSeenAt: a.lastSeenAt.toISOString(),
        }))}
      />

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Advanced</CardTitle>
          <CardDescription>
            Older plugin versions connect with an API key pasted into the plugin
            settings.{" "}
            <Link href="/profile/api-keys" className="underline">
              Manage API keys
            </Link>
          </CardDescription>
        </CardHeader>
      </Card>
    </div>
  )
}
