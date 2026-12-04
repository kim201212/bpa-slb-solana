#!/usr/bin/env bash
# Start the browser demo on a fresh local validator, in one command.
#
#   npm run stage                 build if needed, validator, page, browser
#   npm run stage -- --build      rebuild the program first
#   npm run stage -- --no-open    do not open the browser
#
# It does what docs/DEMO_RUNBOOK.md sections 1 to 3 do by hand:
#   1. `anchor build --ignore-keys`, when target/deploy/slb_bond.so is missing
#   2. `solana-test-validator --reset` with the program loaded at its declared id
#   3. the Vite dev server in frontend/
# Ctrl-C stops the validator and the page. The chain starts empty every run.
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

build=0
open_browser=1
for arg in "$@"; do
  case "$arg" in
    --build) build=1 ;;
    --no-open) open_browser=0 ;;
    -h | --help)
      sed -n '2,12p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'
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
  # wait_for <label> <seconds> <command...>
  local label="$1" limit="$2" waited=0
  shift 2
  until "$@" >/dev/null 2>&1; do
    waited=$((waited + 1))
    if [ "$waited" -ge "$limit" ]; then
      return 1
    fi
    sleep 1
  done
}

need node "Install Node.js 22."
need npm "Install Node.js 22."
need curl "Install curl."
need solana-test-validator "Install Solana CLI 4.1.2 (see docs/TOOLCHAIN.md)."
need solana-keygen "Install Solana CLI 4.1.2 (see docs/TOOLCHAIN.md)."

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
cleanup() {
  trap - EXIT INT TERM
  if [ -n "$web_pid" ]; then
    # npm starts Vite as a child. Stop the child too, or it keeps the port.
    pkill -P "$web_pid" 2>/dev/null || true
    kill "$web_pid" 2>/dev/null || true
  fi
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

if ! wait_for validator 60 curl -fsS "${RPC_URL}/health"; then
  tail -n 20 "${LOG_DIR}/validator.log" >&2 || true
  fail "the validator did not answer on ${RPC_URL} within 60 seconds. Log: ${LOG_DIR}/validator.log"
fi
say "validator ready, program ${PROGRAM_ID}"

say "starting the page on ${WEB_URL}"
# --strictPort: fail instead of moving to another port the browser would not open.
npm run --prefix frontend dev -- --port "$WEB_PORT" --strictPort \
  >"${LOG_DIR}/frontend.log" 2>&1 &
web_pid=$!

if ! wait_for page 60 curl -fsS -o /dev/null "$WEB_URL"; then
  tail -n 20 "${LOG_DIR}/frontend.log" >&2 || true
  fail "the page did not answer on ${WEB_URL} within 60 seconds. Log: ${LOG_DIR}/frontend.log"
fi

if [ "$open_browser" = 1 ]; then
  if command -v open >/dev/null 2>&1; then
    open "$WEB_URL"
  elif command -v xdg-open >/dev/null 2>&1; then
    xdg-open "$WEB_URL" >/dev/null 2>&1 || true
  fi
fi

say "ready: ${WEB_URL}"
say "press Start local demo on the page. The first report deadline is 40 seconds after that click."
say "Ctrl-C here stops the validator and the page."

# Stay up until either process exits or the user stops us.
while kill -0 "$validator_pid" 2>/dev/null && kill -0 "$web_pid" 2>/dev/null; do
  sleep 1
done
if ! kill -0 "$validator_pid" 2>/dev/null; then
  fail "the validator exited. Log: ${LOG_DIR}/validator.log"
fi
fail "the page server exited. Log: ${LOG_DIR}/frontend.log"
