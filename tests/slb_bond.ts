import * as anchor from "@anchor-lang/core";
import { Program } from "@anchor-lang/core";
import { SlbBond } from "../target/types/slb_bond";

describe("slb_bond", () => {
  anchor.setProvider(anchor.AnchorProvider.env());

  const program = anchor.workspace.slbBond as Program<SlbBond>;

  it("deploys the placeholder program on localnet", async () => {
    const signature = await program.methods.ping().rpc();
    if (signature.length === 0) {
      throw new Error("ping did not return a transaction signature");
    }
  });
});
