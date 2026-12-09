use std::fmt;

use serde::{Deserialize, Deserializer, Serialize, Serializer};

use crate::error::{Result, SubsSlayerError, ValidationError};

/// Validated 3-letter uppercase ISO-4217 currency code (e.g., `USD`, `EUR`, `IDR`, `JPY`).
#[derive(Debug, Clone, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub struct Currency(String);

impl Currency {
    /// Constructs a validated currency code, trimming whitespace and uppercasing ASCII letters.
    pub fn new(code: impl AsRef<str>) -> Result<Self> {
        let normalized = code.as_ref().trim().to_ascii_uppercase();
        if normalized.len() != 3 || !normalized.bytes().all(|b| b.is_ascii_uppercase()) {
            return Err(SubsSlayerError::Validation(
                ValidationError::InvalidCurrencyCode { code: normalized },
            ));
        }
        Ok(Self(normalized))
    }

    /// Returns the 3-letter ISO-4217 currency code slice.
    #[must_use]
    pub fn as_str(&self) -> &str {
        &self.0
    }

    /// Standard minor-unit decimal places for common display formatting.
    ///
    /// Note: Money is always stored in integer `amount_minor` to eliminate
    /// floating-point rounding drift.
    #[must_use]
    pub fn default_decimal_places(&self) -> u8 {
        match self.0.as_str() {
            "JPY" | "KRW" | "VND" | "CLP" | "ISK" | "IDR" => 0,
            "BHD" | "IQD" | "JOD" | "KWD" | "LYD" | "OMR" | "TND" => 3,
            _ => 2,
        }
    }
}

impl fmt::Display for Currency {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.0)
    }
}

impl Serialize for Currency {
    fn serialize<S: Serializer>(&self, serializer: S) -> std::result::Result<S::Ok, S::Error> {
        serializer.serialize_str(&self.0)
    }
}

impl<'de> Deserialize<'de> for Currency {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> std::result::Result<Self, D::Error> {
        let raw = String::deserialize(deserializer)?;
        Self::new(raw).map_err(serde::de::Error::custom)
    }
}

/// Exact monetary value represented as an integer in the currency's minor unit
/// (e.g., cents for USD/EUR, full Rupiah for IDR) paired with its [`Currency`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Money {
    pub amount_minor: i64,
    pub currency: Currency,
}

impl Money {
    /// Creates a new [`Money`] value.
    #[must_use]
    pub const fn new(amount_minor: i64, currency: Currency) -> Self {
        Self {
            amount_minor,
            currency,
        }
    }

    /// Creates a zero-valued [`Money`] amount in `currency`.
    #[must_use]
    pub const fn zero(currency: Currency) -> Self {
        Self {
            amount_minor: 0,
            currency,
        }
    }

    /// Adds two [`Money`] values after verifying matching currencies and checking overflow.
    pub fn checked_add(&self, other: &Self) -> Result<Self> {
        self.ensure_same_currency(other)?;
        let amount_minor = self
            .amount_minor
            .checked_add(other.amount_minor)
            .ok_or(ValidationError::ArithmeticOverflow)?;
        Ok(Self {
            amount_minor,
            currency: self.currency.clone(),
        })
    }

    /// Subtracts `other` from `self` after verifying matching currencies and checking overflow.
    pub fn checked_sub(&self, other: &Self) -> Result<Self> {
        self.ensure_same_currency(other)?;
        let amount_minor = self
            .amount_minor
            .checked_sub(other.amount_minor)
            .ok_or(ValidationError::ArithmeticOverflow)?;
        Ok(Self {
            amount_minor,
            currency: self.currency.clone(),
        })
    }

    /// Multiplies the amount by an integer scalar using checked arithmetic.
    pub fn checked_mul(&self, factor: i64) -> Result<Self> {
        let amount_minor = self
            .amount_minor
            .checked_mul(factor)
            .ok_or(ValidationError::ArithmeticOverflow)?;
        Ok(Self {
            amount_minor,
            currency: self.currency.clone(),
        })
    }

    fn ensure_same_currency(&self, other: &Self) -> Result<()> {
        if self.currency != other.currency {
            return Err(SubsSlayerError::Validation(
                ValidationError::CurrencyMismatch {
                    expected: self.currency.as_str().to_owned(),
                    actual: other.currency.as_str().to_owned(),
                },
            ));
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn currency_normalizes_and_validates() {
        let usd = Currency::new(" usd ").expect("usd should be valid");
        assert_eq!(usd.as_str(), "USD");
        assert_eq!(usd.default_decimal_places(), 2);

        assert!(Currency::new("US").is_err());
        assert!(Currency::new("USDD").is_err());
        assert!(Currency::new("U$D").is_err());
        assert!(Currency::new("123").is_err());
    }

    #[test]
    fn money_checked_arithmetic_enforces_currency_and_overflow() {
        let usd = Currency::new("USD").unwrap();
        let eur = Currency::new("EUR").unwrap();

        let a = Money::new(999, usd.clone());
        let b = Money::new(501, usd.clone());
        assert_eq!(a.checked_add(&b).unwrap().amount_minor, 1500);
        assert_eq!(a.checked_sub(&b).unwrap().amount_minor, 498);

        let c = Money::new(100, eur);
        let err = a.checked_add(&c).unwrap_err();
        assert!(matches!(
            err,
            SubsSlayerError::Validation(ValidationError::CurrencyMismatch { .. })
        ));

        let max = Money::new(i64::MAX, usd);
        assert!(matches!(
            max.checked_add(&b).unwrap_err(),
            SubsSlayerError::Validation(ValidationError::ArithmeticOverflow)
        ));
    }
}
