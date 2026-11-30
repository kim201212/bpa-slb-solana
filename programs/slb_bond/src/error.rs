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
}
