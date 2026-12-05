#!/usr/bin/env bash
# =============================================================================
# Deploy one Bingoscape environment on Coolify (#270)
# =============================================================================
# Run by the CI staging deploy and the manual production deploy workflow.
#
# Flow:
#   1. optional: take a database backup now and wait until it succeeded
#   2. set IMAGE_TAG (and any COOLIFY_SET_ENVS) on the Coolify resource
#   3. start a deployment and wait until it finished
# With COOLIFY_ONLY_SET_ENVS=1 it only sets COOLIFY_SET_ENVS and stops: no
# IMAGE_TAG, no backup, no deployment (the test deploy uses it to put
# RESET_DB back to 0 afterwards).
# Coolify runs `migrate` before `app` (docker-compose.coolify.yml); a failed
# migration or an unhealthy app fails the deployment, and this script fails
# with it. Coolify has already removed the old app by then (compose resources
# get no rolling update): recover by deploying the previous tag.
#
# Environment:
#   COOLIFY_URL         required  e.g. https://coolify.bingoscape.org
#   COOLIFY_TOKEN       required  API token with the read, write and deploy permissions
#   COOLIFY_APP_UUID    required  UUID of the environment's compose resource
#   IMAGE_TAG           required  sha-<short> or a release tag (never main/latest);
#                                 not used with COOLIFY_ONLY_SET_ENVS=1
#   COOLIFY_DB_UUID     optional  with COOLIFY_BACKUP_UUID: back up before deploying
#   COOLIFY_BACKUP_UUID optional  UUID of the database's scheduled backup
#   DEPLOY_TIMEOUT      optional  seconds, default 900
#   BACKUP_TIMEOUT      optional  seconds, default 900
#   COOLIFY_SET_ENVS    optional  more variables to set on the resource before
#                                 deploying, space separated KEY=VALUE pairs
#                                 (e.g. "RESET_DB=1" for the test environment).
#                                 IMAGE_TAG is reserved: use IMAGE_TAG itself
#   COOLIFY_ONLY_SET_ENVS optional 1: only set COOLIFY_SET_ENVS, do not deploy
# =============================================================================
set -euo pipefail

: "${COOLIFY_URL:?}" "${COOLIFY_TOKEN:?}" "${COOLIFY_APP_UUID:?}"
ONLY_SET_ENVS="${COOLIFY_ONLY_SET_ENVS:-0}"
[ "$ONLY_SET_ENVS" = 1 ] || : "${IMAGE_TAG:?}"
DEPLOY_TIMEOUT="${DEPLOY_TIMEOUT:-900}"
BACKUP_TIMEOUT="${BACKUP_TIMEOUT:-900}"
API="${COOLIFY_URL%/}/api/v1"
POLL_SECONDS=5
TOKEN_HINT="Coolify refused the token: it needs the read, write and deploy permissions."

log() { printf '[coolify-deploy %s] %s\n' "$(date -u +%H:%M:%S)" "$*" >&2; }
die() { log "ERROR: $*"; exit 1; }

# Coolify only pulls an image it does not have, so a moving tag would keep
# running the old image.
if [ "$ONLY_SET_ENVS" != 1 ]; then
    if [[ ! "$IMAGE_TAG" =~ ^[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}$ ]]; then
        die "Invalid IMAGE_TAG. Allowed: letters, digits, '_', '.', '-' (max 128 chars)."
    fi
    case "$IMAGE_TAG" in
        main | latest) die "IMAGE_TAG must be immutable (sha-<short> or a release tag), not '$IMAGE_TAG'." ;;
    esac
fi
read -r -a SET_ENVS <<< "${COOLIFY_SET_ENVS:-}"
# ${a[@]+"${a[@]}"}: bash before 4.4 (macOS) treats an empty array as unset
# under `set -u`.
for pair in ${SET_ENVS[@]+"${SET_ENVS[@]}"}; do
    [[ "$pair" =~ ^[A-Z][A-Z0-9_]*=[A-Za-z0-9_.-]*$ ]] ||
        die "Invalid COOLIFY_SET_ENVS entry '$pair'. Allowed: KEY=VALUE, KEY in upper case, VALUE of letters, digits, '_', '.', '-'."
    # IMAGE_TAG goes through its own check above (immutable tags only).
    [[ "$pair" != IMAGE_TAG=* ]] || die "COOLIFY_SET_ENVS must not set IMAGE_TAG; use IMAGE_TAG."
done
if [ "$ONLY_SET_ENVS" = 1 ] && [ -z "${SET_ENVS[0]:-}" ]; then
    die "COOLIFY_ONLY_SET_ENVS=1 needs COOLIFY_SET_ENVS."
fi

# The token goes to curl through a private header file, never the command line
# (where other processes could read it).
HEADERS="$(umask 077 && mktemp)"
trap 'rm -f "$HEADERS"' EXIT
printf 'Authorization: Bearer %s\nAccept: application/json\n' "$COOLIFY_TOKEN" > "$HEADERS"

# api METHOD PATH [JSON]: prints the response body. Fails on a non-2xx answer:
# 2 for 401/403 (wrong token or missing permission, retrying cannot help), else 1.
api() {
    local method="$1" path="$2" body="${3:-}" out code
    out="$(mktemp)"
    local args=(-sS -o "$out" -w '%{http_code}' -X "$method" -H @"$HEADERS")
    if [ -n "$body" ]; then
        args+=(-H 'Content-Type: application/json' --data-binary "$body")
    fi
    code="$(curl "${args[@]}" "$API$path")" || { rm -f "$out"; die "$method $path: request failed"; }
    if [[ "$code" != 2* ]]; then
        log "$method $path answered $code: $(head -c 500 "$out")"
        rm -f "$out"
        [[ "$code" == 401 || "$code" == 403 ]] && return 2
        return 1
    fi
    cat "$out"
    rm -f "$out"
}

backup_now() {
    local path="/databases/$COOLIFY_DB_UUID/backups/$COOLIFY_BACKUP_UUID"
    local before deadline latest status
    before="$(api GET "$path/executions" | jq -r '[.executions[].uuid] | join(" ")')" ||
        { [ $? -eq 2 ] && die "$TOKEN_HINT"; die "Could not read the backups"; }
    log "Starting a database backup"
    api PATCH "$path" '{"backup_now":true}' > /dev/null || die "Could not start the backup"

    deadline=$((SECONDS + BACKUP_TIMEOUT))
    while [ "$SECONDS" -lt "$deadline" ]; do
        sleep "$POLL_SECONDS"
        # The newest execution that was not there before this deploy.
        latest="$(api GET "$path/executions" | jq -c --arg before "$before" \
            '[.executions[] | select(.uuid as $u | ($before | split(" ") | index($u)) | not)] | sort_by(.created_at) | last // empty')" || { [ $? -eq 2 ] && die "$TOKEN_HINT"; continue; }
        [ -n "$latest" ] || continue
        status="$(jq -r '.status' <<< "$latest")"
        case "$status" in
            success) log "Backup done ($(jq -r '.filename' <<< "$latest"))"; return 0 ;;
            failed) die "The backup failed; not deploying." ;;
        esac
    done
    die "The backup did not finish within ${BACKUP_TIMEOUT}s; not deploying."
}

if [ "$ONLY_SET_ENVS" != 1 ] && { [ -n "${COOLIFY_DB_UUID:-}" ] || [ -n "${COOLIFY_BACKUP_UUID:-}" ]; }; then
    : "${COOLIFY_DB_UUID:?set both COOLIFY_DB_UUID and COOLIFY_BACKUP_UUID}" "${COOLIFY_BACKUP_UUID:?set both COOLIFY_DB_UUID and COOLIFY_BACKUP_UUID}"
    backup_now
fi

set_env() {
    log "Setting $1=$2"
    api PATCH "/applications/$COOLIFY_APP_UUID/envs" \
        "$(jq -cn --arg k "$1" --arg v "$2" '{key: $k, value: $v}')" > /dev/null ||
        die "Could not set $1"
}

if [ "$ONLY_SET_ENVS" = 1 ]; then
    for pair in ${SET_ENVS[@]+"${SET_ENVS[@]}"}; do
        set_env "${pair%%=*}" "${pair#*=}"
    done
    log "Variables set; not deploying (COOLIFY_ONLY_SET_ENVS=1)"
    exit 0
fi

set_env IMAGE_TAG "$IMAGE_TAG"
for pair in ${SET_ENVS[@]+"${SET_ENVS[@]}"}; do
    set_env "${pair%%=*}" "${pair#*=}"
done

log "Starting the deployment"
deployment="$(api POST "/deploy?uuid=$COOLIFY_APP_UUID" | jq -r '.deployments[0].deployment_uuid // empty')" ||
    die "Could not start the deployment"
[ -n "$deployment" ] || die "Coolify did not return a deployment"
log "Deployment $deployment"

deadline=$((SECONDS + DEPLOY_TIMEOUT))
while [ "$SECONDS" -lt "$deadline" ]; do
    sleep "$POLL_SECONDS"
    status="$(api GET "/deployments/$deployment" | jq -r '.status')" || { [ $? -eq 2 ] && die "$TOKEN_HINT"; continue; }
    case "$status" in
        finished) log "Deployed $IMAGE_TAG"; exit 0 ;;
        failed | cancelled-by-user | skipped) die "Deployment ended with status '$status'; see the Coolify deployment log." ;;
    esac
done
die "The deployment did not finish within ${DEPLOY_TIMEOUT}s; see the Coolify deployment log."
