//! Placeholder program so the workspace builds and `anchor test` can deploy it.
//!
//! `ping` is not part of the bond. Issues 2.1 and 2.2 replace it with
//! `initialize_bond` and the Token-2022 mint. This crate stays on Anchor's
//! default `solana-v3` feature set.

use anchor_lang::prelude::*;

declare_id!("6ZKhigkzAnaLgBsZmqmheDRurTXL3MHw3wgG2ZvKjkw5");

#[program]
pub mod slb_bond {
    use super::*;

    pub fn ping(_ctx: Context<Ping>) -> Result<()> {
        Ok(())
    }
}

#[derive(Accounts)]
pub struct Ping {}
