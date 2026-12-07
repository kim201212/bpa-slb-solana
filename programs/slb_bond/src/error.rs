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

    #[msg("vessel_imo does not match the bond")]
    VesselImoMismatch,

    #[msg("period_index does not match the period account")]
    PeriodIndexMismatch,

    #[msg("rating must be 1 through 5")]
    RatingOutOfRange,

    #[msg("the instruction before submit_kpi_report is missing")]
    MissingEd25519Instruction,

    #[msg("previous instruction is not the ed25519 precompile")]
    Ed25519ProgramMismatch,

    #[msg("ed25519 instruction must carry exactly one signature")]
    Ed25519SignatureCount,

    #[msg("ed25519 offsets must use u16::MAX instruction indexes")]
    Ed25519IndexNotCurrent,

    #[msg("ed25519 message must be 161 bytes and the signature 64")]
    Ed25519PayloadLength,

    #[msg("ed25519 instruction data is truncated")]
    Ed25519DataTruncated,

    #[msg("ed25519 pubkey is not this verifier record")]
    VerifierPubkeyMismatch,

    #[msg("verifier record is not active")]
    VerifierInactive,

    #[msg("ed25519 message does not match the report arguments")]
    MessageMismatch,

    #[msg("on-time slot is filled by a different verifier")]
    OnTimeSlotTaken,

    #[msg("report revision overflow")]
    RevisionOverflow,

    #[msg("kpi account data is not a KpiReport")]
    KpiReportInvalid,

    /// `Clock::get()` is still at or before `Period.report_deadline`.
    /// Submit is on-time in that second. Crank runs on the next one.
    #[msg("clock is still at or before report_deadline")]
    DeadlineNotReached,

    #[msg("period is already cranked")]
    PeriodAlreadyClosed,

    /// A different mint, even one whose rate authority is the bond PDA,
    /// must not take the one-time step-up.
    #[msg("mint is not the bond mint")]
    MintMismatch,

    #[msg("previous period has not been cranked")]
    PreviousPeriodNotCranked,

    #[msg("period_index is not the bond's next period")]
    NextPeriodIndexMismatch,

    /// Appended last so the codes above keep their numbers. The signed
    /// message has no revision, so an older signature from the same verifier
    /// is still valid. Only the verifier, as the `payer` signer, may replace
    /// its own on-time report.
    #[msg("only the verifier that holds the on-time slot can replace it, as the payer")]
    OnTimeReplaceNotVerifier,

    /// The report has to say which private-channel transaction discloses the
    /// document. Zeros would be a report with no disclosure.
    #[msg("channel_signature is all zeros")]
    ChannelSignatureMissing,
}

#[cfg(test)]
mod tests {
    use super::*;
    use anchor_lang::error::ERROR_CODE_OFFSET;

    #[test]
    fn crank_error_numbers_stay_put() {
        // The keeper CLI prints these numbers. Inserting a variant above
        // DeadlineNotReached would renumber them.
        assert_eq!(
            ERROR_CODE_OFFSET + (SlbBondError::DeadlineNotReached as u32),
            6022
        );
        assert_eq!(
            ERROR_CODE_OFFSET + (SlbBondError::PeriodAlreadyClosed as u32),
            6023
        );
        assert_eq!(
            ERROR_CODE_OFFSET + (SlbBondError::OnTimeReplaceNotVerifier as u32),
            6027
        );
    }
}
