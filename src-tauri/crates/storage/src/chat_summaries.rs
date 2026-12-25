use crate::cache::{collection_fast_stamp, CollectionFastStamp};
use crate::projection::{project_row, selected_nested_fields};
use marinara_core::{AppError, AppResult};
use rusqlite::{params, Connection, ErrorCode, OptionalExtension};
use serde_json::{Map, Value};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::io::ErrorKind;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, OnceLock, PoisonError};
use std::time::Duration;

const DB_FILE_NAME: &str = "storage.sqlite3";
const SQLITE_BUSY_TIMEOUT: Duration = Duration::from_millis(5000);
const CHAT_SUMMARIES_SCHEMA_VERSION: i64 = 1;
const CHAT_SUMMARIES_SOURCE_KEY: &str = "chat_summaries.source_stamp";
const CHAT_SUMMARIES_SCHEMA_KEY: &str = "chat_summaries.schema_version";

pub(crate) fn sqlite_storage_path(root: &Path) -> PathBuf {
    root.join(DB_FILE_NAME)
}

pub(crate) fn sqlite_lock(root: &Path) -> Arc<Mutex<()>> {
    static LOCKS: OnceLock<Mutex<HashMap<PathBuf, Arc<Mutex<()>>>>> = OnceLock::new();
    let canonical = fs::canonicalize(root).unwrap_or_else(|_| root.to_path_buf());
    let mut map = LOCKS
        .get_or_init(|| Mutex::new(HashMap::new()))
        .lock()
        .unwrap_or_else(PoisonError::into_inner);
    Arc::clone(
        map.entry(canonical)
            .or_insert_with(|| Arc::new(Mutex::new(()))),
    )
}

pub(crate) fn is_sqlite_corruption_error(error: &rusqlite::Error) -> bool {
    matches!(
        error,
        rusqlite::Error::SqliteFailure(
            rusqlite::ffi::Error {
                code: ErrorCode::DatabaseCorrupt | ErrorCode::NotADatabase,
                ..
            },
            _,
        )
    )
}

pub(crate) fn remove_sqlite_files(root: &Path) -> AppResult<()> {
    let base = sqlite_storage_path(root);
    let mut wal = base.as_os_str().to_os_string();
    wal.push("-wal");
    let mut shm = base.as_os_str().to_os_string();
    shm.push("-shm");
    for candidate in [base, PathBuf::from(wal), PathBuf::from(shm)] {
        match fs::remove_file(&candidate) {
            Ok(()) => {}
            Err(error) if error.kind() == ErrorKind::NotFound => {}
            Err(error) => return Err(error.into()),
        }
    }
    Ok(())
}

pub(crate) fn remove_all_sqlite_read_models(root: &Path) -> AppResult<()> {
    let lock = sqlite_lock(root);
    let _guard = lock.lock().unwrap_or_else(PoisonError::into_inner);
    remove_sqlite_files(root)
}

pub(crate) fn open_sqlite_connection_locked<F>(
    root: &Path,
    label: &str,
    init_schema: F,
) -> AppResult<Connection>
where
    F: Fn(&Connection) -> Result<(), rusqlite::Error>,
{
    let path = sqlite_storage_path(root);
    match open_sqlite_connection_once(&path, &init_schema) {
        Ok(conn) => Ok(conn),
        Err(first_error) if is_sqlite_corruption_error(&first_error) => {
            let _ = remove_sqlite_files(root);
            open_sqlite_connection_once(&path, &init_schema).map_err(|second_error| {
                AppError::new(
                    "storage_sqlite_error",
                    format!(
                        "Could not open {label}: {first_error}; retry after rebuild failed: {second_error}"
                    ),
                )
            })
        }
        Err(error) => Err(sqlite_error(error)),
    }
}

fn open_sqlite_connection_once<F>(
    path: &Path,
    init_schema: &F,
) -> Result<Connection, rusqlite::Error>
where
    F: Fn(&Connection) -> Result<(), rusqlite::Error>,
{
    if let Some(parent) = path.parent() {
        let _ = fs::create_dir_all(parent);
    }
    let conn = Connection::open(path)?;
    conn.busy_timeout(SQLITE_BUSY_TIMEOUT)?;
    conn.pragma_update(None, "foreign_keys", "ON")?;
    init_schema(&conn)?;
    Ok(conn)
}

pub(crate) fn sqlite_schema_version_matches(
    conn: &Connection,
    schema_key: &str,
    expected_version: i64,
) -> Result<bool, rusqlite::Error> {
    let exists: Option<i64> = conn
        .query_row(
            "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'storage_meta'",
            [],
            |row| row.get(0),
        )
        .optional()?;
    if exists.is_none() {
        return Ok(false);
    }
    let stored: Option<String> = conn
        .query_row(
            "SELECT value FROM storage_meta WHERE key = ?1",
            params![schema_key],
            |row| row.get(0),
        )
        .optional()?;
    Ok(stored.as_deref() == Some(&expected_version.to_string()))
}

pub(crate) fn chat_summary_source_stamp(path: &Path) -> AppResult<Option<String>> {
    Ok(collection_fast_stamp(path)?.map(format_fast_stamp))
}

fn chat_summary_read_model_current_locked(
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
    let conn = open_chat_summary_connection_locked(root)?;
    let stored_stamp = storage_meta_value(&conn, CHAT_SUMMARIES_SOURCE_KEY)?;
    Ok(stored_stamp.as_deref() == Some(source_stamp))
}

pub(crate) fn read_or_rebuild_chat_summaries<F>(
    root: &Path,
    source_stamp: &str,
    fields: &[String],
    field_selections: &Map<String, Value>,
    descending: bool,
    limit: Option<usize>,
    load_rows: F,
) -> AppResult<Vec<Value>>
where
    F: FnOnce() -> AppResult<(Vec<Value>, Option<String>)>,
{
    let lock = sqlite_lock(root);
    let guard = lock.lock().unwrap_or_else(PoisonError::into_inner);
    let _guard = if !chat_summary_read_model_current_locked(root, Some(source_stamp))? {
        drop(guard);
        let (rows, refreshed_stamp) = load_rows()?;
        let guard = lock.lock().unwrap_or_else(PoisonError::into_inner);
        let effective_stamp = refreshed_stamp.as_deref().or(Some(source_stamp));
        if !chat_summary_read_model_current_locked(root, effective_stamp)? {
            rebuild_chat_summary_read_model_locked(root, effective_stamp, &rows)?;
        }
        guard
    } else {
        guard
    };
    list_chat_summaries_from_read_model_locked(root, fields, field_selections, descending, limit)
}

fn list_chat_summaries_from_read_model_locked(
    root: &Path,
    fields: &[String],
    field_selections: &Map<String, Value>,
    descending: bool,
    limit: Option<usize>,
) -> AppResult<Vec<Value>> {
    let conn = open_chat_summary_connection_locked(root)?;
    let direction = if descending { "DESC" } else { "ASC" };
    let sql = match limit {
        Some(_) => format!(
            "SELECT payload FROM chat_summaries ORDER BY updated_at {direction}, row_order ASC LIMIT ?1"
        ),
        None => format!(
            "SELECT payload FROM chat_summaries ORDER BY updated_at {direction}, row_order ASC"
        ),
    };
    let mut statement = conn.prepare(&sql).map_err(sqlite_error)?;
    let payloads = match limit {
        Some(limit) => statement
            .query_map(params![limit as i64], |row| row.get::<_, String>(0))
            .map_err(sqlite_error)?
            .collect::<Result<Vec<_>, _>>()
            .map_err(sqlite_error)?,
        None => statement
            .query_map([], |row| row.get::<_, String>(0))
            .map_err(sqlite_error)?
            .collect::<Result<Vec<_>, _>>()
            .map_err(sqlite_error)?,
    };
    let field_set = fields.iter().cloned().collect::<HashSet<_>>();
    let nested_field_sets = selected_nested_fields(field_selections);
    payloads
        .into_iter()
        .map(|payload| {
            let row = serde_json::from_str::<Value>(&payload)?;
            Ok(project_row(row, &field_set, &nested_field_sets))
        })
        .collect()
}

pub(crate) fn rebuild_chat_summary_read_model(
    root: &Path,
    source_stamp: Option<&str>,
    rows: &[Value],
) -> AppResult<()> {
    let lock = sqlite_lock(root);
    let _guard = lock.lock().unwrap_or_else(PoisonError::into_inner);
    rebuild_chat_summary_read_model_locked(root, source_stamp, rows)
}

fn rebuild_chat_summary_read_model_locked(
    root: &Path,
    source_stamp: Option<&str>,
    rows: &[Value],
) -> AppResult<()> {
    let Some(source_stamp) = source_stamp else {
        return remove_chat_summary_read_model_locked(root);
    };
    let mut conn = open_chat_summary_connection_locked(root)?;
    let tx = conn.transaction().map_err(sqlite_error)?;
    tx.execute("DELETE FROM chat_summaries", [])
        .map_err(sqlite_error)?;
    {
        let mut insert = tx
            .prepare(
                "INSERT OR REPLACE INTO chat_summaries \
                 (id, updated_at, created_at, row_order, payload) \
                 VALUES (?1, ?2, ?3, ?4, ?5)",
            )
            .map_err(sqlite_error)?;
        for (index, row) in rows.iter().enumerate() {
            let Some(id) = row.get("id").and_then(Value::as_str) else {
                continue;
            };
            insert
                .execute(params![
                    id,
                    row.get("updatedAt").and_then(Value::as_str).unwrap_or(""),
                    row.get("createdAt").and_then(Value::as_str).unwrap_or(""),
                    index as i64,
                    serde_json::to_string(row)?,
                ])
                .map_err(sqlite_error)?;
        }
    }
    set_storage_meta_value(&tx, CHAT_SUMMARIES_SOURCE_KEY, source_stamp)?;
    set_storage_meta_value(
        &tx,
        CHAT_SUMMARIES_SCHEMA_KEY,
        &CHAT_SUMMARIES_SCHEMA_VERSION.to_string(),
    )?;
    tx.commit().map_err(sqlite_error)
}

pub(crate) fn upsert_chat_summary_if_current(
    root: &Path,
    source_stamp: Option<&str>,
    row: &Value,
) -> AppResult<()> {
    let Some(source_stamp) = source_stamp else {
        return Ok(());
    };
    let Some(id) = row.get("id").and_then(Value::as_str) else {
        return Ok(());
    };
    let path = sqlite_storage_path(root);
    if !path.exists() {
        return Ok(());
    }
    let lock = sqlite_lock(root);
    let _guard = lock.lock().unwrap_or_else(PoisonError::into_inner);
    let conn = open_chat_summary_connection_locked(root)?;
    if storage_meta_value(&conn, CHAT_SUMMARIES_SOURCE_KEY)?.as_deref() != Some(source_stamp) {
        return Ok(());
    }
    let row_order = conn
        .query_row(
            "SELECT COALESCE(MAX(row_order), -1) + 1 FROM chat_summaries",
            [],
            |result| result.get::<_, i64>(0),
        )
        .map_err(sqlite_error)?;
    conn.execute(
        "INSERT OR REPLACE INTO chat_summaries \
         (id, updated_at, created_at, row_order, payload) \
         VALUES (?1, ?2, ?3, ?4, ?5)",
        params![
            id,
            row.get("updatedAt").and_then(Value::as_str).unwrap_or(""),
            row.get("createdAt").and_then(Value::as_str).unwrap_or(""),
            row_order,
            serde_json::to_string(row)?,
        ],
    )
    .map_err(sqlite_error)?;
    Ok(())
}

pub(crate) fn delete_chat_summaries_if_current(
    root: &Path,
    source_stamp: Option<&str>,
    ids: &[String],
) -> AppResult<()> {
    let Some(source_stamp) = source_stamp else {
        return Ok(());
    };
    if ids.is_empty() {
        return Ok(());
    }
    let path = sqlite_storage_path(root);
    if !path.exists() {
        return Ok(());
    }
    let lock = sqlite_lock(root);
    let _guard = lock.lock().unwrap_or_else(PoisonError::into_inner);
    let mut conn = open_chat_summary_connection_locked(root)?;
    if storage_meta_value(&conn, CHAT_SUMMARIES_SOURCE_KEY)?.as_deref() != Some(source_stamp) {
        return Ok(());
    }
    let tx = conn.transaction().map_err(sqlite_error)?;
    {
        let mut delete_stmt = tx
            .prepare("DELETE FROM chat_summaries WHERE id = ?1")
            .map_err(sqlite_error)?;
        for id in ids {
            delete_stmt.execute(params![id]).map_err(sqlite_error)?;
        }
    }
    tx.commit().map_err(sqlite_error)
}

pub(crate) fn remove_chat_summary_read_model(root: &Path) -> AppResult<()> {
    let lock = sqlite_lock(root);
    let _guard = lock.lock().unwrap_or_else(PoisonError::into_inner);
    remove_chat_summary_read_model_locked(root)
}

fn remove_chat_summary_read_model_locked(root: &Path) -> AppResult<()> {
    let path = sqlite_storage_path(root);
    if !path.exists() {
        return Ok(());
    }
    let mut conn = open_chat_summary_connection_locked(root)?;
    let tx = conn.transaction().map_err(sqlite_error)?;
    tx.execute(
        "DELETE FROM storage_meta WHERE key = ?1",
        params![CHAT_SUMMARIES_SOURCE_KEY],
    )
    .map_err(sqlite_error)?;
    tx.execute("DELETE FROM chat_summaries", [])
        .map_err(sqlite_error)?;
    tx.commit().map_err(sqlite_error)?;
    Ok(())
}

fn open_chat_summary_connection_locked(root: &Path) -> AppResult<Connection> {
    open_sqlite_connection_locked(root, "chat summary read model", ensure_chat_summary_schema)
}

fn ensure_chat_summary_schema(conn: &Connection) -> Result<(), rusqlite::Error> {
    if sqlite_schema_version_matches(
        conn,
        CHAT_SUMMARIES_SCHEMA_KEY,
        CHAT_SUMMARIES_SCHEMA_VERSION,
    )? {
        return Ok(());
    }
    conn.pragma_update(None, "journal_mode", "WAL")?;
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS storage_meta (
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS chat_summaries (
            id TEXT PRIMARY KEY,
            updated_at TEXT NOT NULL,
            created_at TEXT NOT NULL,
            row_order INTEGER NOT NULL,
            payload TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_chat_summaries_updated_at
            ON chat_summaries(updated_at, row_order);",
    )?;
    conn.execute(
        "INSERT OR REPLACE INTO storage_meta (key, value) VALUES (?1, ?2)",
        params![
            CHAT_SUMMARIES_SCHEMA_KEY,
            CHAT_SUMMARIES_SCHEMA_VERSION.to_string(),
        ],
    )?;
    Ok(())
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
