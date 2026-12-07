// Start the in-memory channel gateway stub. A FAKE: see gateway.ts.
//
//   npm run channel-stub -- [--port <n>]
//
// With CHANNEL_STUB_OPERATOR_TOKEN set, `getTransaction` needs that bearer
// token. CHANNEL_STUB_USER_TOKEN, when set, is a second token with the `user`
// role, which the stub refuses on `getTransaction` as the gateway does.

import { StubRole } from "./gateway";
import { startChannelStub } from "./server";

async function main(argv: string[]): Promise<void> {
  let port = 0;
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--port" && /^[0-9]+$/.test(argv[i + 1] ?? "")) {
      port = Number(argv[i + 1]);
      i += 1;
      continue;
    }
    throw new Error("usage: channel-stub [--port <n>]");
  }
  const tokens: Record<string, StubRole> = {};
  const operator = process.env.CHANNEL_STUB_OPERATOR_TOKEN;
  const user = process.env.CHANNEL_STUB_USER_TOKEN;
  if (operator !== undefined && operator !== "") {
    tokens[operator] = "operator";
  }
  if (user !== undefined && user !== "") {
    tokens[user] = "user";
  }
  const auth = Object.keys(tokens).length > 0;
  const running = await startChannelStub({ port, tokens: auth ? tokens : undefined });
  // Callers wait for this line.
  process.stdout.write(`channel-stub listening ${running.url} auth=${auth ? "on" : "off"}\n`);
  const stop = () => {
    void running.close().then(() => process.exit(0));
  };
  process.on("SIGTERM", stop);
  process.on("SIGINT", stop);
}

main(process.argv.slice(2)).catch((err: unknown) => {
  process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});
