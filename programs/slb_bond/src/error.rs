use anchor_lang::prelude::*;

#[error_code]
pub enum SlbBondError {
    /// Token-2022 stores the interest rate as an `i16`. The only rate this
    /// program writes later is `base_rate_bps + step_up_bps`, so that sum has
    /// to fit at init.
    #[msg("base_rate_bps + step_up_bps does not fit in i16")]
    RateDoesNotFitI16,

    #[msg("capacity_unit must be DWT")]
    CapacityUnitNotDwt,

    #[msg("period_start must be strictly before period_end")]
    PeriodStartNotBeforeEnd,

    #[msg("period_end must be at or before report_deadline")]
    PeriodEndAfterDeadline,

    #[msg("signer is not the bond admin")]
    Unauthorized,

    #[msg("KYC record is not active")]
    KycNotActive,

    #[msg("investor token account is not the Token-2022 associated token account")]
    InvestorTokenNotAta,
}
