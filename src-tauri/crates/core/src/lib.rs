use serde::Serialize;
use serde_json::{Map, Value};
use std::fmt::{Display, Formatter};
use std::time::{SystemTime, UNIX_EPOCH};
use uuid::Uuid;

pub type AppResult<T> = Result<T, AppError>;

#[derive(Debug, Clone, Serialize)]
pub struct AppError {
    pub code: String,
    pub message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub details: Option<Value>,
}

impl AppError {
    pub fn new(code: impl Into<String>, message: impl Into<String>) -> Self {
        Self {
            code: code.into(),
            message: message.into(),
            details: None,
        }
    }

    pub fn with_details(
        code: impl Into<String>,
        message: impl Into<String>,
        details: impl Into<Value>,
    ) -> Self {
        Self {
            code: code.into(),
            message: message.into(),
            details: Some(details.into()),
        }
    }

    pub fn invalid_input(message: impl Into<String>) -> Self {
        Self::new("invalid_input", message)
    }

    pub fn not_found(message: impl Into<String>) -> Self {
        Self::new("not_found", message)
    }

    pub fn conflict(message: impl Into<String>) -> Self {
        Self::new("conflict", message)
    }

    pub fn io(error: std::io::Error) -> Self {
        Self {
            code: "io_error".to_string(),
            message: error.to_string(),
            details: Some(error.kind().to_string().into()),
        }
    }
}

impl Display for AppError {
    fn fmt(&self, f: &mut Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}: {}", self.code, self.message)
    }
}

impl std::error::Error for AppError {}

impl From<std::io::Error> for AppError {
    fn from(value: std::io::Error) -> Self {
        Self::io(value)
    }
}

impl From<serde_json::Error> for AppError {
    fn from(value: serde_json::Error) -> Self {
        Self::new("json_error", value.to_string())
    }
}

pub fn new_id() -> String {
    Uuid::new_v4().to_string()
}

pub fn now_millis() -> u128 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_millis())
        .unwrap_or_default()
}

pub fn now_iso() -> String {
    chrono::Utc::now().to_rfc3339()
}

pub fn ensure_object(value: Value) -> AppResult<Map<String, Value>> {
    match value {
        Value::Object(map) => Ok(map),
        Value::Null => Ok(Map::new()),
        _ => Err(AppError::invalid_input("Expected a JSON object payload")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn app_error_constructors_and_serialization_match_contract() {
        let basic = AppError::new("custom_code", "something went wrong");
        assert_eq!(basic.code, "custom_code");
        assert_eq!(basic.message, "something went wrong");
        assert!(basic.details.is_none());
        assert_eq!(basic.to_string(), "custom_code: something went wrong");
        let serialized = serde_json::to_value(&basic).expect("serialize error");
        assert_eq!(
            serialized,
            json!({ "code": "custom_code", "message": "something went wrong" })
        );

        let detailed = AppError::with_details("bad", "failed", json!({ "field": "name" }));
        let serialized_detailed = serde_json::to_value(&detailed).expect("serialize detailed");
        assert_eq!(
            serialized_detailed,
            json!({
                "code": "bad",
                "message": "failed",
                "details": { "field": "name" }
            })
        );

        assert_eq!(AppError::invalid_input("bad").code, "invalid_input");
        assert_eq!(AppError::not_found("missing").code, "not_found");
        assert_eq!(AppError::conflict("dup").code, "conflict");
    }

    #[test]
    fn app_error_conversions_from_io_and_json() {
        let io_err = std::io::Error::new(std::io::ErrorKind::NotFound, "no file");
        let app_err: AppError = io_err.into();
        assert_eq!(app_err.code, "io_error");
        assert_eq!(app_err.message, "no file");
        assert_eq!(
            app_err.details,
            Some(Value::String(std::io::ErrorKind::NotFound.to_string()))
        );

        let json_err = serde_json::from_str::<Value>("{bad").expect_err("invalid json");
        let app_json_err: AppError = json_err.into();
        assert_eq!(app_json_err.code, "json_error");
        assert!(app_json_err.details.is_none());
    }

    #[test]
    fn utility_functions_produce_expected_values() {
        let id1 = new_id();
        let id2 = new_id();
        assert_ne!(id1, id2);
        assert!(Uuid::parse_str(&id1).is_ok());

        assert!(now_millis() > 0);
        assert!(chrono::DateTime::parse_from_rfc3339(&now_iso()).is_ok());

        assert!(ensure_object(Value::Null)
            .expect("null becomes empty map")
            .is_empty());
        let map = ensure_object(json!({ "a": 1 })).expect("object preserved");
        assert_eq!(map.get("a"), Some(&json!(1)));
        let err = ensure_object(json!([1, 2])).expect_err("array rejected");
        assert_eq!(err.code, "invalid_input");
        assert_eq!(err.message, "Expected a JSON object payload");
    }
}
