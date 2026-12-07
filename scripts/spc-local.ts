// A real Solana Private Channels gateway on this machine, for the disclosure.
//
//   npm run spc -- up       clone v1.0.0, start the stack, make the two tokens
//   npm run spc -- status   is the gateway answering
//   npm run spc -- down     stop it and delete its volumes
//
// It starts the smallest stack that serves the disclosure with auth on:
// two Postgres, the write node, the read node, the gateway, and the auth
// service. No validator, indexer, operator, or monitoring. The channel runs a
// memo-only transaction without any L1, so nothing here reaches a cluster.
//
// Every secret is random and made on `up`: database passwords, the token
// signing key, and the two login passwords. They live under target/spc-local
// (git-ignored, mode 600) and are never printed. `down` deletes them.
// Tokens last 24 hours. `up` again writes fresh ones.
//
// Needs Docker with compose 2.24 or later. The app image is linux/amd64.

import { spawnSync } from "child_process";
import { createHash, randomBytes } from "crypto";
import * as fs from "fs";
import * as path from "path";
import { Keypair } from "@solana/web3.js";
import { base58Encode } from "../services/verifier/src/channel";

const ROOT = path.join(__dirname, "..");
const HOME = path.join(ROOT, "target", "spc-local");
const REPO = path.join(HOME, "repo");
const ENV_FILE = path.join(HOME, "stack.env");
const USERS_FILE = path.join(HOME, "users.json");
const OVERRIDE = path.join(ROOT, "scripts", "spc-local", "compose.override.yml");
/**
 * One compose project per checkout. The secrets live in this checkout, so a
 * project shared by two checkouts would have one of them delete the other's
 * volumes on its first `up`.
 */
const PROJECT = `slb-spc-${createHash("sha256").update(fs.realpathSync(ROOT)).digest("hex").slice(0, 8)}`;
/** Upstream fixes the container names, so only one checkout's stack runs at a time. */
const CONTAINER_PREFIX = "private-channel-";

const UPSTREAM = "https://github.com/solana-foundation/solana-private-channels";
const TAG = "v1.0.0";
/** The commit the v1.0.0 tag names. `up` refuses a checkout that is anything else. */
const COMMIT = "d1953d0";

const GATEWAY_PORT = Number(process.env.SLB_SPC_GATEWAY_PORT ?? "38899");
const AUTH_PORT = Number(process.env.SLB_SPC_AUTH_PORT ?? "38903");
export const GATEWAY_URL = `http://127.0.0.1:${GATEWAY_PORT}`;
const AUTH_URL = `http://127.0.0.1:${AUTH_PORT}`;
export const OPERATOR_TOKEN_FILE = path.join(HOME, "operator.token");
export const USER_TOKEN_FILE = path.join(HOME, "user.token");

const SERVICES = [
  "postgres-primary",
  "postgres-replica",
  "write-node",
  "read-node",
  "gateway",
  "auth",
];

class SpcFailure extends Error {}

function log(line: string): void {
  process.stdout.write(`spc: ${line}\n`);
}

function run(
  command: string,
  args: string[],
  options: { cwd?: string; quiet?: boolean } = {},
): { status: number; stdout: string; stderr: string } {
  const result = spawnSync(command, args, {
    cwd: options.cwd ?? ROOT,
    encoding: "utf8",
    stdio: options.quiet === true ? ["ignore", "pipe", "pipe"] : ["ignore", "inherit", "inherit"],
    maxBuffer: 64 * 1024 * 1024,
  });
  if (result.error !== undefined) {
    throw new SpcFailure(`cannot run ${command}: ${result.error.message}`);
  }
  return { status: result.status ?? 1, stdout: result.stdout ?? "", stderr: result.stderr ?? "" };
}

function must(command: string, args: string[], options: { cwd?: string; quiet?: boolean } = {}): string {
  const result = run(command, args, options);
  if (result.status !== 0) {
    throw new SpcFailure(`${command} ${args.slice(0, 4).join(" ")} … exited ${result.status}\n${result.stderr}`.trim());
  }
  return result.stdout;
}

function compose(args: string[]): string[] {
  return [
    "compose",
    "-p",
    PROJECT,
    "-f",
    path.join(REPO, "docker-compose.yml"),
    "-f",
    OVERRIDE,
    "--env-file",
    path.join(REPO, "versions.env"),
    "--env-file",
    path.join(REPO, ".env.local"),
    "--env-file",
    ENV_FILE,
    "--profile",
    "auth",
    ...args,
  ];
}

function writeSecret(file: string, text: string): void {
  fs.writeFileSync(file, text, { mode: 0o600 });
  fs.chmodSync(file, 0o600);
}

function secret(): string {
  return randomBytes(24).toString("hex");
}

function atPinnedCommit(): boolean {
  // Without its own .git, `git -C` would answer for the repository around it.
  if (!fs.existsSync(path.join(REPO, ".git")) || !fs.existsSync(path.join(REPO, "docker-compose.yml"))) {
    return false;
  }
  const head = run("git", ["-C", REPO, "rev-parse", "HEAD"], { quiet: true });
  return head.status === 0 && head.stdout.trim().startsWith(COMMIT);
}

function checkout(): void {
  if (atPinnedCommit()) {
    return;
  }
  // Missing, an interrupted clone, or another commit. The directory is this
  // script's own clone, so replace it.
  fs.rmSync(REPO, { recursive: true, force: true });
  fs.mkdirSync(HOME, { recursive: true });
  log(`cloning ${UPSTREAM} at ${TAG}`);
  must("git", ["clone", "--quiet", "--depth", "1", "--branch", TAG, UPSTREAM, REPO]);
  if (!atPinnedCommit()) {
    throw new SpcFailure(`${UPSTREAM} ${TAG} is not at ${COMMIT}. Check the tag before changing COMMIT in scripts/spc-local.ts.`);
  }
}

/** Refuse to start while another checkout's stack holds the container names and the ports. */
function refuseForeignStack(): void {
  const listed = must(
    "docker",
    ["ps", "-a", "--filter", `name=^${CONTAINER_PREFIX}`, "--format", '{{.Label "com.docker.compose.project"}}'],
    { quiet: true },
  );
  const foreign = [...new Set(listed.split("\n").map((line) => line.trim()))].filter(
    (project) => project !== "" && project !== PROJECT,
  );
  if (foreign.length > 0) {
    const name = foreign[0];
    throw new SpcFailure(
      `another checkout's channel stack is here (compose project ${name}). ` +
        `Stop it there with \`npm run spc -- down\`, or from anywhere with \`docker compose -p ${name} down -v\`, then try again.`,
    );
  }
}

/** Random secrets for this stack. Kept across `up` runs: Postgres only sets passwords on first start. */
function ensureEnv(): boolean {
  if (fs.existsSync(ENV_FILE)) {
    return false;
  }
  const jwt = Keypair.generate();
  const lines = [
    `SLB_SPC_TAG=${TAG}`,
    `SLB_SPC_GATEWAY_PORT=${GATEWAY_PORT}`,
    `SLB_SPC_AUTH_PORT=${AUTH_PORT}`,
    `POSTGRES_PASSWORD=${secret()}`,
    `POSTGRES_REPLICATION_PASSWORD=${secret()}`,
    `POSTGRES_RUNTIME_PASSWORD=${secret()}`,
    `POSTGRES_AUTH_RUNTIME_PASSWORD=${secret()}`,
    `POSTGRES_AUTH_OWNER_PASSWORD=${secret()}`,
    `POSTGRES_GATEWAY_PASSWORD=${secret()}`,
    `POSTGRES_MONITORING_PASSWORD=${secret()}`,
    // Tokens are EdDSA. The signing key is a 64-byte keypair in base58.
    `JWT_SIGNING_KEY=${base58Encode(jwt.secretKey)}`,
    `JWT_PUBLIC_KEY=${jwt.publicKey.toBase58()}`,
    "GATEWAY_REQUIRE_JWT=1",
    // Written into channel mints. The disclosure makes none; the node still needs a key here.
    `PRIVATE_CHANNEL_PERMANENT_DELEGATE=${Keypair.generate().publicKey.toBase58()}`,
    // Upstream defaults are sized for a server.
    "PRIVATE_CHANNEL_PG_SHARED_BUFFERS=256MB",
    "PRIVATE_CHANNEL_PG_MAX_WAL_SIZE=1GB",
    "PRIVATE_CHANNEL_SIGVERIFY_WORKERS=2",
    "PRIVATE_CHANNEL_MAX_SVM_WORKERS=2",
    "PRIVATE_CHANNEL_SIGVERIFY_QUEUE_SIZE=10000",
    "PRIVATE_CHANNEL_WRITE_MAX_CONNECTIONS=1000",
    "PRIVATE_CHANNEL_READ_MAX_CONNECTIONS=1000",
    "",
  ];
  writeSecret(ENV_FILE, lines.join("\n"));
  return true;
}

async function waitFor(url: string, what: string, seconds: number): Promise<void> {
  const deadline = Date.now() + seconds * 1000;
  for (;;) {
    try {
      const response = await fetch(url);
      if (response.status === 200) {
        return;
      }
    } catch {
      // Not listening yet.
    }
    if (Date.now() > deadline) {
      throw new SpcFailure(`${what} did not answer at ${url} in ${seconds} s. See \`docker logs private-channel-${what}\`.`);
    }
    await new Promise((resolve) => setTimeout(resolve, 2000));
  }
}

interface LocalUser {
  username: string;
  password: string;
  id?: string;
}

async function authPost(route: string, body: unknown): Promise<{ status: number; json: Record<string, unknown> }> {
  const response = await fetch(`${AUTH_URL}${route}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const text = await response.text();
  let json: Record<string, unknown> = {};
  try {
    json = JSON.parse(text) as Record<string, unknown>;
  } catch {
    json = {};
  }
  return { status: response.status, json };
}

async function login(user: LocalUser): Promise<string> {
  const answer = await authPost("/auth/login", { username: user.username, password: user.password });
  if (answer.status !== 200 || typeof answer.json.token !== "string") {
    throw new SpcFailure(`login as ${user.username} failed: HTTP ${answer.status} ${String(answer.json.error ?? "")}`);
  }
  return answer.json.token;
}

/**
 * Two local logins on the stack's own auth service: one promoted to
 * `operator` (the only role that may call getTransaction) and one left as
 * `user`. The gateway checks an operator claim against the users table, so
 * the promotion goes through the project's `auth-admin` tool.
 */
async function ensureTokens(): Promise<void> {
  let users: { operator: LocalUser; user: LocalUser };
  if (fs.existsSync(USERS_FILE)) {
    users = JSON.parse(fs.readFileSync(USERS_FILE, "utf8")) as typeof users;
  } else {
    const tag = randomBytes(4).toString("hex");
    users = {
      operator: { username: `slb-auditor-${tag}`, password: secret() },
      user: { username: `slb-reader-${tag}`, password: secret() },
    };
    for (const who of [users.operator, users.user]) {
      const answer = await authPost("/auth/register", { username: who.username, password: who.password });
      if (answer.status < 200 || answer.status >= 300 || typeof answer.json.id !== "string") {
        throw new SpcFailure(`register ${who.username} failed: HTTP ${answer.status} ${String(answer.json.error ?? "")}`);
      }
      who.id = answer.json.id;
    }
    log(`promoting ${users.operator.username} to operator`);
    must(
      "docker",
      compose([
        "run",
        "--rm",
        "--no-deps",
        "-e",
        "AUTH_ADMIN_ACTOR=slb-spc-local",
        "auth-migrate",
        "/usr/local/bin/auth-admin",
        "set-role",
        "--user-id",
        String(users.operator.id),
        "--role",
        "operator",
        "--yes",
      ]),
      { quiet: true },
    );
    // Kept only once the promotion is in. A later `up` trusts this file and
    // does not promote again, so a failed promotion must leave none behind.
    writeSecret(USERS_FILE, JSON.stringify(users));
  }
  // The role is read at login, so the operator logs in after the promotion.
  writeSecret(OPERATOR_TOKEN_FILE, await login(users.operator));
  writeSecret(USER_TOKEN_FILE, await login(users.user));
}

async function up(): Promise<void> {
  must("docker", ["info", "--format", "{{.ServerVersion}}"], { quiet: true });
  checkout();
  refuseForeignStack();
  if (ensureEnv()) {
    // New passwords cannot open volumes an earlier run of this checkout made.
    // Start from none.
    fs.rmSync(USERS_FILE, { force: true });
    must("docker", compose(["down", "-v", "--remove-orphans"]), { quiet: true });
  }
  log(`starting ${SERVICES.join(", ")} (image ${TAG}, first pull is about 1 GB)`);
  must("docker", compose(["up", "-d", "--no-build", ...SERVICES]));
  await waitFor(`${GATEWAY_URL}/health`, "gateway", 300);
  await waitFor(`${AUTH_URL}/health`, "auth", 120);
  await ensureTokens();
  log(`gateway ${GATEWAY_URL}`);
  log(`operator token ${path.relative(ROOT, OPERATOR_TOKEN_FILE)}`);
  log(`user token     ${path.relative(ROOT, USER_TOKEN_FILE)}`);
  log("use it:");
  log(`  export SLB_CHANNEL_URL=${GATEWAY_URL}`);
  log(`  export SLB_CHANNEL_TOKEN="$(cat ${path.relative(ROOT, OPERATOR_TOKEN_FILE)})"`);
}

async function status(): Promise<void> {
  try {
    const response = await fetch(`${GATEWAY_URL}/health`);
    log(`gateway ${GATEWAY_URL} answered HTTP ${response.status}`);
  } catch {
    log(`gateway ${GATEWAY_URL} is not answering`);
    process.exitCode = 1;
  }
}

function down(): void {
  if (fs.existsSync(path.join(REPO, "docker-compose.yml")) && fs.existsSync(ENV_FILE)) {
    must("docker", compose(["down", "-v", "--remove-orphans"]));
  }
  // The secrets go with the volumes they opened.
  for (const file of [ENV_FILE, USERS_FILE, OPERATOR_TOKEN_FILE, USER_TOKEN_FILE]) {
    fs.rmSync(file, { force: true });
  }
  log("stopped, volumes and secrets deleted");
}

async function main(): Promise<void> {
  const command = process.argv[2];
  if (command === "up") {
    await up();
  } else if (command === "status") {
    await status();
  } else if (command === "down") {
    down();
  } else {
    throw new SpcFailure("usage: npm run spc -- up | status | down");
  }
}

if (require.main === module) {
  main().catch((err: unknown) => {
    process.stderr.write(`spc: ${err instanceof Error ? err.message : String(err)}\n`);
    process.exit(1);
  });
}
