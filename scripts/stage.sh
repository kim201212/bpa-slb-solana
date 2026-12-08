#!/usr/bin/env bash
# Start the browser demo on a fresh local validator, in one command.
#
#   npm run stage                 build if needed, validator, page, browser
#   npm run stage -- --build      rebuild the program first
#   npm run stage -- --no-open    do not open the browser
#   npm run stage:spc             the same, with a real Solana Private Channels
#                                 gateway in Docker instead of the in-memory stub
#
# It does what docs/DEMO_RUNBOOK.md sections 2 and 3 do by hand:
# a fresh validator with the program loaded, then the page, then the browser.
# It builds first when target/deploy/slb_bond.so is missing, or with --build.
# Section 1 is the toolchain check. This script does not run it.
# Ctrl-C stops the validator and the page. The chain starts empty every run.
# With --spc it first runs `npm run spc -- up` (see scripts/spc-local.ts) and
# points the page at that gateway. Ctrl-C leaves the channel stack running, so
# the next run starts in seconds. `npm run spc -- down` stops and deletes it.
set -euo pipefail

PROGRAM_ID="DMgJzBPqsimHxXLYr81xqHfW2ikmesg7p5TUMfxmnHYo"
RPC_PORT=8899
WEB_PORT=5173
RPC_URL="http://127.0.0.1:${RPC_PORT}"
WEB_URL="http://127.0.0.1:${WEB_PORT}/"

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

SO="target/deploy/slb_bond.so"
PAYER="target/stage-payer.json"
LEDGER="target/stage-ledger"
LOG_DIR="target/stage-logs"

SPC_GATEWAY_URL="http://127.0.0.1:${SLB_SPC_GATEWAY_PORT:-38899}"
SPC_TOKEN_FILE="target/spc-local/operator.token"

build=0
open_browser=1
spc=0
for arg in "$@"; do
  case "$arg" in
    --build) build=1 ;;
    --no-open) open_browser=0 ;;
    --spc) spc=1 ;;
    -h | --help)
      sed -n '2,17p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'
      exit 0
      ;;
    *)
      echo "stage: unknown option ${arg}. Try --help." >&2
      exit 2
      ;;
  esac
done

say() { printf 'stage: %s\n' "$*"; }
fail() {
  printf 'stage: %s\n' "$*" >&2
  exit 1
}

need() {
  command -v "$1" >/dev/null 2>&1 || fail "$1 is not on PATH. $2"
}

port_busy() {
  # True when something already listens on 127.0.0.1:$1.
  (exec 3<>"/dev/tcp/127.0.0.1/$1") 2>/dev/null
}

wait_for() {
  # wait_for <seconds> <command...>
  local limit="$1" waited=0
  shift
  until "$@" >/dev/null 2>&1; do
    waited=$((waited + 1))
    if [ "$waited" -ge "$limit" ]; then
      return 1
    fi
    sleep 1
  done
}

# exec the command in a new session. The caller backgrounds it, so $! is the
# process group id. npm run dev is npm -> sh -c -> node (Vite); signaling
# only npm's child reparents Vite, which keeps port 5173.
run_detached() {
  if command -v setsid >/dev/null 2>&1; then
    exec setsid "$@"
  fi
  # macOS has no setsid. perl does, and exec keeps this pid.
  exec perl -e 'use POSIX qw(setsid); setsid(); exec @ARGV or die $!' -- "$@"
}

# shellcheck disable=SC2317 # called from cleanup, which the EXIT trap invokes
stop_group() {
  # Signal the whole group. Killing only the recorded pid stops sh and
  # reparents Vite, which keeps the page port.
  local pid="$1"
  case "$pid" in
    ''|*[!0-9]*|0|1) return 0 ;;
  esac
  kill -TERM -"$pid" 2>/dev/null || true
  for _ in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20; do
    kill -0 -"$pid" 2>/dev/null || return 0
    sleep 0.1
  done
  kill -KILL -"$pid" 2>/dev/null || true
}

need node "Install Node.js 22."
need npm "Install Node.js 22."
need curl "Install curl."
need solana-test-validator "Install Solana CLI 4.1.2 (see docs/TOOLCHAIN.md)."
need solana-keygen "Install Solana CLI 4.1.2 (see docs/TOOLCHAIN.md)."

if [ "$spc" = 1 ]; then
  need docker "Install Docker Desktop and start it."
  docker info >/dev/null 2>&1 || fail "the Docker daemon is not running. Start Docker Desktop, then run this again."
fi

if port_busy "$RPC_PORT"; then
  fail "port ${RPC_PORT} is in use. Stop the validator that is running there, then run this again."
fi
if port_busy "$WEB_PORT"; then
  fail "port ${WEB_PORT} is in use. Stop the dev server that is running there, then run this again."
fi

if [ ! -d node_modules ]; then
  say "installing root packages"
  npm ci --no-audit --no-fund
fi
if [ ! -d frontend/node_modules ]; then
  say "installing frontend packages"
  npm ci --prefix frontend --no-audit --no-fund
fi

if [ "$build" = 1 ] || [ ! -f "$SO" ]; then
  need anchor "Install Anchor CLI 1.2.2 (see docs/TOOLCHAIN.md)."
  # A Homebrew `rust` formula puts a plain cargo first on PATH. cargo-build-sbf
  # needs the rustup proxy, which understands `+toolchain`.
  if command -v brew >/dev/null 2>&1; then
    rustup_bin="$(brew --prefix rustup 2>/dev/null)/bin"
    if [ -x "${rustup_bin}/cargo" ]; then
      PATH="${rustup_bin}:${PATH}"
    fi
  fi
  say "building the program (anchor build --ignore-keys)"
  anchor build --ignore-keys
fi
[ -f "$SO" ] || fail "${SO} is missing after the build."

mkdir -p "$LOG_DIR"
# Throwaway payer for this validator only. --silent keeps the seed phrase off the terminal.
solana-keygen new --no-bip39-passphrase --force --silent --outfile "$PAYER" >/dev/null
mint="$(solana-keygen pubkey "$PAYER")"

validator_pid=""
web_pid=""
# shellcheck disable=SC2317 # EXIT trap is the only caller
cleanup() {
  trap - EXIT INT TERM
  stop_group "$web_pid"
  if [ -n "$validator_pid" ]; then kill "$validator_pid" 2>/dev/null || true; fi
  wait 2>/dev/null || true
  say "stopped"
}
trap cleanup EXIT
trap 'exit 130' INT TERM

say "starting a fresh validator on ${RPC_URL}"
solana-test-validator --reset --quiet \
  --bind-address 127.0.0.1 \
  --rpc-port "$RPC_PORT" \
  --ledger "$LEDGER" \
  --mint "$mint" \
  --bpf-program "$PROGRAM_ID" "$SO" \
  >"${LOG_DIR}/validator.log" 2>&1 &
validator_pid=$!

if ! wait_for 60 curl -fsS "${RPC_URL}/health"; then
  tail -n 20 "${LOG_DIR}/validator.log" >&2 || true
  fail "the validator did not answer on ${RPC_URL} within 60 seconds. Log: ${LOG_DIR}/validator.log"
fi
say "validator ready, program ${PROGRAM_ID}"

if [ "$spc" = 1 ]; then
  say "starting the private channel stack (the first run pulls about 1 GB)"
  npm run --silent spc -- up >"${LOG_DIR}/spc.log" 2>&1 || {
    tail -n 20 "${LOG_DIR}/spc.log" >&2 || true
    fail "the private channel stack did not start. Log: ${LOG_DIR}/spc.log"
  }
  [ -s "$SPC_TOKEN_FILE" ] || fail "${SPC_TOKEN_FILE} is missing after the channel stack started."
  # Vite reads this at start. The page then posts to the gateway, not to /channel.
  export VITE_CHANNEL_URL="$SPC_GATEWAY_URL"
  say "private channel gateway ready on ${SPC_GATEWAY_URL}"
fi

say "starting the page on ${WEB_URL}"
# --strictPort: fail instead of moving to another port the browser would not open.
run_detached npm run --prefix frontend dev -- --port "$WEB_PORT" --strictPort \
  >"${LOG_DIR}/frontend.log" 2>&1 &
web_pid=$!

if ! wait_for 60 curl -fsS -o /dev/null "$WEB_URL"; then
  tail -n 20 "${LOG_DIR}/frontend.log" >&2 || true
  fail "the page did not answer on ${WEB_URL} within 60 seconds. Log: ${LOG_DIR}/frontend.log"
fi

if [ "$open_browser" = 1 ]; then
  # On Linux, /usr/bin/open is xdg-open. With no display it exits non-zero,
  # and an unguarded call aborts the demo under set -e. Warn and keep going.
  opener=""
  if command -v open >/dev/null 2>&1; then
    opener=open
  elif command -v xdg-open >/dev/null 2>&1; then
    opener=xdg-open
  fi
  if [ -n "$opener" ] && ! "$opener" "$WEB_URL" >/dev/null 2>&1; then
    printf 'stage: could not open a browser for %s. The page is still running.\n' "$WEB_URL" >&2
  fi
fi

say "ready: ${WEB_URL}"
say "press 로컬 데모 시작 on the page. The quarter 12 report deadline is 20 seconds after 1~11분기 이자 지급 finishes."
if [ "$spc" = 1 ]; then
  say "the page uses the real gateway ${SPC_GATEWAY_URL}."
  say "채널에서 불러오기 needs the operator token in the token box. Copy it with:"
  if command -v pbcopy >/dev/null 2>&1; then
    say "  pbcopy < ${SPC_TOKEN_FILE}"
  else
    say "  cat ${SPC_TOKEN_FILE}"
  fi
  say "the token is good for 24 hours. The channel stack keeps running after Ctrl-C; stop it with: npm run spc -- down"
fi
say "Ctrl-C here stops the validator and the page."

# Stay up until either process exits or the user stops us.
while kill -0 "$validator_pid" 2>/dev/null && kill -0 "$web_pid" 2>/dev/null; do
  sleep 1
done
if ! kill -0 "$validator_pid" 2>/dev/null; then
  fail "the validator exited. Log: ${LOG_DIR}/validator.log"
fi
fail "the page server exited. Log: ${LOG_DIR}/frontend.log"
