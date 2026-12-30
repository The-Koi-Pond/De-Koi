use chrono::{DateTime, Local, NaiveDate, NaiveDateTime, NaiveTime, TimeZone, Utc};
use regex::Regex;
use serde_json::{json, Value};
use std::sync::LazyLock;

const LOCAL_DATETIME_FORMATS: &[&str] = &[
    "%Y-%m-%dT%H:%M:%S%.f",
    "%Y-%m-%dT%H:%M:%S",
    "%Y-%m-%dT%H:%M",
    "%Y-%m-%d %H:%M:%S%.f",
    "%Y-%m-%d %H:%M:%S",
    "%Y-%m-%d %H:%M",
    "%Y/%m/%dT%H:%M:%S%.f",
    "%Y/%m/%dT%H:%M:%S",
    "%Y/%m/%dT%H:%M",
    "%Y/%m/%d %H:%M:%S%.f",
    "%Y/%m/%d %H:%M:%S",
    "%Y/%m/%d %H:%M",
    "%m/%d/%Y %H:%M:%S%.f",
    "%m/%d/%Y %H:%M:%S",
    "%m/%d/%Y %H:%M",
    "%m/%d/%Y, %H:%M:%S",
    "%m/%d/%Y, %H:%M",
    "%m/%d/%Y %I:%M:%S %p",
    "%m/%d/%Y %I:%M %p",
    "%m/%d/%Y, %I:%M:%S %p",
    "%m/%d/%Y, %I:%M %p",
    "%B %d, %Y %H:%M:%S%.f",
    "%B %d, %Y %H:%M:%S",
    "%B %d, %Y %H:%M",
    "%B %d, %Y %I:%M:%S %p",
    "%B %d, %Y %I:%M %p",
    "%B %d, %Y %I:%M:%S%p",
    "%B %d, %Y %I:%M%p",
    "%B %d, %Y, %H:%M:%S",
    "%B %d, %Y, %H:%M",
    "%B %d, %Y, %I:%M:%S %p",
    "%B %d, %Y, %I:%M %p",
    "%b %d, %Y %H:%M:%S%.f",
    "%b %d, %Y %H:%M:%S",
    "%b %d, %Y %H:%M",
    "%b %d, %Y %I:%M:%S %p",
    "%b %d, %Y %I:%M %p",
    "%b %d, %Y %I:%M:%S%p",
    "%b %d, %Y %I:%M%p",
    "%b %d, %Y, %H:%M:%S",
    "%b %d, %Y, %H:%M",
    "%b %d, %Y, %I:%M:%S %p",
    "%b %d, %Y, %I:%M %p",
];

const LOCAL_DATE_FORMATS: &[&str] = &["%m/%d/%Y", "%B %d, %Y", "%b %d, %Y"];

static LEGACY_LOOSE_TIMESTAMP_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(
        r"(?i)^(\d{4})-(\d{1,2})-(\d{1,2})(?:\s*@\s*|\s+)(\d{1,2})h\s*(\d{1,2})m\s*(\d{1,2})s(?:\s*(\d{1,3})\s*(?:ms)?)?$",
    )
    .expect("legacy loose timestamp regex should compile")
});

fn epoch_millis_to_rfc3339(millis: i64) -> Option<String> {
    DateTime::<Utc>::from_timestamp_millis(millis).map(|dt| dt.to_rfc3339())
}

fn local_naive_to_utc_rfc3339(naive: NaiveDateTime) -> Option<String> {
    Local
        .from_local_datetime(&naive)
        .earliest()
        .or_else(|| Local.from_local_datetime(&naive).latest())
        .map(|dt| dt.with_timezone(&Utc).to_rfc3339())
}

fn parse_legacy_loose_timestamp(raw: &str) -> Option<String> {
    let captures = LEGACY_LOOSE_TIMESTAMP_RE.captures(raw)?;
    let year = captures.get(1)?.as_str().parse::<i32>().ok()?;
    let month = captures.get(2)?.as_str().parse::<u32>().ok()?;
    let day = captures.get(3)?.as_str().parse::<u32>().ok()?;
    let hour = captures.get(4)?.as_str().parse::<u32>().ok()?;
    let minute = captures.get(5)?.as_str().parse::<u32>().ok()?;
    let second = captures.get(6)?.as_str().parse::<u32>().ok()?;
    let millis = match captures.get(7) {
        Some(ms) => ms.as_str().parse::<u32>().ok()?,
        None => 0,
    };
    let date = NaiveDate::from_ymd_opt(year, month, day)?;
    let time = NaiveTime::from_hms_milli_opt(hour, minute, second, millis)?;
    let naive = NaiveDateTime::new(date, time);
    Some(Utc.from_utc_datetime(&naive).to_rfc3339())
}

fn parse_trusted_timestamp(value: &Value) -> Option<String> {
    match value {
        Value::Number(num) => {
            if let Some(int_val) = num.as_i64() {
                let millis = if int_val.abs() < 1_000_000_000_000 {
                    int_val.checked_mul(1000)?
                } else {
                    int_val
                };
                return epoch_millis_to_rfc3339(millis);
            }
            let float_val = num.as_f64().filter(|n| n.is_finite())?;
            if float_val.abs() > 8.64e15 {
                return None;
            }
            let millis = if float_val.abs() < 1e12 {
                (float_val * 1000.0).round() as i64
            } else {
                float_val.round() as i64
            };
            epoch_millis_to_rfc3339(millis)
        }
        Value::String(raw) => parse_trusted_timestamp_str(raw),
        _ => None,
    }
}

fn parse_trusted_timestamp_str(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }

    if trimmed.len() >= 10 && trimmed.bytes().all(|byte| byte.is_ascii_digit()) {
        let numeric = trimmed.parse::<i64>().ok()?;
        let millis = if trimmed.len() <= 10 {
            numeric.checked_mul(1000)?
        } else {
            numeric
        };
        return epoch_millis_to_rfc3339(millis);
    }

    if let Ok(parsed) = DateTime::parse_from_rfc3339(trimmed) {
        return Some(parsed.with_timezone(&Utc).to_rfc3339());
    }

    if let Ok(parsed) = DateTime::parse_from_rfc2822(trimmed) {
        return Some(parsed.with_timezone(&Utc).to_rfc3339());
    }

    for format in LOCAL_DATETIME_FORMATS {
        if let Ok(naive) = NaiveDateTime::parse_from_str(trimmed, format) {
            return local_naive_to_utc_rfc3339(naive);
        }
    }

    if let Some(naive) = NaiveDate::parse_from_str(trimmed, "%Y-%m-%d")
        .ok()
        .and_then(|date| date.and_hms_opt(0, 0, 0))
    {
        return Some(Utc.from_utc_datetime(&naive).to_rfc3339());
    }

    for format in LOCAL_DATE_FORMATS {
        if let Some(naive) = NaiveDate::parse_from_str(trimmed, format)
            .ok()
            .and_then(|date| date.and_hms_opt(0, 0, 0))
        {
            return local_naive_to_utc_rfc3339(naive);
        }
    }

    parse_legacy_loose_timestamp(trimmed)
}

fn timestamp_overrides_from_value_inner(value: &Value, depth: u8) -> Option<(String, String)> {
    if depth > 2 {
        return None;
    }
    match value {
        Value::Object(map) => {
            let created = map.get("createdAt").and_then(parse_trusted_timestamp);
            let updated = map.get("updatedAt").and_then(parse_trusted_timestamp);
            match (created, updated) {
                (Some(created), Some(updated)) => Some((created, updated)),
                (Some(created), None) => Some((created.clone(), created)),
                (None, Some(updated)) => Some((updated.clone(), updated)),
                (None, None) => None,
            }
        }
        Value::Number(_) => parse_trusted_timestamp(value).map(|ts| (ts.clone(), ts)),
        Value::String(raw) => {
            if let Some(ts) = parse_trusted_timestamp_str(raw) {
                return Some((ts.clone(), ts));
            }
            let trimmed = raw.trim();
            if trimmed.is_empty() {
                return None;
            }
            let parsed = serde_json::from_str::<Value>(trimmed).ok()?;
            if matches!(parsed, Value::Object(_) | Value::String(_)) {
                timestamp_overrides_from_value_inner(&parsed, depth + 1)
            } else {
                None
            }
        }
        _ => None,
    }
}

pub(super) fn timestamp_overrides_from_value(value: Option<&Value>) -> Option<(String, String)> {
    let value = value?;
    timestamp_overrides_from_value_inner(value, 0)
}

fn object_timestamps(source: &Value) -> Option<(String, String)> {
    let created = source.get("createdAt");
    let updated = source.get("updatedAt");
    if created.is_none() && updated.is_none() {
        return None;
    }
    timestamp_overrides_from_value(Some(&json!({
        "createdAt": created.cloned().unwrap_or(Value::Null),
        "updatedAt": updated.cloned().unwrap_or(Value::Null),
    })))
}

pub(super) fn apply_timestamp_overrides(record: &mut Value, body: &Value, payload: &Value) {
    let resolved = timestamp_overrides_from_value(
        body.get("timestampOverrides")
            .or_else(|| body.get("__timestampOverrides")),
    )
    .or_else(|| object_timestamps(body))
    .or_else(|| {
        timestamp_overrides_from_value(
            payload
                .get("timestampOverrides")
                .or_else(|| payload.get("__timestampOverrides")),
        )
    })
    .or_else(|| {
        payload
            .get("metadata")
            .and_then(|metadata| metadata.get("timestamps"))
            .and_then(|timestamps| timestamp_overrides_from_value(Some(timestamps)))
    });

    if let (Some((created_at, updated_at)), Some(object)) = (resolved, record.as_object_mut()) {
        object.insert("createdAt".to_string(), Value::String(created_at));
        object.insert("updatedAt".to_string(), Value::String(updated_at));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_invalid_timestamp_strings() {
        for raw in [
            "",
            "   ",
            "not-a-timestamp",
            "12345",
            "2024-13-45",
            "2024-06-32 @12h 00m 00s",
            "2024-06-13 @25h 00m 00s",
        ] {
            assert_eq!(
                timestamp_overrides_from_value(Some(&json!(raw))),
                None,
                "invalid timestamp {raw:?} should be rejected"
            );
        }
    }

    #[test]
    fn parses_rfc_and_numeric_timestamps() {
        let expected = "2024-06-13T12:34:56+00:00".to_string();
        assert_eq!(
            timestamp_overrides_from_value(Some(&json!("2024-06-13T12:34:56Z"))),
            Some((expected.clone(), expected.clone()))
        );
        assert_eq!(
            timestamp_overrides_from_value(Some(&json!("2024-06-13T14:34:56+02:00"))),
            Some((expected.clone(), expected.clone()))
        );
        assert_eq!(
            timestamp_overrides_from_value(Some(&json!("Thu, 13 Jun 2024 12:34:56 +0000"))),
            Some((expected.clone(), expected.clone()))
        );
        assert_eq!(
            timestamp_overrides_from_value(Some(&json!(1_718_282_096_i64))),
            Some((expected.clone(), expected.clone()))
        );
        assert_eq!(
            timestamp_overrides_from_value(Some(&json!(1_718_282_096_000_i64))),
            Some((expected.clone(), expected.clone()))
        );
        assert_eq!(
            timestamp_overrides_from_value(Some(&json!("1718282096"))),
            Some((expected.clone(), expected.clone()))
        );
        assert_eq!(
            timestamp_overrides_from_value(Some(&json!("1718282096000"))),
            Some((expected.clone(), expected))
        );
    }

    #[test]
    fn parses_legacy_loose_timestamps() {
        assert_eq!(
            timestamp_overrides_from_value(Some(&json!("2024-6-13 @12h 34m 56s 789ms"))),
            Some((
                "2024-06-13T12:34:56.789+00:00".to_string(),
                "2024-06-13T12:34:56.789+00:00".to_string(),
            ))
        );
        assert_eq!(
            timestamp_overrides_from_value(Some(&json!("2026-06-01@12h00m00s"))),
            Some((
                "2026-06-01T12:00:00+00:00".to_string(),
                "2026-06-01T12:00:00+00:00".to_string(),
            ))
        );
        assert_eq!(
            timestamp_overrides_from_value(Some(&json!("2024-06-13 08h 05m 02s"))),
            Some((
                "2024-06-13T08:05:02+00:00".to_string(),
                "2024-06-13T08:05:02+00:00".to_string(),
            ))
        );
    }

    #[test]
    fn parses_common_local_and_utc_date_time_strings() {
        assert_eq!(
            timestamp_overrides_from_value(Some(&json!("2024-06-13"))),
            Some((
                "2024-06-13T00:00:00+00:00".to_string(),
                "2024-06-13T00:00:00+00:00".to_string(),
            ))
        );
        for sample in [
            "2024-06-13T12:34:56",
            "2024-06-13 12:34",
            "2024/06/13 12:34:56",
            "06/13/2024 01:30 PM",
            "June 13, 2024 12:34 PM",
            "Jun 13, 2024 12:34:56 pm",
            "06/13/2024",
            "June 13, 2024",
            "Jun 13, 2024",
        ] {
            let parsed = timestamp_overrides_from_value(Some(&json!(sample)));
            assert!(
                parsed.is_some(),
                "common date/time sample {sample:?} should parse"
            );
            let (created, updated) = parsed.unwrap();
            assert_eq!(created, updated);
            assert!(DateTime::parse_from_rfc3339(&created).is_ok());
        }
    }

    #[test]
    fn handles_partial_valid_object_and_json_string_fallback() {
        let created_only = timestamp_overrides_from_value(Some(&json!({
            "createdAt": "2024-06-13T12:34:56Z",
            "updatedAt": "invalid"
        })));
        assert_eq!(
            created_only,
            Some((
                "2024-06-13T12:34:56+00:00".to_string(),
                "2024-06-13T12:34:56+00:00".to_string(),
            ))
        );

        let updated_only = timestamp_overrides_from_value(Some(&json!({
            "createdAt": "invalid",
            "updatedAt": "2024-06-14T01:02:03Z"
        })));
        assert_eq!(
            updated_only,
            Some((
                "2024-06-14T01:02:03+00:00".to_string(),
                "2024-06-14T01:02:03+00:00".to_string(),
            ))
        );

        assert_eq!(
            timestamp_overrides_from_value(Some(&json!({
                "createdAt": "bad",
                "updatedAt": null
            }))),
            None
        );

        let encoded = json!({
            "createdAt": "2024-06-13T12:34:56Z",
            "updatedAt": "2024-06-14T01:02:03Z"
        })
        .to_string();
        assert_eq!(
            timestamp_overrides_from_value(Some(&Value::String(encoded))),
            Some((
                "2024-06-13T12:34:56+00:00".to_string(),
                "2024-06-14T01:02:03+00:00".to_string(),
            ))
        );
    }
}
