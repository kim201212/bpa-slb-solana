import { assert } from "chai";
import { Keypair } from "@solana/web3.js";
import { ChannelStub } from "../services/channel-stub/src/gateway";
import {
  ChannelClient,
  fetchDisclosure,
  postDisclosure,
  type FetchLike,
} from "../services/verifier/src/channel";
import { parseSalt } from "../services/verifier/src/commitment";

/**
 * The static page calls `ChannelStub.handle` from `ChannelClient` with no HTTP
 * server. This is that adapter, without Vite.
 */
function inBrowserClient(): ChannelClient {
  const stub = new ChannelStub();
  const fetchImpl: FetchLike = async (_url, init) => {
    const reply = stub.handle(JSON.parse(init.body), init.headers.authorization);
    return {
      status: reply.status,
      text: async () => JSON.stringify(reply.body),
    };
  };
  return new ChannelClient("browser://channel-stub", undefined, fetchImpl);
}

describe("in-browser channel stub", () => {
  it("posts a disclosure and reads it back without a server", async () => {
    const client = inBrowserClient();
    const verifier = Keypair.generate();
    const bond = Keypair.generate().publicKey;
    const posted = await postDisclosure({
      client,
      verifier,
      disclosure: {
        bond: bond.toBase58(),
        periodIndex: 11,
        document: { schema: "busan-port-bunkering-supply/v1", note: "stand-in" },
        salt: parseSalt("a5".repeat(32)),
      },
    });
    const fetched = await fetchDisclosure(client, posted.signature);
    assert.equal(fetched.signer.toBase58(), verifier.publicKey.toBase58());
    assert.equal(fetched.disclosure.periodIndex, 11);
    assert.equal(fetched.memo, posted.memo);
  });
});
