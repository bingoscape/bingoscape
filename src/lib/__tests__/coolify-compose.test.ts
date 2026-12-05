/**
 * @jest-environment node
 */
import fs from "node:fs"
import path from "node:path"

import { parse } from "yaml"

/**
 * The guarantees the Coolify deployment relies on (#270). Coolify reads
 * docker-compose.coolify.yml from git for both environments, so these hold for
 * production and staging alike.
 */

interface ComposeService {
  image?: string
  restart?: string
  exclude_from_hc?: boolean
  depends_on?: Record<string, { condition?: string }>
  healthcheck?: { test?: string[] }
  environment?: Record<string, string>
  volumes?: { type?: string; source?: string; target?: string }[]
  ports?: unknown
}

const composeFile = path.resolve(
  __dirname,
  "../../../docker-compose.coolify.yml"
)
const compose = parse(fs.readFileSync(composeFile, "utf8")) as {
  services: Record<string, ComposeService>
}
const { migrate, app } = compose.services as {
  migrate: ComposeService
  app: ComposeService
}

describe("docker-compose.coolify.yml", () => {
  it("defines exactly the migrate and app services", () => {
    expect(Object.keys(compose.services).sort()).toEqual(["app", "migrate"])
  })

  it("starts the app only after the migrations succeeded", () => {
    expect(app.depends_on).toEqual({
      migrate: { condition: "service_completed_successfully" },
    })
  })

  it("runs the migrations once and leaves them out of the health check", () => {
    expect(migrate.restart).toBe("no")
    expect(migrate.exclude_from_hc).toBe(true)
  })

  it("selects both images with the same required IMAGE_TAG", () => {
    expect(app.image).toBe("ghcr.io/bingoscape/bingoscape:${IMAGE_TAG:?}")
    expect(migrate.image).toBe(
      "ghcr.io/bingoscape/bingoscape-migrator:${IMAGE_TAG:?}"
    )
  })

  it("health-checks the app on /api/uptime", () => {
    expect(app.healthcheck?.test?.join(" ")).toContain(
      "http://127.0.0.1:3000/api/uptime"
    )
  })

  it("publishes no host ports: the Coolify proxy routes the domain", () => {
    for (const service of Object.values(compose.services)) {
      expect(service.ports).toBeUndefined()
    }
  })

  it("bind-mounts uploads and the image cache from per-environment host directories", () => {
    expect(app.volumes).toEqual([
      {
        type: "bind",
        source: "${HOST_UPLOADS_DIR:-/data/bingoscape/unset/uploads}",
        target: "/app/public/uploads",
      },
      {
        type: "bind",
        source:
          "${HOST_OSRS_IMAGE_CACHE_DIR:-/data/bingoscape/unset/osrs-image-cache}",
        target: "/app/data/osrs-images",
      },
    ])
    expect(app.environment?.OSRS_IMAGE_CACHE_DIR).toBe("/app/data/osrs-images")
  })

  it("inlines no secret: every secret comes from a Coolify variable", () => {
    const secrets = [
      "DATABASE_URL",
      "NEXTAUTH_SECRET",
      "DISCORD_CLIENT_SECRET",
      "GITHUB_CLIENT_SECRET",
      "GOOGLE_CLIENT_SECRET",
      "CRON_SECRET",
      "NEXT_SERVER_ACTIONS_ENCRYPTION_KEY",
    ]
    for (const service of [migrate, app]) {
      for (const [key, value] of Object.entries(service.environment ?? {})) {
        if (secrets.includes(key))
          expect(value).toMatch(/^\$\{[A-Z_]+(:\?|:-)?\}$/)
      }
    }
    // The values the app cannot run without are required, not defaulted.
    expect(app.environment?.DATABASE_URL).toBe("${DATABASE_URL:?}")
    expect(migrate.environment?.DATABASE_URL).toBe("${DATABASE_URL:?}")
    expect(app.environment?.NEXTAUTH_SECRET).toBe("${NEXTAUTH_SECRET:?}")
    expect(app.environment?.CRON_SECRET).toBe("${CRON_SECRET:?}")
  })

  it("passes NOINDEX through, off unless the environment sets it", () => {
    expect(app.environment?.NOINDEX).toBe("${NOINDEX:-}")
  })

  it("passes ENV_BANNER through, no banner unless the environment sets it", () => {
    expect(app.environment?.ENV_BANNER).toBe("${ENV_BANNER:-}")
  })

  it("passes the reset guards to the migrator only, off unless the environment sets them", () => {
    expect(migrate.environment?.ALLOW_DB_RESET).toBe("${ALLOW_DB_RESET:-}")
    expect(migrate.environment?.RESET_DB).toBe("${RESET_DB:-}")
    expect(app.environment?.ALLOW_DB_RESET).toBeUndefined()
    expect(app.environment?.RESET_DB).toBeUndefined()
  })
})
