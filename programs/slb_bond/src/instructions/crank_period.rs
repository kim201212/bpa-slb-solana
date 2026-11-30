//! Account constraints for `crank_period`.
//!
//! Issue 3 pins the kpi PDA. Issue 4 is the rate update: `Clock::get()`, the
//! met/missed comparison, and the `UpdateRate` CPI. Until then this handler
//! only checks that a non-empty account at the PDA deserializes as `KpiReport`,
//! then returns [`crate::error::SlbBondError::CrankNotImplemented`].

use anchor_lang::prelude::*;

use crate::error::SlbBondError;
use crate::state::{Bond, KpiReport};

pub fn handler(ctx: Context<CrankPeriod>, _period_index: u64) -> Result<()> {
    let data = ctx.accounts.kpi_report.try_borrow_data()?;
    if !data.is_empty() {
        let mut slice: &[u8] = &data;
        KpiReport::try_deserialize(&mut slice)
            .map_err(|_| error!(SlbBondError::KpiReportInvalid))?;
    }
    err!(SlbBondError::CrankNotImplemented)
}

#[derive(Accounts)]
#[instruction(period_index: u64)]
pub struct CrankPeriod<'info> {
    pub bond: Account<'info, Bond>,

    /// CHECK: The seeds and canonical bump pin this to the kpi PDA, including when its data is empty. Empty data at that address means no report. The handler deserializes a non-empty account as KpiReport. Any other address fails the seeds constraint before the handler.
    #[account(
        seeds = [b"kpi", bond.key().as_ref(), &period_index.to_le_bytes()],
        bump,
    )]
    pub kpi_report: UncheckedAccount<'info>,
}
