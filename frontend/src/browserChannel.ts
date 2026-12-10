import { ChannelStub } from "../../services/channel-stub/src/gateway";
import { ChannelClient } from "../../services/verifier/src/channel";

/**
 * One in-memory gateway for this tab. It is the same `ChannelStub` the Vite
 * dev server mounts at `/channel`, called directly because a static host has
 * no middleware. Closing the tab drops every disclosure. Auth is off, matching
 * the dev server: the token box stays empty.
 */
const stub = new ChannelStub();

export function browserChannelClient(token?: string): ChannelClient {
  return new ChannelClient("browser://channel-stub", token, async (_url, init) => {
    const reply = stub.handle(JSON.parse(init.body), init.headers.authorization);
    return {
      status: reply.status,
      text: async () => JSON.stringify(reply.body),
    };
  });
}
