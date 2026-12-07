//! Parse one ed25519 precompile instruction.
//!
//! Byte 0 is the signature count. Byte 1 is padding the precompile ignores.
//! The 14-byte `Ed25519SignatureOffsets` start at byte 2. Every instruction
//! index must be `u16::MAX`, so the signature, pubkey, and message live in
//! this instruction and not in some other instruction in the transaction.

use anchor_lang::prelude::*;

use crate::error::SlbBondError;
use crate::message::MESSAGE_LEN;

/// `solana_ed25519_program::SIGNATURE_OFFSETS_START`.
const OFFSETS_START: usize = 2;
const OFFSETS_LEN: usize = 14;
const SIGNATURE_LEN: usize = 64;
const PUBKEY_LEN: usize = 32;

pub const ED25519_PROGRAM_ID: Pubkey = pubkey!("Ed25519SigVerify111111111111111111111111111");

/// Pieces copied out of one ed25519 instruction.
#[derive(Debug)]
pub struct Ed25519Parts {
    pub pubkey: [u8; PUBKEY_LEN],
    pub signature: [u8; SIGNATURE_LEN],
    pub message: [u8; MESSAGE_LEN],
}

/// Reject anything other than one current-instruction signature over 161 bytes.
pub fn parse_ed25519_data(data: &[u8]) -> Result<Ed25519Parts> {
    if data.len() < OFFSETS_START {
        return err!(SlbBondError::Ed25519DataTruncated);
    }
    if data[0] != 1 {
        return err!(SlbBondError::Ed25519SignatureCount);
    }
    let offsets_end = OFFSETS_START + OFFSETS_LEN;
    let offsets = data
        .get(OFFSETS_START..offsets_end)
        .ok_or_else(|| error!(SlbBondError::Ed25519DataTruncated))?;

    let signature_offset = read_u16(offsets, 0);
    let signature_ix = read_u16(offsets, 2);
    let pubkey_offset = read_u16(offsets, 4);
    let pubkey_ix = read_u16(offsets, 6);
    let message_offset = read_u16(offsets, 8);
    let message_size = read_u16(offsets, 10);
    let message_ix = read_u16(offsets, 12);

    if signature_ix != u16::MAX || pubkey_ix != u16::MAX || message_ix != u16::MAX {
        return err!(SlbBondError::Ed25519IndexNotCurrent);
    }
    if message_size != MESSAGE_LEN as u16 {
        return err!(SlbBondError::Ed25519PayloadLength);
    }

    let signature = copy_at::<SIGNATURE_LEN>(data, signature_offset)?;
    let pubkey = copy_at::<PUBKEY_LEN>(data, pubkey_offset)?;
    let message = copy_at::<MESSAGE_LEN>(data, message_offset)?;
    Ok(Ed25519Parts {
        pubkey,
        signature,
        message,
    })
}

fn read_u16(data: &[u8], at: usize) -> u16 {
    u16::from_le_bytes([data[at], data[at + 1]])
}

fn copy_at<const N: usize>(data: &[u8], offset: u16) -> Result<[u8; N]> {
    let start = offset as usize;
    let end = start
        .checked_add(N)
        .ok_or_else(|| error!(SlbBondError::Ed25519DataTruncated))?;
    let slice = data
        .get(start..end)
        .ok_or_else(|| error!(SlbBondError::Ed25519DataTruncated))?;
    let mut out = [0u8; N];
    out.copy_from_slice(slice);
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample(message_len: usize, index: u16, count: u8) -> Vec<u8> {
        // Matches `@solana/web3.js` Ed25519Program: count, padding, 14-byte
        // offsets, then pubkey, signature, message.
        let pubkey = [0xABu8; 32];
        let signature = [0xCDu8; 64];
        let message = vec![0x11u8; message_len];
        let pubkey_offset: u16 = 16;
        let signature_offset: u16 = pubkey_offset + 32;
        let message_offset: u16 = signature_offset + 64;
        let mut data = Vec::new();
        data.push(count);
        data.push(0);
        data.extend_from_slice(&signature_offset.to_le_bytes());
        data.extend_from_slice(&index.to_le_bytes());
        data.extend_from_slice(&pubkey_offset.to_le_bytes());
        data.extend_from_slice(&index.to_le_bytes());
        data.extend_from_slice(&message_offset.to_le_bytes());
        data.extend_from_slice(&(message_len as u16).to_le_bytes());
        data.extend_from_slice(&index.to_le_bytes());
        data.extend_from_slice(&pubkey);
        data.extend_from_slice(&signature);
        data.extend_from_slice(&message);
        data
    }

    fn code(result: Result<Ed25519Parts>) -> String {
        result.expect_err("should reject").to_string()
    }

    #[test]
    fn accepts_one_current_instruction_signature_over_161_bytes() {
        let data = sample(MESSAGE_LEN, u16::MAX, 1);
        let parts = parse_ed25519_data(&data).expect("parse");
        assert_eq!(parts.pubkey, [0xABu8; 32]);
        assert_eq!(parts.signature, [0xCDu8; 64]);
        assert_eq!(parts.message, [0x11u8; MESSAGE_LEN]);
        assert_eq!(parts.signature.len(), 64);
    }

    #[test]
    fn rejects_a_signature_count_other_than_one() {
        assert!(code(parse_ed25519_data(&[0, 0])).contains("Ed25519SignatureCount"));
        let two = sample(MESSAGE_LEN, u16::MAX, 2);
        assert!(code(parse_ed25519_data(&two)).contains("Ed25519SignatureCount"));
    }

    #[test]
    fn rejects_an_instruction_index_other_than_u16_max() {
        let data = sample(MESSAGE_LEN, 0, 1);
        assert!(code(parse_ed25519_data(&data)).contains("Ed25519IndexNotCurrent"));
    }

    #[test]
    fn rejects_a_message_that_is_not_161_bytes() {
        let data = sample(160, u16::MAX, 1);
        assert!(code(parse_ed25519_data(&data)).contains("Ed25519PayloadLength"));
        // The 97-byte `SLBKPI_1` layout is no longer accepted.
        let data = sample(97, u16::MAX, 1);
        assert!(code(parse_ed25519_data(&data)).contains("Ed25519PayloadLength"));
    }

    #[test]
    fn rejects_a_truncated_header() {
        assert!(code(parse_ed25519_data(&[1])).contains("Ed25519DataTruncated"));
    }

    #[test]
    fn rejects_a_signature_slice_that_runs_past_the_data() {
        let mut data = sample(MESSAGE_LEN, u16::MAX, 1);
        data.truncate(20);
        assert!(code(parse_ed25519_data(&data)).contains("Ed25519DataTruncated"));
    }
}
