use crate::cache::{collection_fast_stamp, CollectionFastStamp};
use crate::chat_summaries::sqlite_storage_path;
use crate::projection::{project_row, selected_nested_fields};
use marinara_core::{AppError, AppResult};
use rusqlite::{params, Connection, OptionalExtension};
use serde_json::{Map, Value};
use std::collections::HashSet;
use std::fs;
use std::path::Path;

const MESSAGES_READ_MODEL_SCHEMA_VERSION: i64 = 1;
const MESSAGES_SOURCE_KEY: &str = "messages_read_model.source_stamp";
const MESSAGES_SCHEMA_KEY: &str = "messages_read_model.schema_version";

pub(crate) fn message_source_stamp(path: &Path) -> AppResult<Option<String>> {
    Ok(collection_fast_stamp(path)?.map(format_fast_stamp))
}

pub(crate) fn message_read_model_current(
    root: &Path,
    source_stamp: Option<&str>,
) -> AppResult<bool> {
    let Some(source_stamp) = source_stamp else {
        return Ok(false);
    };
    let path = sqlite_storage_path(root);
    if !path.exists() {
        return Ok(false);
    }
    let conn = open_message_read_model_connection(root)?;
    let stored_stamp = storage_meta_value(&conn, MESSAGES_SOURCE_KEY)?;
    Ok(stored_stamp.as_deref() == Some(source_stamp))
}

pub(crate) fn rebuild_message_read_model(
    root: &Path,
    source_stamp: Option<&str>,
    rows: &[Value],
) -> AppResult<()> {
    let Some(source_stamp) = source_stamp else {
        return clear_message_read_model(root);
    };
    let mut conn = open_message_read_model_connection(root)?;
    let tx = conn.transaction().map_err(sqlite_error)?;
    tx.execute("DELETE FROM messages_read_model", [])
        .map_err(sqlite_error)?;
    {
        let mut insert = tx
            .prepare(
                "INSERT OR REPLACE INTO messages_read_model \
                 (id, chat_id, created_at, row_order, payload) \
                 VALUES (?1, ?2, ?3, ?4, ?5)",
            )
            .map_err(sqlite_error)?;
        for (index, row) in rows.iter().enumerate() {
            let Some(id) = row.get("id").and_then(Value::as_str) else {
                continue;
            };
            let Some(chat_id) = row.get("chatId").and_then(Value::as_str) else {
                continue;
            };
            insert
                .execute(params![
                    id,
                    chat_id,
                    row.get("createdAt").and_then(Value::as_str).unwrap_or(""),
                    index as i64,
                    serde_json::to_string(row)?,
                ])
                .map_err(sqlite_error)?;
        }
    }
    set_storage_meta_value(&tx, MESSAGES_SOURCE_KEY, source_stamp)?;
    set_storage_meta_value(
        &tx,
        MESSAGES_SCHEMA_KEY,
        &MESSAGES_READ_MODEL_SCHEMA_VERSION.to_string(),
    )?;
    tx.commit().map_err(sqlite_error)
}

pub(crate) fn list_messages_for_chat_from_read_model(
    root: &Path,
    chat_id: &str,
) -> AppResult<Vec<Value>> {
    let conn = open_message_read_model_connection(root)?;
    let mut statement = conn
        .prepare(
            "SELECT payload FROM messages_read_model \
             WHERE chat_id = ?1 ORDER BY row_order ASC",
        )
        .map_err(sqlite_error)?;
    let payloads = statement
        .query_map(params![chat_id], |row| row.get::<_, String>(0))
        .map_err(sqlite_error)?
        .collect::<Result<Vec<_>, _>>()
        .map_err(sqlite_error)?;
    payloads
        .into_iter()
        .map(|payload| Ok(serde_json::from_str::<Value>(&payload)?))
        .collect()
}

pub(crate) fn list_messages_for_chat_projected_from_read_model(
    root: &Path,
    chat_id: &str,
    fields: &[String],
    field_selections: &Map<String, Value>,
) -> AppResult<Vec<Value>> {
    let field_set = fields.iter().cloned().collect::<HashSet<_>>();
    let nested_field_sets = selected_nested_fields(field_selections);
    let rows = list_messages_for_chat_from_read_model(root, chat_id)?;
    Ok(rows
        .into_iter()
        .map(|row| project_row(row, &field_set, &nested_field_sets))
        .collect())
}

pub(crate) fn list_message_ids_for_chat_from_read_model(
    root: &Path,
    chat_id: &str,
) -> AppResult<Vec<Value>> {
    let conn = open_message_read_model_connection(root)?;
    let mut statement = conn
        .prepare(
            "SELECT id FROM messages_read_model \
             WHERE chat_id = ?1 ORDER BY row_order ASC",
        )
        .map_err(sqlite_error)?;
    let ids = statement
        .query_map(params![chat_id], |row| row.get::<_, String>(0))
        .map_err(sqlite_error)?
        .collect::<Result<Vec<_>, _>>()
        .map_err(sqlite_error)?;
    Ok(ids
        .into_iter()
        .map(|id| {
            let mut object = Map::new();
            object.insert("id".to_string(), Value::String(id));
            Value::Object(object)
        })
        .collect())
}

pub(crate) fn clear_message_read_model(root: &Path) -> AppResult<()> {
    let path = sqlite_storage_path(root);
    if !path.exists() {
        return Ok(());
    }
    let conn = open_message_read_model_connection(root)?;
    conn.execute("DELETE FROM messages_read_model", [])
        .map_err(sqlite_error)?;
    conn.execute(
        "DELETE FROM storage_meta WHERE key = ?1",
        params![MESSAGES_SOURCE_KEY],
    )
    .map_err(sqlite_error)?;
    Ok(())
}

fn open_message_read_model_connection(root: &Path) -> AppResult<Connection> {
    let path = sqlite_storage_path(root);
    match open_message_read_model_connection_once(&path) {
        Ok(conn) => Ok(conn),
        Err(first_error) => {
            let _ = fs::remove_file(&path);
            open_message_read_model_connection_once(&path).map_err(|second_error| {
                AppError::new(
                    "storage_sqlite_error",
                    format!(
                        "Could not open message read model: {}; retry after rebuild failed: {}",
                        first_error.message, second_error.message
                    ),
                )
            })
        }
    }
}

fn open_message_read_model_connection_once(path: &Path) -> AppResult<Connection> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }
    let conn = Connection::open(path).map_err(sqlite_error)?;
    conn.pragma_update(None, "journal_mode", "WAL")
        .map_err(sqlite_error)?;
    conn.pragma_update(None, "foreign_keys", "ON")
        .map_err(sqlite_error)?;
    ensure_message_read_model_schema(&conn)?;
    Ok(conn)
}

fn ensure_message_read_model_schema(conn: &Connection) -> AppResult<()> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS storage_meta (
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS messages_read_model (
            id TEXT PRIMARY KEY,
            chat_id TEXT NOT NULL,
            created_at TEXT NOT NULL,
            row_order INTEGER NOT NULL,
            payload TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_messages_read_model_chat_order
            ON messages_read_model(chat_id, row_order);",
    )
    .map_err(sqlite_error)?;
    set_storage_meta_value(
        conn,
        MESSAGES_SCHEMA_KEY,
        &MESSAGES_READ_MODEL_SCHEMA_VERSION.to_string(),
    )
}

fn storage_meta_value(conn: &Connection, key: &str) -> AppResult<Option<String>> {
    conn.query_row(
        "SELECT value FROM storage_meta WHERE key = ?1",
        params![key],
        |row| row.get(0),
    )
    .optional()
    .map_err(sqlite_error)
}

fn set_storage_meta_value(conn: &Connection, key: &str, value: &str) -> AppResult<()> {
    conn.execute(
        "INSERT OR REPLACE INTO storage_meta (key, value) VALUES (?1, ?2)",
        params![key, value],
    )
    .map(|_| ())
    .map_err(sqlite_error)
}

fn format_fast_stamp(stamp: CollectionFastStamp) -> String {
    format!(
        "{}:{}:{}",
        stamp.len, stamp.modified_nanos, stamp.sample_signature
    )
}

fn sqlite_error(error: rusqlite::Error) -> AppError {
    AppError::new("storage_sqlite_error", error.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::FileStorage;
    use serde_json::json;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn temp_root(tag: &str) -> std::path::PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let dir = std::env::temp_dir().join(format!(
            "de-koi-msg-rm-{tag}-{}-{nanos}",
            std::process::id()
        ));
        fs::create_dir_all(&dir).expect("create temp dir");
        dir
    }

    #[test]
    fn message_read_model_serves_chat_rows_projected_and_ids_in_order() {
        let root = temp_root("serve");
        let rows = vec![
            json!({"id": "m1", "chatId": "c1", "role": "user", "content": "hi", "createdAt": "2026-12-24T10:00:00Z"}),
            json!({"id": "m2", "chatId": "c2", "role": "user", "content": "other", "createdAt": "2026-12-24T10:01:00Z"}),
            json!({"id": "m3", "chatId": "c1", "role": "assistant", "content": "hello", "createdAt": "2026-12-24T10:02:00Z"}),
        ];

        assert!(!message_read_model_current(&root, Some("stamp-1")).expect("check current"));
        rebuild_message_read_model(&root, Some("stamp-1"), &rows).expect("rebuild");
        assert!(message_read_model_current(&root, Some("stamp-1")).expect("current after rebuild"));
        assert!(!message_read_model_current(&root, Some("stamp-2")).expect("stale on new stamp"));

        let c1 = list_messages_for_chat_from_read_model(&root, "c1").expect("list c1");
        assert_eq!(c1.len(), 2);
        assert_eq!(c1[0]["id"], "m1");
        assert_eq!(c1[1]["id"], "m3");

        let projected = list_messages_for_chat_projected_from_read_model(
            &root,
            "c1",
            &["id".to_string(), "content".to_string()],
            &Map::new(),
        )
        .expect("list projected");
        assert_eq!(projected.len(), 2);
        assert_eq!(projected[0], json!({"id": "m1", "content": "hi"}));
        assert_eq!(projected[1], json!({"id": "m3", "content": "hello"}));

        let ids = list_message_ids_for_chat_from_read_model(&root, "c1").expect("list ids");
        assert_eq!(ids, vec![json!({"id": "m1"}), json!({"id": "m3"})]);

        clear_message_read_model(&root).expect("clear");
        assert!(!message_read_model_current(&root, Some("stamp-1")).expect("cleared"));
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn file_storage_cold_message_reads_populate_and_refresh_sqlite_read_model() {
        let root = temp_root("integration");
        let storage = FileStorage::new(root.clone()).expect("open storage");
        storage
            .create(
                "messages",
                json!({"id": "m1", "chatId": "c1", "role": "user", "content": "first"}),
            )
            .expect("create m1");
        storage
            .create(
                "messages",
                json!({"id": "m2", "chatId": "c2", "role": "user", "content": "other"}),
            )
            .expect("create m2");
        storage
            .create(
                "messages",
                json!({"id": "m3", "chatId": "c1", "role": "assistant", "content": "second"}),
            )
            .expect("create m3");
        storage.flush().expect("flush created messages");

        // Reopen with a fresh FileStorage instance to force a cold read (empty in-memory cache).
        let cold = FileStorage::new(root.clone()).expect("reopen storage");
        let c1_rows = cold.list_messages_for_chat("c1").expect("cold list c1");
        assert_eq!(c1_rows.len(), 2);
        assert_eq!(c1_rows[0]["id"], "m1");
        assert_eq!(c1_rows[1]["id"], "m3");

        let db_path = sqlite_storage_path(&root);
        assert!(db_path.exists(), "sqlite read model should be created");

        // Corrupt the sqlite file and verify recovery rebuilds transparently.
        fs::write(&db_path, b"not-a-sqlite-db").expect("corrupt db");
        let recovered = FileStorage::new(root.clone())
            .expect("reopen after corrupt")
            .list_messages_for_chat_projected("c1", &["id".to_string()], &Map::new())
            .expect("recover projected");
        assert_eq!(recovered, vec![json!({"id": "m1"}), json!({"id": "m3"})]);

        // Mutate through FileStorage and confirm a fresh cold read sees the update.
        cold.patch("messages", "m3", json!({"content": "second-edited"}))
            .expect("patch m3");
        cold.flush().expect("flush patched message");
        let after_update = FileStorage::new(root.clone())
            .expect("reopen after update")
            .list_messages_for_chat("c1")
            .expect("cold list after update");
        assert_eq!(after_update[1]["content"], "second-edited");

        let _ = fs::remove_dir_all(&root);
    }
}
