//! Open the next reporting window. Admin only.
//!
//! The previous period must already be cranked. The new period's start, end,
//! deadline, and target are arguments. This instruction does not touch the rate.

use anchor_lang::prelude::*;

use crate::error::SlbBondError;
use crate::period::require_period_window;
use crate::state::{Bond, Period, OUTCOME_OPEN};

pub fn handler(
    ctx: Context<OpenNextPeriod>,
    _bond_id: u64,
    period_index: u64,
    period_start: i64,
    period_end: i64,
    report_deadline: i64,
    target_scaled: u64,
) -> Result<()> {
    require_period_window(period_start, period_end, report_deadline)?;
    if ctx.accounts.bond.schedule_set && period_index >= ctx.accounts.bond.total_periods {
        return err!(SlbBondError::ScheduleComplete);
    }

    let bump = ctx.bumps.period;
    let bond_key = ctx.accounts.bond.key();
    let bond = &mut ctx.accounts.bond;
    bond.next_period_index = bond
        .next_period_index
        .checked_add(1)
        .ok_or_else(|| error!(SlbBondError::NextPeriodIndexMismatch))?;

    let period = &mut ctx.accounts.period;
    period.bond = bond_key;
    period.index = period_index;
    period.period_start = period_start;
    period.period_end = period_end;
    period.report_deadline = report_deadline;
    period.target_scaled = target_scaled;
    period.outcome = OUTCOME_OPEN;
    period.rate_after_bps = 0;
    period.coupon_rate_bps = 0;
    period.cranked_at = 0;
    period.on_time_attained_scaled = 0;
    period.on_time_commitment = [0; 32];
    period.bump = bump;
    Ok(())
}

#[derive(Accounts)]
#[instruction(bond_id: u64, period_index: u64)]
pub struct OpenNextPeriod<'info> {
    #[account(
        mut,
        constraint = admin.key() == bond.current_admin @ SlbBondError::Unauthorized,
    )]
    pub admin: Signer<'info>,

    #[account(
        mut,
        seeds = [b"bond", bond.original_admin.as_ref(), &bond_id.to_le_bytes()],
        bump = bond.bump,
        constraint = period_index > 0 @ SlbBondError::NextPeriodIndexMismatch,
        constraint = period_index == bond.next_period_index @ SlbBondError::NextPeriodIndexMismatch,
    )]
    pub bond: Account<'info, Bond>,

    #[account(
        seeds = [b"period", bond.key().as_ref(), &period_index.wrapping_sub(1).to_le_bytes()],
        bump = previous_period.bump,
        constraint = previous_period.outcome != OUTCOME_OPEN @ SlbBondError::PreviousPeriodNotCranked,
    )]
    pub previous_period: Account<'info, Period>,

    #[account(
        init,
        payer = admin,
        space = 8 + Period::INIT_SPACE,
        seeds = [b"period", bond.key().as_ref(), &period_index.to_le_bytes()],
        bump,
    )]
    pub period: Account<'info, Period>,

    pub system_program: Program<'info, System>,
}
