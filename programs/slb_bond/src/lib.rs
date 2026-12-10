//! Sustainability-linked bond. The KPI is one scaled integer and lower is
//! better. The demo KPI is the non-clean-fuel share of Busan port bunkering
//! supply. `vessel_imo` and the capacity fields keep their first names.
//!
//! `initialize_bond` creates the bond PDA, a Token-2022 mint frozen by
//! default, period 0, and the first verifier record. The bond PDA is the
//! mint authority, the freeze authority, and the interest-rate authority.
//! Admin instructions maintain the verifier registry and the KYC allowlist.
//! `mint_to_investor` thaws and mints only for an active KYC record.
//! `deactivate_kyc` freezes that token account again.
//! `submit_kpi_report` stores an external verifier's report after an ed25519
//! precompile instruction. `crank_period` closes a period after its deadline
//! and, on the first miss, steps the interest rate once. `open_next_period`
//! opens the following window. `propose_admin` / `accept_admin` move
//! `current_admin`. The bond PDA stays seeded with `original_admin`.
//!
//! Settlement is the cash leg. `init_settlement` names a payment token, the
//! face value of a unit, and the maturity. After each crank the admin pays
//! that period's coupon, at the rate the crank wrote, to every holder in one
//! instruction. At maturity the admin funds the principal and each holder
//! burns their units for it, once the coupon of every period cranked before
//! maturity is paid.

use anchor_lang::prelude::*;

// Devnet program id of `DEVNET_PROGRAM_KEYPAIR`. The upgrade authority is
// `PDfJikR2Lw2mq9V6z4WjWPHH4xuxqdeGNM42ryMqLp6` (`DEVNET_DEPLOYER_KEYPAIR`).
// Neither secret is in git. Localnet loads this address with
// `solana-test-validator --bpf-program` and does not need the program keypair.
declare_id!("DMgJzBPqsimHxXLYr81xqHfW2ikmesg7p5TUMfxmnHYo");

pub mod ed25519;
pub mod error;
pub mod instructions;
pub mod message;
pub mod period;
pub mod settlement;
pub mod state;

use instructions::accept_admin::AcceptAdmin;
use instructions::add_kyc::AddKyc;
use instructions::add_verifier::AddVerifier;
use instructions::crank_period::CrankPeriod;
use instructions::deactivate_kyc::DeactivateKyc;
use instructions::deactivate_verifier::DeactivateVerifier;
use instructions::fund_principal::FundPrincipal;
use instructions::init_settlement::InitSettlement;
use instructions::initialize_bond::InitializeBond;
use instructions::mint_to_investor::MintToInvestor;
use instructions::open_next_period::OpenNextPeriod;
use instructions::pay_coupon::PayCoupon;
use instructions::propose_admin::ProposeAdmin;
use instructions::redeem_principal::RedeemPrincipal;
use instructions::resolve_audit::ResolveAudit;
use instructions::set_audit_policy::SetAuditPolicy;
use instructions::set_schedule::SetSchedule;
use instructions::submit_audit::SubmitAudit;
use instructions::submit_kpi_report::SubmitKpiReport;

// `#[program]` re-exports these from the crate root. `#[derive(Accounts)]`
// emits them next to the struct, which lives in the instruction module.
#[doc(hidden)]
pub use instructions::accept_admin::__client_accounts_accept_admin;
#[doc(hidden)]
pub use instructions::accept_admin::__cpi_client_accounts_accept_admin;
#[doc(hidden)]
pub use instructions::add_kyc::__client_accounts_add_kyc;
#[doc(hidden)]
pub use instructions::add_kyc::__cpi_client_accounts_add_kyc;
#[doc(hidden)]
pub use instructions::add_verifier::__client_accounts_add_verifier;
#[doc(hidden)]
pub use instructions::add_verifier::__cpi_client_accounts_add_verifier;
#[doc(hidden)]
pub use instructions::crank_period::__client_accounts_crank_period;
#[doc(hidden)]
pub use instructions::crank_period::__cpi_client_accounts_crank_period;
#[doc(hidden)]
pub use instructions::deactivate_kyc::__client_accounts_deactivate_kyc;
#[doc(hidden)]
pub use instructions::deactivate_kyc::__cpi_client_accounts_deactivate_kyc;
#[doc(hidden)]
pub use instructions::deactivate_verifier::__client_accounts_deactivate_verifier;
#[doc(hidden)]
pub use instructions::deactivate_verifier::__cpi_client_accounts_deactivate_verifier;
#[doc(hidden)]
pub use instructions::fund_principal::__client_accounts_fund_principal;
#[doc(hidden)]
pub use instructions::fund_principal::__cpi_client_accounts_fund_principal;
#[doc(hidden)]
pub use instructions::init_settlement::__client_accounts_init_settlement;
#[doc(hidden)]
pub use instructions::init_settlement::__cpi_client_accounts_init_settlement;
#[doc(hidden)]
pub use instructions::initialize_bond::__client_accounts_initialize_bond;
#[doc(hidden)]
pub use instructions::initialize_bond::__cpi_client_accounts_initialize_bond;
#[doc(hidden)]
pub use instructions::mint_to_investor::__client_accounts_mint_to_investor;
#[doc(hidden)]
pub use instructions::mint_to_investor::__cpi_client_accounts_mint_to_investor;
#[doc(hidden)]
pub use instructions::open_next_period::__client_accounts_open_next_period;
#[doc(hidden)]
pub use instructions::open_next_period::__cpi_client_accounts_open_next_period;
#[doc(hidden)]
pub use instructions::pay_coupon::__client_accounts_pay_coupon;
#[doc(hidden)]
pub use instructions::pay_coupon::__cpi_client_accounts_pay_coupon;
#[doc(hidden)]
pub use instructions::propose_admin::__client_accounts_propose_admin;
#[doc(hidden)]
pub use instructions::propose_admin::__cpi_client_accounts_propose_admin;
#[doc(hidden)]
pub use instructions::redeem_principal::__client_accounts_redeem_principal;
#[doc(hidden)]
pub use instructions::redeem_principal::__cpi_client_accounts_redeem_principal;
#[doc(hidden)]
pub use instructions::resolve_audit::__client_accounts_resolve_audit;
#[doc(hidden)]
pub use instructions::resolve_audit::__cpi_client_accounts_resolve_audit;
#[doc(hidden)]
pub use instructions::set_audit_policy::__client_accounts_set_audit_policy;
#[doc(hidden)]
pub use instructions::set_audit_policy::__cpi_client_accounts_set_audit_policy;
#[doc(hidden)]
pub use instructions::set_schedule::__client_accounts_set_schedule;
#[doc(hidden)]
pub use instructions::set_schedule::__cpi_client_accounts_set_schedule;
#[doc(hidden)]
pub use instructions::submit_audit::__client_accounts_submit_audit;
#[doc(hidden)]
pub use instructions::submit_audit::__cpi_client_accounts_submit_audit;
#[doc(hidden)]
pub use instructions::submit_kpi_report::__client_accounts_submit_kpi_report;
#[doc(hidden)]
pub use instructions::submit_kpi_report::__cpi_client_accounts_submit_kpi_report;

#[program]
pub mod slb_bond {
    use super::*;

    /// Create the bond, its mint, period 0, and the first verifier record.
    ///
    /// Seeds: bond `["bond", admin, bond_id_le]`, mint `["mint", bond]`,
    /// period `["period", bond, index_le]`, verifier `["verifier", bond, verifier]`.
    /// The mint is Token-2022, decimals 0, with `DefaultAccountState = Frozen`
    /// and `InterestBearingConfig` initialized before `InitializeMint`.
    /// `capacity_unit` stays an argument from issue 2.1. Decimals are not an
    /// argument; the program fixes them at 0. `original_admin` and
    /// `current_admin` both start as the signer. The PDA seeds keep
    /// `original_admin`.
    // Flat arguments, matching the architecture's `initialize_bond` list
    // (plus `capacity_unit` from issue 2.1). A params struct would change
    // the IDL shape the tests and the later CLI call.
    #[allow(clippy::too_many_arguments)]
    pub fn initialize_bond(
        ctx: Context<InitializeBond>,
        bond_id: u64,
        vessel_imo: u64,
        capacity_unit: u8,
        verifier: Pubkey,
        base_rate_bps: u16,
        step_up_bps: u16,
        period_start: i64,
        period_end: i64,
        report_deadline: i64,
        target_scaled: u64,
    ) -> Result<()> {
        instructions::initialize_bond::handler(
            ctx,
            bond_id,
            vessel_imo,
            capacity_unit,
            verifier,
            base_rate_bps,
            step_up_bps,
            period_start,
            period_end,
            report_deadline,
            target_scaled,
        )
    }

    /// Register another verifier. Admin only.
    pub fn add_verifier(ctx: Context<AddVerifier>, bond_id: u64) -> Result<()> {
        instructions::add_verifier::handler(ctx, bond_id)
    }

    /// Mark a verifier inactive. Admin only.
    pub fn deactivate_verifier(ctx: Context<DeactivateVerifier>, bond_id: u64) -> Result<()> {
        instructions::deactivate_verifier::handler(ctx, bond_id)
    }

    /// Allowlist an investor. Admin only. Seeds `["kyc", bond, investor]`.
    pub fn add_kyc(ctx: Context<AddKyc>, bond_id: u64) -> Result<()> {
        instructions::add_kyc::handler(ctx, bond_id)
    }

    /// Mark a KYC record inactive and freeze the investor's token account.
    /// Admin only. A missing or already frozen account is left as it is.
    pub fn deactivate_kyc(ctx: Context<DeactivateKyc>, bond_id: u64) -> Result<()> {
        instructions::deactivate_kyc::handler(ctx, bond_id)
    }

    /// Name a successor. The current admin signs. A later proposal replaces
    /// one that has not been accepted. `original_admin` does not change, so
    /// the bond PDA stays put.
    pub fn propose_admin(
        ctx: Context<ProposeAdmin>,
        bond_id: u64,
        new_admin: Pubkey,
    ) -> Result<()> {
        instructions::propose_admin::handler(ctx, bond_id, new_admin)
    }

    /// The proposed admin takes over `current_admin`. The signer must be
    /// `pending_admin`. The bond PDA and its mint-authority seeds stay on
    /// `original_admin`.
    pub fn accept_admin(ctx: Context<AcceptAdmin>, bond_id: u64) -> Result<()> {
        instructions::accept_admin::handler(ctx, bond_id)
    }

    /// Thaw and mint to an investor who has an active KYC record. Admin only.
    pub fn mint_to_investor(ctx: Context<MintToInvestor>, bond_id: u64, amount: u64) -> Result<()> {
        instructions::mint_to_investor::handler(ctx, bond_id, amount)
    }

    /// Write the on-time slot, or the late slot after the deadline.
    ///
    /// The previous instruction must be the ed25519 precompile over the
    /// 161-byte message for these arguments. The verifier does not sign this
    /// instruction; the precompile carries the signature.
    ///
    /// Replacing a filled on-time slot is the exception: the `payer` signer
    /// must be the verifier that holds the slot, so a third party cannot
    /// resend a superseded report.
    pub fn submit_kpi_report(
        ctx: Context<SubmitKpiReport>,
        vessel_imo: u64,
        period_index: u64,
        attained_scaled: u64,
        rating: u8,
        data_commitment: [u8; 32],
        channel_signature: [u8; 64],
    ) -> Result<()> {
        instructions::submit_kpi_report::handler(
            ctx,
            vessel_imo,
            period_index,
            attained_scaled,
            rating,
            data_commitment,
            channel_signature,
        )
    }

    /// Close the period after `report_deadline`. Permissionless: the payer signs
    /// and does not have to be the admin.
    ///
    /// On a miss, the first time, CPI `interest_bearing_mint_update_rate` to
    /// `base_rate_bps + step_up_bps`. The bond PDA signs with seeds
    /// `["bond", original_admin, bond_id_le, bump]`. Met, and every later period, leave
    /// the mint rate unchanged.
    pub fn crank_period(ctx: Context<CrankPeriod>, bond_id: u64, period_index: u64) -> Result<()> {
        instructions::crank_period::handler(ctx, bond_id, period_index)
    }

    /// Create the next period. The previous period must already be cranked.
    /// Does not change `current_rate_bps` or the mint rate.
    pub fn open_next_period(
        ctx: Context<OpenNextPeriod>,
        bond_id: u64,
        period_index: u64,
        period_start: i64,
        period_end: i64,
        report_deadline: i64,
        target_scaled: u64,
    ) -> Result<()> {
        instructions::open_next_period::handler(
            ctx,
            bond_id,
            period_index,
            period_start,
            period_end,
            report_deadline,
            target_scaled,
        )
    }

    /// Give the bond a coupon schedule: how many periods to maturity, how
    /// many coupons a year, and the one period whose report decides the
    /// step-up. Admin only, once, while period 0 is the only period and open.
    pub fn set_schedule(
        ctx: Context<SetSchedule>,
        bond_id: u64,
        total_periods: u64,
        coupons_per_year: u8,
        observation_period: u64,
    ) -> Result<()> {
        instructions::set_schedule::handler(
            ctx,
            bond_id,
            total_periods,
            coupons_per_year,
            observation_period,
        )
    }

    /// Name the auditor and the resolver, and the two windows. Admin only,
    /// once, while period 0 is the only period and open. From then on an
    /// observed period with an on-time report closes only on an audit of it.
    pub fn set_audit_policy(
        ctx: Context<SetAuditPolicy>,
        bond_id: u64,
        auditor: Pubkey,
        resolver: Pubkey,
        audit_window_secs: i64,
        resolve_window_secs: i64,
    ) -> Result<()> {
        instructions::set_audit_policy::handler(
            ctx,
            bond_id,
            auditor,
            resolver,
            audit_window_secs,
            resolve_window_secs,
        )
    }

    /// The auditor's verdict on a period's on-time report: `1` match, `2`
    /// mismatch. The auditor may sign again until the resolver rules.
    ///
    /// Seeds: audit `["audit", bond, period_index_le]`.
    pub fn submit_audit(
        ctx: Context<SubmitAudit>,
        bond_id: u64,
        period_index: u64,
        verdict: u8,
        recomputed_attained_scaled: u64,
    ) -> Result<()> {
        instructions::submit_audit::handler(
            ctx,
            bond_id,
            period_index,
            verdict,
            recomputed_attained_scaled,
        )
    }

    /// The resolver's ruling on a mismatch verdict, after the report
    /// deadline: uphold it (the period is a miss) or overturn it (the
    /// reported figure decides). Once.
    pub fn resolve_audit(
        ctx: Context<ResolveAudit>,
        bond_id: u64,
        period_index: u64,
        uphold: bool,
    ) -> Result<()> {
        instructions::resolve_audit::handler(ctx, bond_id, period_index, uphold)
    }

    /// Attach the payment token, the face value of one unit, and the
    /// maturity to a bond, and create the vault. Admin only, once.
    ///
    /// Seeds: settlement `["settlement", bond]`. The vault is the bond PDA's
    /// associated token account for the payment mint.
    pub fn init_settlement(
        ctx: Context<InitSettlement>,
        bond_id: u64,
        face_value: u64,
        maturity_ts: i64,
    ) -> Result<()> {
        instructions::init_settlement::handler(ctx, bond_id, face_value, maturity_ts)
    }

    /// Pay the coupon of a cranked period, at `Period.coupon_rate_bps`, to
    /// every holder at once. Admin only, once per period, periods in order.
    /// Remaining accounts: pairs of a holder's bond token account and that
    /// holder's payment account, bond token accounts in ascending address
    /// order, balances adding up to the mint supply.
    /// Seeds: `["coupon", bond, period_index_le]`.
    pub fn pay_coupon<'info>(
        ctx: Context<'info, PayCoupon<'info>>,
        bond_id: u64,
        period_index: u64,
    ) -> Result<()> {
        instructions::pay_coupon::handler(ctx, bond_id, period_index)
    }

    /// Top the vault up to `face_value` for every outstanding unit. Admin only.
    pub fn fund_principal(ctx: Context<FundPrincipal>, bond_id: u64) -> Result<()> {
        instructions::fund_principal::handler(ctx, bond_id)
    }

    /// At or after maturity, burn the investor's units and pay their face
    /// value from the vault. The investor signs. A frozen bond account is
    /// thawed with the bond PDA immediately before the burn. Refused while
    /// the coupon of a period cranked before maturity is unpaid.
    pub fn redeem_principal(ctx: Context<RedeemPrincipal>, bond_id: u64) -> Result<()> {
        instructions::redeem_principal::handler(ctx, bond_id)
    }
}
