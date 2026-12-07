// HTTP wrapper around the in-memory channel gateway stub. A FAKE: see gateway.ts.

import * as http from "http";
import { ChannelStub, StubOptions } from "./gateway";

/** The real gateway caps a request body at 64 KB. */
const MAX_BODY_BYTES = 64 * 1024;

/** Answer one HTTP request with the stub. The Vite dev server mounts this too. */
export function serveStub(
  stub: ChannelStub,
  request: http.IncomingMessage,
  response: http.ServerResponse,
): void {
  if (request.method !== "POST") {
    response.writeHead(405).end();
    return;
  }
  const chunks: Buffer[] = [];
  let size = 0;
  request.on("data", (chunk: Buffer) => {
    size += chunk.length;
    if (size <= MAX_BODY_BYTES) {
      chunks.push(chunk);
    }
  });
  request.on("end", () => {
    if (size > MAX_BODY_BYTES) {
      response.writeHead(413).end();
      return;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    } catch {
      response.writeHead(400).end();
      return;
    }
    const reply = stub.handle(parsed, request.headers.authorization);
    response.writeHead(reply.status, { "content-type": "application/json" });
    response.end(JSON.stringify(reply.body));
  });
}

export interface RunningStub {
  url: string;
  stub: ChannelStub;
  close(): Promise<void>;
}

/** Listen on 127.0.0.1. Port 0 picks a free port. */
export function startChannelStub(
  options: StubOptions & { port?: number } = {},
): Promise<RunningStub> {
  const stub = new ChannelStub(options);
  const server = http.createServer((request, response) => serveStub(stub, request, response));
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(options.port ?? 0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address !== null ? address.port : 0;
      resolve({
        url: `http://127.0.0.1:${port}`,
        stub,
        close: () =>
          new Promise<void>((done) => {
            server.close(() => done());
          }),
      });
    });
  });
}
