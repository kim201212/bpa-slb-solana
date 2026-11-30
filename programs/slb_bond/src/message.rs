//! 97-byte message the ed25519 precompile signs.
//!
//! `services/verifier/src/message.ts` is the TypeScript copy. A vector in
//! `fixtures/kpi/message-vector.json` locks this encoder.

use anchor_lang::prelude::*;

/// ASCII domain. Stops this signature from being replayed into another program.
pub const DOMAIN: &[u8; 8] = b"SLBKPI_1";

/// Little-endian layout documented in `docs/ARCHITECTURE.md`.
pub const MESSAGE_LEN: usize = 97;

pub const RATING_MIN: u8 = 1;
pub const RATING_MAX: u8 = 5;

/// `true` when `rating` is a class letter A through E.
pub fn rating_in_range(rating: u8) -> bool {
    (RATING_MIN..=RATING_MAX).contains(&rating)
}

/// Domain, bond, IMO, period, attained, rating, commitment.
pub fn encode(
    bond: &Pubkey,
    vessel_imo: u64,
    period_index: u64,
    attained_scaled: u64,
    rating: u8,
    data_commitment: &[u8; 32],
) -> [u8; MESSAGE_LEN] {
    let mut out = [0u8; MESSAGE_LEN];
    out[0..8].copy_from_slice(DOMAIN);
    out[8..40].copy_from_slice(bond.as_ref());
    out[40..48].copy_from_slice(&vessel_imo.to_le_bytes());
    out[48..56].copy_from_slice(&period_index.to_le_bytes());
    out[56..64].copy_from_slice(&attained_scaled.to_le_bytes());
    out[64] = rating;
    out[65..97].copy_from_slice(data_commitment);
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    const VECTOR: &str = include_str!("../../../fixtures/kpi/message-vector.json");

    fn json_string(key: &str) -> String {
        let pattern = format!("\"{key}\": \"");
        let start = VECTOR
            .find(&pattern)
            .unwrap_or_else(|| panic!("missing string {key}"))
            + pattern.len();
        let end = start
            + VECTOR[start..]
                .find('"')
                .unwrap_or_else(|| panic!("unterminated {key}"));
        VECTOR[start..end].to_string()
    }

    fn json_u64(key: &str) -> u64 {
        let pattern = format!("\"{key}\": ");
        let start = VECTOR
            .find(&pattern)
            .unwrap_or_else(|| panic!("missing number {key}"))
            + pattern.len();
        let rest = &VECTOR[start..];
        let end = rest
            .find(|c: char| !c.is_ascii_digit())
            .unwrap_or(rest.len());
        rest[..end].parse().expect("number")
    }

    fn hex_bytes(hex: &str) -> Vec<u8> {
        (0..hex.len())
            .step_by(2)
            .map(|i| u8::from_str_radix(&hex[i..i + 2], 16).expect("hex"))
            .collect()
    }

    #[test]
    fn met_vector_matches_the_97_byte_layout() {
        let bond_bytes = hex_bytes(&json_string("bond_hex"));
        let bond = Pubkey::new_from_array(bond_bytes.as_slice().try_into().expect("32"));
        let commitment = hex_bytes(&json_string("commitment_hex"));
        let commitment: [u8; 32] = commitment.as_slice().try_into().expect("32");
        let message = encode(
            &bond,
            json_u64("vessel_imo"),
            json_u64("period_index"),
            json_u64("attained_scaled"),
            json_u64("rating") as u8,
            &commitment,
        );
        assert_eq!(message.len(), MESSAGE_LEN);
        assert_eq!(&message[0..8], b"SLBKPI_1");
        assert_eq!(&message[8..40], bond.as_ref());
        assert_eq!(
            u64::from_le_bytes(message[40..48].try_into().unwrap()),
            1_234_567
        );
        assert_eq!(u64::from_le_bytes(message[48..56].try_into().unwrap()), 0);
        assert_eq!(
            u64::from_le_bytes(message[56..64].try_into().unwrap()),
            3_114_000
        );
        assert_eq!(message[64], 1);
        assert_eq!(&message[65..97], commitment.as_ref());
        assert_eq!(
            message.as_slice(),
            hex_bytes(&json_string("message_hex")).as_slice()
        );
    }

    #[test]
    fn rating_letters_are_1_through_5() {
        assert!(!rating_in_range(0));
        assert!(rating_in_range(1));
        assert!(rating_in_range(5));
        assert!(!rating_in_range(6));
    }
}
