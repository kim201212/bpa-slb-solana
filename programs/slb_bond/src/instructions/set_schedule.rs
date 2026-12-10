//! Give a bond its coupon schedule. Admin only, once, while period 0 is the
//! only period and is still open.
//!
//! A bond with no schedule tests the KPI in every period and pays the full
//! stated rate per period. A schedule changes three things:
//!
//! - `total_periods`: `open_next_period` refuses a period past the last one.
//! - `coupons_per_year`: one period's coupon is the annual rate divided by
//!   this number. `4` is a quarterly coupon.
//! - `observation_period`: the one period whose report decides the step-up.
//!   Every other period closes as `OUTCOME_NOT_OBSERVED`, takes no report,
//!   and never moves the rate.

use anchor_lang::prelude::*;

use crate::error::SlbBondError;
use crate::state::{Bond, Period, OUTCOME_OPEN};

pub fn handler(
    ctx: Context<SetSchedule>,
    _bond_id: u64,
    total_periods: u64,
    coupons_per_year: u8,
    observation_period: u64,
) -> Result<()> {
    if total_periods == 0 || coupons_per_year == 0 || observation_period >= total_periods {
        return err!(SlbBondError::ScheduleInvalid);
    }
    let bond = &mut ctx.accounts.bond;
    bond.schedule_set = true;
    bond.total_periods = total_periods;
    bond.coupons_per_year = coupons_per_year;
    bond.observation_period = observation_period;
    Ok(())
}

#[derive(Accounts)]
#[instruction(bond_id: u64)]
pub struct SetSchedule<'info> {
    #[account(
        constraint = admin.key() == bond.current_admin @ SlbBondError::Unauthorized,
    )]
    pub admin: Signer<'info>,

    #[account(
        mut,
        seeds = [b"bond", bond.original_admin.as_ref(), &bond_id.to_le_bytes()],
        bump = bond.bump,
        constraint = !bond.schedule_set @ SlbBondError::ScheduleAlreadySet,
        constraint = bond.next_period_index == 1 @ SlbBondError::ScheduleTooLate,
    )]
    pub bond: Account<'info, Bond>,

    /// Period 0. The schedule decides how it is cranked, so it must not be closed yet.
    #[account(
        seeds = [b"period", bond.key().as_ref(), &0u64.to_le_bytes()],
        bump = first_period.bump,
        constraint = first_period.outcome == OUTCOME_OPEN @ SlbBondError::ScheduleTooLate,
    )]
    pub first_period: Account<'info, Period>,
}
