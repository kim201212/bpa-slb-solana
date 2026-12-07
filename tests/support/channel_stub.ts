import { ChildProcess, spawn } from "child_process";
import * as path from "path";

const ROOT = path.join(__dirname, "../..");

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
    child.stderr?.on("data", (chunk: Buffer) => {
      err += chunk.toString("utf8");
    });
    child.stdout?.on("data", (chunk: Buffer) => {
      out += chunk.toString("utf8");
      const match = /channel-stub listening (\S+)/.exec(out);
      if (match !== null) {
        resolve({ url: match[1], stop: () => void child.kill("SIGTERM") });
      }
    });
    child.once("error", reject);
    child.once("exit", (code) => reject(new Error(`channel stub exited ${code}: ${err}`)));
  });
}
