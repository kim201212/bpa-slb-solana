import { ChildProcess, spawn } from "child_process";
import * as path from "path";

const ROOT = path.join(__dirname, "../..");

/** ts-node starts in a second or two. Past this the stub is not coming up. */
const START_TIMEOUT_MS = 30_000;

export interface StubProcess {
  url: string;
  stop(): void;
}

/**
 * Start the channel gateway stub in its own process. The CLI tests call the
 * verifier with `spawnSync`, which blocks this process, so a stub listening
 * here could not answer.
 */
export function spawnChannelStub(env: Record<string, string> = {}): Promise<StubProcess> {
  const child: ChildProcess = spawn(
    path.join(ROOT, "node_modules/.bin/ts-node"),
    ["-P", "tsconfig.json", "--transpile-only", "services/channel-stub/src/cli.ts"],
    { cwd: ROOT, env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"] },
  );
  return new Promise((resolve, reject) => {
    let out = "";
    let err = "";
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error(`channel stub did not start in ${START_TIMEOUT_MS} ms: ${err}`));
    }, START_TIMEOUT_MS);
    child.stderr?.on("data", (chunk: Buffer) => {
      err += chunk.toString("utf8");
    });
    child.stdout?.on("data", (chunk: Buffer) => {
      out += chunk.toString("utf8");
      const match = /channel-stub listening (\S+)/.exec(out);
      if (match !== null) {
        clearTimeout(timer);
        resolve({ url: match[1], stop: () => void child.kill("SIGTERM") });
      }
    });
    child.once("error", (cause) => {
      clearTimeout(timer);
      reject(cause);
    });
    child.once("exit", (code) => {
      clearTimeout(timer);
      reject(new Error(`channel stub exited ${code}: ${err}`));
    });
  });
}
