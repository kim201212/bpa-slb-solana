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

    // Settlement. Appended so every code above keeps its number.
    #[msg("face_value must be greater than zero")]
    FaceValueZero,

    #[msg("maturity_ts must be after the current clock")]
    MaturityNotInFuture,

    /// The bond's own mint cannot be the payment token.
    #[msg("payment mint is not the settlement's payment mint")]
    PaymentMintMismatch,

    #[msg("vault is not the settlement vault")]
    VaultMismatch,

    /// The coupon rate is `Period.coupon_rate_bps`, which the crank writes.
    #[msg("period has not been cranked")]
    PeriodNotCranked,

    #[msg("settlement amount does not fit in u64")]
    AmountOverflow,

    #[msg("nothing to pay: the amount is zero")]
    NothingToPay,

    /// `pay_coupon` takes period `Settlement.coupons_paid` next.
    #[msg("an earlier period's coupon is not paid yet")]
    CouponOutOfOrder,

    #[msg("principal is already funded for every outstanding unit")]
    PrincipalAlreadyFunded,

    #[msg("clock is before maturity_ts")]
    NotMatured,

    #[msg("vault principal is less than this redemption")]
    PrincipalNotFunded,

    /// A `pay_coupon` remaining account is not a bond token account of this
    /// mint followed by the same owner's payment account.
    #[msg("holder accounts must be pairs: bond token account, then that owner's payment account")]
    HolderAccountInvalid,

    /// Ascending order is how a holder listed twice is refused.
    #[msg("holder bond token accounts must be in strictly ascending address order")]
    HoldersUnordered,

    #[msg("holder balances do not add up to the mint supply")]
    HoldersIncomplete,

    #[msg("the coupon of a period cranked before maturity is not paid yet")]
    CouponUnpaid,

    /// A transfer fee would leave the receiver short of the amount recorded.
    #[msg("payment mint must have no Token-2022 extensions")]
    PaymentMintHasExtensions,

    // Schedule. Appended so every code above keeps its number.
    #[msg("schedule needs at least one period and one coupon a year, and an observation period inside it")]
    ScheduleInvalid,

    #[msg("the bond already has a schedule")]
    ScheduleAlreadySet,

    /// The schedule decides how period 0 is cranked.
    #[msg("a schedule can only be set while period 0 is the only period and is open")]
    ScheduleTooLate,

    #[msg("the schedule has no period after its last one")]
    ScheduleComplete,

    #[msg("this period is not the bond's observation period and takes no report")]
    NotObservationPeriod,

    #[msg("auditor and resolver must be two keys, neither the admin, with positive windows")]
    AuditPolicyInvalid,

    #[msg("the bond already has an audit policy")]
    AuditPolicyAlreadySet,

    #[msg("an audit policy can only be set while period 0 is the only period and is open")]
    AuditPolicyTooLate,

    #[msg("the bond has no audit policy")]
    AuditNotConfigured,

    #[msg("audit verdict must be 1 (match) or 2 (mismatch)")]
    AuditVerdictInvalid,

    #[msg("there is no on-time report to audit")]
    AuditReportMissing,

    /// The on-time report has no audit of its current revision and the audit window is open.
    #[msg("the on-time report is not audited yet")]
    AuditPending,

    /// A mismatch verdict the resolver has not ruled on, inside the resolver's window.
    #[msg("the audit found a mismatch and the resolver has not ruled")]
    AuditDisputed,

    #[msg("only a mismatch verdict can be resolved")]
    AuditNotDisputed,

    #[msg("the resolver already ruled on this audit")]
    AuditAlreadyResolved,

    #[msg("the audit is of an earlier revision of the report")]
    AuditStale,

    #[msg("audit account data is not an Audit")]
    AuditAccountInvalid,

    /// A verifier cannot audit, or rule on the audit of, a report it signed.
    #[msg("the auditor and the resolver must not be the verifier that signed the report")]
    AuditNotIndependent,

    // Admin succession. Appended so every code above keeps its number.
    /// `propose_admin` was given the default pubkey or the current admin.
    #[msg("the proposed admin must be a different key")]
    AdminProposalInvalid,

    /// `accept_admin` was signed by someone other than `pending_admin`,
    /// including when no proposal is open.
    #[msg("signer is not the proposed admin")]
    AdminNotProposed,

    /// The successor would be the auditor or the resolver. The issuer gains
    /// from an overturned mismatch, so those roles stay separate.
    #[msg("the new admin cannot be the bond auditor or resolver")]
    AdminNotIndependent,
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
        // The settlement variants come after every earlier code.
        assert_eq!(
            ERROR_CODE_OFFSET + (SlbBondError::ChannelSignatureMissing as u32),
            6028
        );
        assert_eq!(
            ERROR_CODE_OFFSET + (SlbBondError::FaceValueZero as u32),
            6029
        );
        assert_eq!(
            ERROR_CODE_OFFSET + (SlbBondError::AuditNotIndependent as u32),
            6062
        );
        assert_eq!(
            ERROR_CODE_OFFSET + (SlbBondError::AdminProposalInvalid as u32),
            6063
        );
        assert_eq!(
            ERROR_CODE_OFFSET + (SlbBondError::AdminNotProposed as u32),
            6064
        );
        assert_eq!(
            ERROR_CODE_OFFSET + (SlbBondError::AdminNotIndependent as u32),
            6065
        );
    }
}
