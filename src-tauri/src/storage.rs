//! Local storage, path validation, dataset summaries, and gap detection.
//!
//! All filesystem access for datasets is rooted at a resolved data directory:
//!
//! 1. `QA_DATA_DIR` environment variable (data root containing `fixtures/` and `cache/`).
//! 2. `<ancestor>/data/fixtures` containing at least one `.json` file, walking ancestors
//!    of the current working directory and then the current executable.
//! 3. Fallback `<APPDATA>/com.toutais.quantatelier/data` (or `<LOCALAPPDATA>`), with
//!    `cache/` created on demand.

use std::collections::{BTreeMap, BTreeSet};
use std::fmt;
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

use serde::ser::SerializeSeq;
use serde::Serializer;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

/// Supported timeframes in canonical display/sort order.
pub const TIMEFRAMES: [&str; 4] = ["15m", "1h", "4h", "1d"];

/// Bar interval in milliseconds for each supported timeframe.
pub const TIMEFRAME_MS: [(&str, i64); 4] = [
    ("15m", 15 * 60 * 1000),
    ("1h", 60 * 60 * 1000),
    ("4h", 4 * 60 * 60 * 1000),
    ("1d", 24 * 60 * 60 * 1000),
];

/// Look up the bar interval in milliseconds for a supported timeframe.
pub fn timeframe_ms(timeframe: &str) -> Option<i64> {
    TIMEFRAME_MS
        .iter()
        .find(|(name, _)| *name == timeframe)
        .map(|(_, ms)| *ms)
}

/// Sort rank for timeframes: `15m, 1h, 4h, 1d` then unknown.
pub fn timeframe_rank(timeframe: &str) -> usize {
    TIMEFRAMES
        .iter()
        .position(|name| *name == timeframe)
        .unwrap_or(99)
}

/// Error body serialized inside the `error` envelope.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct ApiErrorBody {
    pub code: String,
    pub message: String,
}

/// Error envelope returned by every Tauri command: `{"error":{"code":"...","message":"..."}}`.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct ApiErrorEnvelope {
    pub error: ApiErrorBody,
}

impl ApiErrorEnvelope {
    pub fn new(code: impl Into<String>, message: impl Into<String>) -> Self {
        Self {
            error: ApiErrorBody {
                code: code.into(),
                message: message.into(),
            },
        }
    }

    pub fn invalid_params(message: impl Into<String>) -> Self {
        Self::new("invalid_params", message)
    }

    pub fn not_found(message: impl Into<String>) -> Self {
        Self::new("not_found", message)
    }

    pub fn upstream_unavailable(message: impl Into<String>) -> Self {
        Self::new("upstream_unavailable", message)
    }

    pub fn storage_error(message: impl Into<String>) -> Self {
        Self::new("storage_error", message)
    }
}

impl fmt::Display for ApiErrorEnvelope {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}: {}", self.error.code, self.error.message)
    }
}

impl std::error::Error for ApiErrorEnvelope {}

/// Convenience result type for command and helper functions.
pub type ApiResult<T> = Result<T, ApiErrorEnvelope>;

/// Compact dataset entry returned by `qa_list_datasets`.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct DatasetSummary {
    pub dataset_id: String,
    pub symbol: String,
    pub timeframe: String,
    pub start: i64,
    pub end: i64,
    pub bars: usize,
    pub has_funding: bool,
    pub source: String,
    pub origin: String,
    pub cached_copy: bool,
}

/// Directional OHLCV bar: open timestamp (ms) plus open/high/low/close/volume.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Bar {
    pub t: i64,
    pub o: f64,
    pub h: f64,
    pub l: f64,
    pub c: f64,
    pub v: f64,
}

impl Serialize for Bar {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        let mut seq = serializer.serialize_seq(Some(6))?;
        seq.serialize_element(&self.t)?;
        seq.serialize_element(&self.o)?;
        seq.serialize_element(&self.h)?;
        seq.serialize_element(&self.l)?;
        seq.serialize_element(&self.c)?;
        seq.serialize_element(&self.v)?;
        seq.end()
    }
}

/// One missing-bar gap between two consecutive bars.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct Gap {
    pub after: i64,
    pub before: i64,
    pub missing_bars: i64,
    pub from: i64,
    pub to: i64,
}

/// Missing-bar report matching `engine/data_fetcher.py` `gap_report`.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct GapReport {
    pub has_gaps: bool,
    pub missing_bars: i64,
    pub gaps: Vec<Gap>,
}

/// Convert a JSON value to an integer timestamp/limit, tolerating numeric strings.
pub(crate) fn value_to_i64(value: &Value) -> Option<i64> {
    match value {
        Value::Number(number) => {
            if let Some(i) = number.as_i64() {
                return Some(i);
            }
            if let Some(u) = number.as_u64() {
                return i64::try_from(u).ok();
            }
            number.as_f64().and_then(f64_to_i64)
        }
        Value::String(text) => {
            let trimmed = text.trim();
            trimmed
                .parse::<i64>()
                .ok()
                .or_else(|| trimmed.parse::<f64>().ok().and_then(f64_to_i64))
        }
        _ => None,
    }
}

fn f64_to_i64(value: f64) -> Option<i64> {
    // Stay within the exactly representable integer range for f64.
    const LIMIT: f64 = 9_007_199_254_740_992.0;
    if !value.is_finite() || value < -LIMIT || value > LIMIT {
        return None;
    }
    Some(value.trunc() as i64)
}

/// Convert a JSON value to a finite float, tolerating numeric strings.
pub(crate) fn value_to_f64(value: &Value) -> Option<f64> {
    match value {
        Value::Number(number) => number.as_f64().filter(|x| x.is_finite()),
        Value::String(text) => text.trim().parse::<f64>().ok().filter(|x| x.is_finite()),
        _ => None,
    }
}

/// Detect gaps between consecutive bars; mirrors `detect_missing_bars` in Python.
pub fn detect_missing_bars(bars: &[Bar], timeframe_ms: i64) -> GapReport {
    let mut gaps: Vec<Gap> = Vec::new();
    if timeframe_ms <= 0 || bars.len() < 2 {
        return GapReport {
            has_gaps: false,
            missing_bars: 0,
            gaps,
        };
    }
    for pair in bars.windows(2) {
        let prev_t = pair[0].t;
        let cur_t = pair[1].t;
        let diff = cur_t.saturating_sub(prev_t);
        if diff > timeframe_ms {
            let missing = diff / timeframe_ms - 1;
            if missing > 0 {
                gaps.push(Gap {
                    after: prev_t,
                    before: cur_t,
                    missing_bars: missing,
                    from: prev_t + timeframe_ms,
                    to: cur_t - timeframe_ms,
                });
            }
        }
    }
    let missing_bars = gaps.iter().map(|gap| gap.missing_bars).sum();
    GapReport {
        has_gaps: !gaps.is_empty(),
        missing_bars,
        gaps,
    }
}

/// Convenience wrapper resolving the timeframe string to milliseconds.
pub fn gap_report(bars: &[Bar], timeframe: &str) -> GapReport {
    let bar_ms = timeframe_ms(timeframe).unwrap_or(60 * 60 * 1000);
    detect_missing_bars(bars, bar_ms)
}

/// Reject any dataset id that is not `^[A-Za-z0-9_-]{1,128}$`.
///
/// This rejects empty strings, `.`, `..`, `/`, `\`, NUL, percent-encoded traversal,
/// and any id longer than 128 bytes.
pub fn validate_dataset_id(id: &str) -> ApiResult<()> {
    if id.is_empty() {
        return Err(ApiErrorEnvelope::invalid_params(
            "dataset_id must not be empty",
        ));
    }
    if id.len() > 128 {
        return Err(ApiErrorEnvelope::invalid_params(
            "dataset_id must be at most 128 characters",
        ));
    }
    if !id
        .bytes()
        .all(|byte| byte.is_ascii_alphanumeric() || byte == b'_' || byte == b'-')
    {
        return Err(ApiErrorEnvelope::invalid_params(format!(
            "invalid dataset_id: {id:?}"
        )));
    }
    Ok(())
}

/// Build a dataset JSON path inside `root/<subdir>` after validating the id.
fn dataset_path(root: &Path, subdir: &str, dataset_id: &str) -> ApiResult<PathBuf> {
    validate_dataset_id(dataset_id)?;
    let dir = root.join(subdir);
    let path = dir.join(format!("{dataset_id}.json"));
    // The validated id contains no separators, so the joined path is always a direct
    // child; keep the lexical containment check as defense in depth.
    if !path.starts_with(&dir) {
        return Err(ApiErrorEnvelope::invalid_params("invalid dataset path"));
    }
    Ok(path)
}

/// Check whether a directory contains at least one `.json` file.
fn has_fixture_json(fixtures_dir: &Path) -> bool {
    if !fixtures_dir.is_dir() {
        return false;
    }
    match fs::read_dir(fixtures_dir) {
        Ok(entries) => entries.flatten().any(|entry| {
            let path = entry.path();
            path.is_file() && path.extension().and_then(|ext| ext.to_str()) == Some("json")
        }),
        Err(_) => false,
    }
}

/// Walk filesystem ancestors looking for `<ancestor>/data/fixtures/*.json`.
fn find_data_dir_upwards(start: &Path) -> Option<PathBuf> {
    for ancestor in start.ancestors() {
        if ancestor.as_os_str().is_empty() {
            continue;
        }
        let data_dir = ancestor.join("data");
        if has_fixture_json(&data_dir.join("fixtures")) {
            return Some(data_dir);
        }
    }
    None
}

/// Pure implementation of data directory resolution, injectable for tests.
fn resolve_data_dir_impl(
    env_override: Option<&Path>,
    cwd: Option<&Path>,
    exe: Option<&Path>,
    appdata: Option<&Path>,
) -> PathBuf {
    if let Some(dir) = env_override {
        if !dir.as_os_str().is_empty() {
            return dir.to_path_buf();
        }
    }
    for start in [cwd, exe].into_iter().flatten() {
        if let Some(found) = find_data_dir_upwards(start) {
            return found;
        }
    }
    let fallback = match appdata {
        Some(base) if !base.as_os_str().is_empty() => {
            base.join("com.toutais.quantatelier").join("data")
        }
        _ => cwd
            .map(|dir| dir.join("data"))
            .unwrap_or_else(|| PathBuf::from("data")),
    };
    let _ = fs::create_dir_all(fallback.join("cache"));
    fallback
}

/// Resolve the active data directory once per command call.
pub fn resolve_data_dir() -> PathBuf {
    let env_override = std::env::var_os("QA_DATA_DIR")
        .filter(|value| !value.is_empty())
        .map(PathBuf::from);
    let cwd = std::env::current_dir().ok();
    let exe = std::env::current_exe().ok();
    let appdata = std::env::var_os("APPDATA")
        .filter(|value| !value.is_empty())
        .or_else(|| std::env::var_os("LOCALAPPDATA").filter(|value| !value.is_empty()))
        .map(PathBuf::from);
    resolve_data_dir_impl(
        env_override.as_deref(),
        cwd.as_deref(),
        exe.as_deref(),
        appdata.as_deref(),
    )
}

/// Read a JSON object from disk; malformed files and non-objects return `None`.
fn read_json_object(path: &Path) -> Option<serde_json::Map<String, Value>> {
    let text = fs::read_to_string(path).ok()?;
    let value: Value = serde_json::from_str(&text).ok()?;
    match value {
        Value::Object(map) => Some(map),
        _ => None,
    }
}

/// Load a raw Dataset JSON object, preferring fixtures over cache (Python parity).
pub fn load_dataset(root: &Path, dataset_id: &str) -> ApiResult<Value> {
    validate_dataset_id(dataset_id)
        .map_err(|_| ApiErrorEnvelope::not_found(format!("dataset not found: {dataset_id}")))?;
    for subdir in ["fixtures", "cache"] {
        let path = dataset_path(root, subdir, dataset_id)?;
        if !path.is_file() {
            continue;
        }
        if let Some(object) = read_json_object(&path) {
            return Ok(Value::Object(object));
        }
    }
    Err(ApiErrorEnvelope::not_found(format!(
        "dataset not found: {dataset_id}"
    )))
}

/// List `.json` files in a directory sorted by path (mirrors Python `sorted(glob)`).
fn json_files_in(dir: &Path) -> Vec<PathBuf> {
    let mut files = Vec::new();
    if let Ok(entries) = fs::read_dir(dir) {
        for entry in entries.flatten() {
            let path = entry.path();
            if path.is_file() && path.extension().and_then(|ext| ext.to_str()) == Some("json") {
                files.push(path);
            }
        }
    }
    files.sort();
    files
}

/// Derive dataset id from payload (`dataset_id` if non-empty string) or filename stem.
fn dataset_id_for(path: &Path, payload: &serde_json::Map<String, Value>) -> String {
    if let Some(id) = payload.get("dataset_id").and_then(Value::as_str) {
        if !id.is_empty() {
            return id.to_string();
        }
    }
    path.file_stem()
        .and_then(|stem| stem.to_str())
        .unwrap_or("")
        .to_string()
}

/// Build a compact summary from a dataset payload.
fn summarize_payload(
    dataset_id: String,
    payload: &serde_json::Map<String, Value>,
    origin: &str,
    cached_copy: bool,
) -> DatasetSummary {
    let bars = payload.get("bars").and_then(Value::as_array);
    let bars_len = bars.map(|rows| rows.len()).unwrap_or(0);
    let first_bar_t = bars
        .and_then(|rows| rows.first())
        .and_then(Value::as_array)
        .and_then(|row| row.first())
        .and_then(value_to_i64);
    let last_bar_t = bars
        .and_then(|rows| rows.last())
        .and_then(Value::as_array)
        .and_then(|row| row.first())
        .and_then(value_to_i64);
    let start = payload
        .get("start")
        .and_then(value_to_i64)
        .or(first_bar_t)
        .unwrap_or(0);
    let end = payload
        .get("end")
        .and_then(value_to_i64)
        .or(last_bar_t)
        .unwrap_or(0);
    let has_funding = match payload.get("funding") {
        Some(Value::Array(events)) => !events.is_empty(),
        Some(Value::Null) | None => false,
        Some(Value::Bool(flag)) => *flag,
        Some(_) => true,
    };
    let symbol = payload
        .get("symbol")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();
    let timeframe = payload
        .get("timeframe")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();
    let source = payload
        .get("source")
        .and_then(Value::as_str)
        .filter(|source| !source.is_empty())
        .unwrap_or(origin)
        .to_string();
    DatasetSummary {
        dataset_id,
        symbol,
        timeframe,
        start,
        end,
        bars: bars_len,
        has_funding,
        source,
        origin: origin.to_string(),
        cached_copy,
    }
}

/// Scan fixtures then cache, preferring fixtures on duplicate dataset ids.
///
/// Fixture entries always have `origin: "fixture"` and `cached_copy: true` when a cache
/// file shares the same dataset id (the duplicate cache entry is omitted). Cache-only
/// entries use `origin: "cache"` and `cached_copy: true`. Malformed JSON files are
/// skipped. Results are sorted by symbol, timeframe order, then dataset_id.
pub fn list_datasets(root: &Path) -> Vec<DatasetSummary> {
    let mut fixtures: BTreeMap<String, DatasetSummary> = BTreeMap::new();
    for path in json_files_in(&root.join("fixtures")) {
        let Some(payload) = read_json_object(&path) else {
            continue;
        };
        let dataset_id = dataset_id_for(&path, &payload);
        if dataset_id.is_empty() || fixtures.contains_key(&dataset_id) {
            continue;
        }
        fixtures.insert(
            dataset_id.clone(),
            summarize_payload(dataset_id, &payload, "fixture", false),
        );
    }

    let mut cache_only: BTreeMap<String, DatasetSummary> = BTreeMap::new();
    for path in json_files_in(&root.join("cache")) {
        let Some(payload) = read_json_object(&path) else {
            continue;
        };
        let dataset_id = dataset_id_for(&path, &payload);
        if dataset_id.is_empty() {
            continue;
        }
        if let Some(fixture) = fixtures.get_mut(&dataset_id) {
            fixture.cached_copy = true;
            continue;
        }
        if cache_only.contains_key(&dataset_id) {
            continue;
        }
        cache_only.insert(
            dataset_id.clone(),
            summarize_payload(dataset_id, &payload, "cache", true),
        );
    }

    let mut summaries: Vec<DatasetSummary> = fixtures
        .into_values()
        .chain(cache_only.into_values())
        .collect();
    summaries.sort_by(|left, right| {
        left.symbol
            .cmp(&right.symbol)
            .then_with(|| timeframe_rank(&left.timeframe).cmp(&timeframe_rank(&right.timeframe)))
            .then_with(|| left.dataset_id.cmp(&right.dataset_id))
    });
    summaries
}

static CACHE_TMP_SEQ: AtomicU64 = AtomicU64::new(0);

/// Write a dataset to `<data_dir>/cache/<dataset_id>.json` as compact JSON + newline.
///
/// Security and durability: the cache directory is canonicalized and must resolve inside
/// the selected data root (rejecting symlink/junction escapes), and the target file is
/// replaced atomically via an exclusively created temporary file in the verified cache
/// directory (so an interrupted write never leaves a truncated JSON cache entry).
pub fn write_cache_json(root: &Path, dataset: &Value) -> ApiResult<PathBuf> {
    let dataset_id = dataset
        .get("dataset_id")
        .and_then(Value::as_str)
        .unwrap_or("");
    validate_dataset_id(dataset_id).map_err(|_| {
        ApiErrorEnvelope::storage_error("dataset has an invalid dataset_id for caching")
    })?;
    let cache_dir = root.join("cache");
    fs::create_dir_all(&cache_dir).map_err(|err| {
        ApiErrorEnvelope::storage_error(format!(
            "failed to create cache directory {}: {err}",
            cache_dir.display()
        ))
    })?;
    let root_canon = fs::canonicalize(root).map_err(|err| {
        ApiErrorEnvelope::storage_error(format!(
            "failed to resolve data directory {}: {err}",
            root.display()
        ))
    })?;
    let cache_canon = fs::canonicalize(&cache_dir).map_err(|err| {
        ApiErrorEnvelope::storage_error(format!(
            "failed to resolve cache directory {}: {err}",
            cache_dir.display()
        ))
    })?;
    if !cache_canon.starts_with(&root_canon) {
        return Err(ApiErrorEnvelope::storage_error(
            "cache directory resolves outside the selected data root",
        ));
    }
    let file_name = format!("{dataset_id}.json");
    let path = cache_canon.join(&file_name);
    if path.parent() != Some(cache_canon.as_path()) {
        return Err(ApiErrorEnvelope::storage_error(
            "dataset cache path escapes the verified cache directory",
        ));
    }
    let mut body = serde_json::to_string(dataset).map_err(|err| {
        ApiErrorEnvelope::storage_error(format!("failed to serialize dataset: {err}"))
    })?;
    body.push('\n');

    let seq = CACHE_TMP_SEQ.fetch_add(1, Ordering::Relaxed);
    let tmp_path = cache_canon.join(format!(
        ".{dataset_id}.{}.{seq}.tmp",
        std::process::id()
    ));
    let mut file = fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&tmp_path)
        .map_err(|err| {
            ApiErrorEnvelope::storage_error(format!(
                "failed to create temporary cache file in {}: {err}",
                cache_canon.display()
            ))
        })?;
    if let Err(err) = file
        .write_all(body.as_bytes())
        .and_then(|_| file.sync_all())
    {
        drop(file);
        let _ = fs::remove_file(&tmp_path);
        return Err(ApiErrorEnvelope::storage_error(format!(
            "failed to write temporary cache file: {err}"
        )));
    }
    drop(file);
    if let Err(err) = fs::rename(&tmp_path, &path) {
        let _ = fs::remove_file(&tmp_path);
        return Err(ApiErrorEnvelope::storage_error(format!(
            "failed to atomically replace cache file {}: {err}",
            path.display()
        )));
    }
    Ok(path)
}

/// Filter and slice a raw dataset object to the most recent `limit` bars.
///
/// Mirrors `_slice_dataset` in `engine/data_fetcher.py`: if `limit` covers all bars the
/// dataset is returned unchanged; otherwise funding events within
/// `[first_t, last_t + bar_ms]` and basis entries keyed by kept bar times are retained.
fn slice_dataset(
    dataset: &serde_json::Map<String, Value>,
    limit: usize,
) -> serde_json::Map<String, Value> {
    let mut sliced = dataset.clone();
    let bars = dataset
        .get("bars")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    if limit >= bars.len() {
        return sliced;
    }
    let kept = bars[bars.len() - limit..].to_vec();
    let first_t = kept
        .first()
        .and_then(Value::as_array)
        .and_then(|row| row.first())
        .and_then(value_to_i64)
        .unwrap_or(0);
    let last_t = kept
        .last()
        .and_then(Value::as_array)
        .and_then(|row| row.first())
        .and_then(value_to_i64)
        .unwrap_or(first_t);
    let timeframe = dataset
        .get("timeframe")
        .and_then(Value::as_str)
        .unwrap_or("1h");
    let bar_ms = timeframe_ms(timeframe).unwrap_or(60 * 60 * 1000);
    let funding = match dataset.get("funding") {
        Some(Value::Array(events)) => Value::Array(
            events
                .iter()
                .filter(|event| {
                    let Some(row) = event.as_array() else {
                        return false;
                    };
                    if row.len() < 2 {
                        return false;
                    }
                    let Some(t) = row.first().and_then(value_to_i64) else {
                        return false;
                    };
                    first_t <= t && t <= last_t.saturating_add(bar_ms)
                })
                .cloned()
                .collect(),
        ),
        Some(other) => other.clone(),
        None => Value::Null,
    };
    let kept_times: BTreeSet<i64> = kept
        .iter()
        .filter_map(Value::as_array)
        .filter_map(|row| row.first())
        .filter_map(value_to_i64)
        .collect();
    let basis = match dataset.get("basis_bps") {
        Some(Value::Array(items)) => Value::Array(
            items
                .iter()
                .filter(|item| {
                    let Some(row) = item.as_array() else {
                        return false;
                    };
                    if row.len() < 2 {
                        return false;
                    }
                    row.first()
                        .and_then(value_to_i64)
                        .map(|t| kept_times.contains(&t))
                        .unwrap_or(false)
                })
                .cloned()
                .collect(),
        ),
        Some(other) => other.clone(),
        None => Value::Null,
    };
    sliced.insert("bars".to_string(), Value::Array(kept));
    sliced.insert("start".to_string(), json!(first_t));
    sliced.insert("end".to_string(), json!(last_t));
    sliced.insert("funding".to_string(), funding);
    sliced.insert("basis_bps".to_string(), basis);
    sliced
}

/// Expose slicing to the fetcher module.
pub(crate) fn slice_raw_dataset(
    dataset: &serde_json::Map<String, Value>,
    limit: usize,
) -> serde_json::Map<String, Value> {
    slice_dataset(dataset, limit)
}

#[cfg(test)]
pub(crate) struct TestTempDir {
    path: PathBuf,
}

#[cfg(test)]
impl TestTempDir {
    pub(crate) fn new(tag: &str) -> Self {
        let unique = format!(
            "quantatelier_test_{}_{}_{}",
            tag,
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|duration| duration.as_nanos())
                .unwrap_or(0)
        );
        let path = std::env::temp_dir().join(unique);
        fs::create_dir_all(&path).expect("create temp dir");
        Self { path }
    }

    pub(crate) fn path(&self) -> &Path {
        &self.path
    }
}

#[cfg(test)]
impl Drop for TestTempDir {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.path);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    fn write_text(path: &Path, text: &str) {
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent).unwrap();
        }
        let mut file = fs::File::create(path).unwrap();
        file.write_all(text.as_bytes()).unwrap();
    }

    fn bar(t: i64, o: f64) -> Bar {
        Bar {
            t,
            o,
            h: o + 1.0,
            l: o - 1.0,
            c: o,
            v: 10.0,
        }
    }

    #[test]
    fn api_error_envelope_serialization() {
        let envelope = ApiErrorEnvelope::invalid_params("limit must be between 1 and 10000");
        let value = serde_json::to_value(&envelope).unwrap();
        assert_eq!(
            value,
            json!({
                "error": {
                    "code": "invalid_params",
                    "message": "limit must be between 1 and 10000"
                }
            })
        );
        let round_trip: ApiErrorEnvelope = serde_json::from_value(value).unwrap();
        assert_eq!(round_trip, envelope);
    }

    #[test]
    fn validate_dataset_id_rejects_traversal_and_bad_input() {
        let too_long = "a".repeat(129);
        let bad = [
            "",
            ".",
            "..",
            "../x",
            "a/b",
            "a\\b",
            "%2e%2e",
            "a\0b",
            " BTCUSDT_1h",
            "BTCUSDT_1h.json",
            too_long.as_str(),
        ];
        for candidate in bad {
            let err = validate_dataset_id(candidate).unwrap_err();
            assert_eq!(err.error.code, "invalid_params", "candidate {candidate:?}");
        }
        let max_len = "a".repeat(128);
        for candidate in ["BTCUSDT_1h", "a-b_C9", "123", max_len.as_str()] {
            assert!(
                validate_dataset_id(candidate).is_ok(),
                "candidate {candidate:?}"
            );
        }
    }

    #[test]
    fn dataset_path_stays_inside_data_dir() {
        let tmp = TestTempDir::new("paths");
        let root = tmp.path();
        let path = dataset_path(root, "fixtures", "BTCUSDT_1h").unwrap();
        assert!(path.starts_with(root.join("fixtures")));
        assert!(dataset_path(root, "fixtures", "../escape").is_err());
        assert!(dataset_path(root, "cache", "a/b").is_err());
        assert!(dataset_path(root, "cache", "a\\b").is_err());
    }

    #[test]
    fn data_dir_resolution_env_override_wins() {
        let tmp = TestTempDir::new("envoverride");
        let root = tmp.path();
        let fixtures = root.join("data").join("fixtures");
        write_text(&fixtures.join("BTCUSDT_1h.json"), "{}");
        let custom = root.join("custom-data");
        fs::create_dir_all(&custom).unwrap();
        let resolved = resolve_data_dir_impl(
            Some(&custom),
            Some(&root.join("nested").join("dir")),
            None,
            Some(&root.join("appdata")),
        );
        assert_eq!(resolved, custom);
    }

    #[test]
    fn data_dir_resolution_walks_cwd_and_exe_ancestors() {
        let tmp = TestTempDir::new("walk");
        let root = tmp.path();
        let fixtures = root.join("data").join("fixtures");
        write_text(&fixtures.join("BTCUSDT_1h.json"), "{}");
        let cwd = root.join("src").join("nested");
        fs::create_dir_all(&cwd).unwrap();
        let resolved = resolve_data_dir_impl(None, Some(&cwd), None, None);
        assert_eq!(resolved, root.join("data"));

        // cwd elsewhere: executable ancestor should still find the repo data root.
        let other = root.join("elsewhere");
        fs::create_dir_all(&other).unwrap();
        let exe = root.join("bin").join("QuantAtelier.exe");
        let resolved = resolve_data_dir_impl(None, Some(&other), Some(&exe), None);
        assert_eq!(resolved, root.join("data"));
    }

    #[test]
    fn data_dir_resolution_fallback_creates_cache() {
        let tmp = TestTempDir::new("fallback");
        let root = tmp.path();
        let cwd = root.join("empty_cwd");
        fs::create_dir_all(&cwd).unwrap();
        let appdata = root.join("appdata");
        fs::create_dir_all(&appdata).unwrap();
        let resolved = resolve_data_dir_impl(None, Some(&cwd), None, Some(&appdata));
        let expected = appdata.join("com.toutais.quantatelier").join("data");
        assert_eq!(resolved, expected);
        assert!(expected.join("cache").is_dir());
    }

    #[test]
    fn list_datasets_prefers_fixtures_and_marks_cache_copies() {
        let tmp = TestTempDir::new("list");
        let root = tmp.path();
        let fixtures = root.join("fixtures");
        let cache = root.join("cache");
        write_text(
            &fixtures.join("ETHUSDT_1h.json"),
            &json!({
                "symbol": "ETHUSDT",
                "timeframe": "1h",
                "bars": [[1000, 1.0, 2.0, 0.5, 1.5, 10.0], [4600000, 1.0, 2.0, 0.5, 1.5, 10.0]]
            })
            .to_string(),
        );
        write_text(
            &fixtures.join("BTCUSDT_1h.json"),
            &json!({
                "dataset_id": "BTCUSDT_1h",
                "symbol": "BTCUSDT",
                "timeframe": "1h",
                "source": "fixture",
                "start": 1000,
                "end": 2000,
                "bars": [[1000, 1.0, 2.0, 0.5, 1.5, 10.0], [2000, 1.0, 2.0, 0.5, 1.5, 10.0]],
                "funding": [[1000, 0.0001]],
                "basis_bps": null
            })
            .to_string(),
        );
        write_text(
            &fixtures.join("SOLUSDT_4h.json"),
            &json!({
                "dataset_id": "SOLUSDT_4h",
                "symbol": "SOLUSDT",
                "timeframe": "4h",
                "source": "fixture",
                "bars": [],
                "funding": null
            })
            .to_string(),
        );
        write_text(&fixtures.join("broken.json"), "{not valid json");
        write_text(&fixtures.join("array.json"), "[1,2,3]");

        // Cache duplicate of a fixture: must not be listed twice.
        write_text(
            &cache.join("BTCUSDT_1h.json"),
            &json!({
                "dataset_id": "BTCUSDT_1h",
                "symbol": "BTCUSDT",
                "timeframe": "1h",
                "source": "binance",
                "bars": [[1000, 1.0, 2.0, 0.5, 1.5, 10.0]]
            })
            .to_string(),
        );
        // Cache-only dataset with no source: falls back to "cache".
        write_text(
            &cache.join("ADAUSDT_1h.json"),
            &json!({
                "symbol": "ADAUSDT",
                "timeframe": "1h",
                "bars": [[1000, 1.0, 2.0, 0.5, 1.5, 10.0]]
            })
            .to_string(),
        );
        // Malformed cache file sharing ETH id must be skipped and not mark cached_copy.
        write_text(&cache.join("ETHUSDT_1h.json"), "{broken");
        write_text(&cache.join("junk.json"), "not json at all");

        let listed = list_datasets(root);
        let ids: Vec<&str> = listed.iter().map(|d| d.dataset_id.as_str()).collect();
        assert_eq!(
            ids,
            vec!["ADAUSDT_1h", "BTCUSDT_1h", "ETHUSDT_1h", "SOLUSDT_4h"]
        );

        let ada = &listed[0];
        assert_eq!(ada.origin, "cache");
        assert!(ada.cached_copy);
        assert_eq!(ada.source, "cache");
        assert_eq!(ada.symbol, "ADAUSDT");
        assert_eq!(ada.bars, 1);

        let btc = &listed[1];
        assert_eq!(btc.origin, "fixture");
        assert!(btc.cached_copy);
        assert_eq!(btc.source, "fixture");
        assert!(btc.has_funding);
        assert_eq!(btc.bars, 2);
        assert_eq!(btc.start, 1000);
        assert_eq!(btc.end, 2000);

        let eth = &listed[2];
        assert_eq!(eth.origin, "fixture");
        assert!(!eth.cached_copy);
        assert_eq!(eth.source, "fixture");
        assert!(!eth.has_funding);
        assert_eq!(eth.start, 1000);
        assert_eq!(eth.end, 4600000);

        let sol = &listed[3];
        assert_eq!(sol.origin, "fixture");
        assert!(!sol.has_funding);
        assert_eq!(sol.bars, 0);

        // Counts used by qa_health: fixture-origin entries and entries with cached copies.
        assert_eq!(listed.iter().filter(|d| d.origin == "fixture").count(), 3);
        assert_eq!(listed.iter().filter(|d| d.cached_copy).count(), 2);
    }

    #[test]
    fn list_datasets_sorts_by_symbol_timeframe_then_dataset_id() {
        let tmp = TestTempDir::new("sort");
        let root = tmp.path();
        let fixtures = root.join("fixtures");
        for (file, id, symbol, timeframe) in [
            ("eth.json", "ETHUSDT_1h", "ETHUSDT", "1h"),
            ("btc_d.json", "BTCUSDT_1d", "BTCUSDT", "1d"),
            ("btc_4h.json", "BTCUSDT_4h", "BTCUSDT", "4h"),
            ("btc_15m.json", "BTCUSDT_15m", "BTCUSDT", "15m"),
            ("btc_1h_b.json", "BTCUSDT_1h_b", "BTCUSDT", "1h"),
            ("btc_1h.json", "BTCUSDT_1h", "BTCUSDT", "1h"),
            ("btc_1h_a.json", "BTCUSDT_1h_a", "BTCUSDT", "1h"),
        ] {
            write_text(
                &fixtures.join(file),
                &json!({
                    "dataset_id": id,
                    "symbol": symbol,
                    "timeframe": timeframe,
                    "bars": []
                })
                .to_string(),
            );
        }
        let ids: Vec<String> = list_datasets(root)
            .into_iter()
            .map(|entry| entry.dataset_id)
            .collect();
        assert_eq!(
            ids,
            vec![
                "BTCUSDT_15m",
                "BTCUSDT_1h",
                "BTCUSDT_1h_a",
                "BTCUSDT_1h_b",
                "BTCUSDT_4h",
                "BTCUSDT_1d",
                "ETHUSDT_1h",
            ]
        );
    }

    #[test]
    fn load_dataset_prefers_fixture_and_rejects_unknown_ids() {
        let tmp = TestTempDir::new("load");
        let root = tmp.path();
        write_text(
            &root.join("fixtures").join("BTCUSDT_1h.json"),
            &json!({"dataset_id": "BTCUSDT_1h", "source": "fixture", "bars": [[1, 2, 3, 4, 5, 6]]})
                .to_string(),
        );
        write_text(
            &root.join("cache").join("BTCUSDT_1h.json"),
            &json!({"dataset_id": "BTCUSDT_1h", "source": "binance", "bars": [[1, 2, 3, 4, 5, 6], [2, 2, 3, 4, 5, 6]]})
                .to_string(),
        );
        write_text(
            &root.join("cache").join("ADAUSDT_1h.json"),
            &json!({"dataset_id": "ADAUSDT_1h", "source": "binance", "bars": []}).to_string(),
        );
        write_text(&root.join("fixtures").join("BAD_1h.json"), "{oops");

        let fixture = load_dataset(root, "BTCUSDT_1h").unwrap();
        assert_eq!(fixture["source"], "fixture");
        assert_eq!(fixture["bars"].as_array().unwrap().len(), 1);

        let cached = load_dataset(root, "ADAUSDT_1h").unwrap();
        assert_eq!(cached["source"], "binance");

        for bad_id in ["../x", "a/b", "..", "", "%2e%2e", "MISSING_1h", "BAD_1h"] {
            let err = load_dataset(root, bad_id).unwrap_err();
            assert_eq!(err.error.code, "not_found", "id {bad_id:?}");
        }
    }

    #[test]
    fn gap_detection_contiguous_bars_have_no_gaps() {
        let bar_ms = timeframe_ms("15m").unwrap();
        let bars: Vec<Bar> = (0..5).map(|i| bar(i * bar_ms, 100.0)).collect();
        let report = detect_missing_bars(&bars, bar_ms);
        assert!(!report.has_gaps);
        assert_eq!(report.missing_bars, 0);
        assert!(report.gaps.is_empty());

        // Empty and single-bar inputs never report gaps.
        assert!(!detect_missing_bars(&[], bar_ms).has_gaps);
        assert!(!detect_missing_bars(&bars[..1], bar_ms).has_gaps);
    }

    #[test]
    fn gap_detection_reports_missing_bar_ranges() {
        let bar_ms = timeframe_ms("15m").unwrap();
        // 0, 15m, then a two-bar hole before 1h, contiguous to 1h15m.
        let bars = vec![
            bar(0, 100.0),
            bar(bar_ms, 100.0),
            bar(4 * bar_ms, 100.0),
            bar(5 * bar_ms, 100.0),
        ];
        let report = detect_missing_bars(&bars, bar_ms);
        assert!(report.has_gaps);
        assert_eq!(report.missing_bars, 2);
        assert_eq!(
            report.gaps,
            vec![Gap {
                after: bar_ms,
                before: 4 * bar_ms,
                missing_bars: 2,
                from: 2 * bar_ms,
                to: 3 * bar_ms,
            }]
        );
        let value = serde_json::to_value(&report).unwrap();
        assert_eq!(value["has_gaps"], true);
        assert_eq!(value["missing_bars"], 2);
        assert_eq!(value["gaps"][0]["after"], bar_ms);
        assert_eq!(value["gaps"][0]["before"], 4 * bar_ms);
        assert_eq!(value["gaps"][0]["from"], 2 * bar_ms);
        assert_eq!(value["gaps"][0]["to"], 3 * bar_ms);
    }

    #[test]
    fn gap_detection_sums_multiple_gaps() {
        let bar_ms = timeframe_ms("1h").unwrap();
        let bars = vec![
            bar(0, 1.0),
            bar(3 * bar_ms, 1.0), // missing 2
            bar(4 * bar_ms, 1.0),
            bar(6 * bar_ms, 1.0), // missing 1
        ];
        let report = gap_report(&bars, "1h");
        assert!(report.has_gaps);
        assert_eq!(report.gaps.len(), 2);
        assert_eq!(report.missing_bars, 3);
        assert_eq!(report.gaps[0].missing_bars, 2);
        assert_eq!(report.gaps[1].missing_bars, 1);
    }

    #[test]
    fn cache_write_is_atomic_and_leaves_no_temp_files() {
        let tmp = TestTempDir::new("cache_write");
        let root = tmp.path();
        let first = json!({"dataset_id": "BTCUSDT_1h", "source": "binance", "bars": []});
        let second = json!({"dataset_id": "BTCUSDT_1h", "source": "okx", "bars": [[1,2,3,4,5,6]]});

        let path = write_cache_json(root, &first).unwrap();
        assert_eq!(path, fs::canonicalize(root).unwrap().join("cache").join("BTCUSDT_1h.json"));
        assert_eq!(
            fs::read_to_string(&path).unwrap(),
            format!("{}\n", serde_json::to_string(&first).unwrap())
        );

        // Overwriting replaces the entry atomically and leaves no temp artifacts behind.
        let path2 = write_cache_json(root, &second).unwrap();
        assert_eq!(path, path2);
        assert_eq!(
            fs::read_to_string(&path2).unwrap(),
            format!("{}\n", serde_json::to_string(&second).unwrap())
        );
        let leftovers: Vec<String> = fs::read_dir(cache_dir_for_test(root))
            .unwrap()
            .flatten()
            .map(|entry| entry.file_name().to_string_lossy().into_owned())
            .filter(|name| name.ends_with(".tmp") || name.starts_with('.'))
            .collect();
        assert!(leftovers.is_empty(), "unexpected temp files: {leftovers:?}");
    }

    fn cache_dir_for_test(root: &Path) -> PathBuf {
        root.join("cache")
    }

    #[test]
    fn dataset_summary_serialization_has_exact_fields() {
        let summary = DatasetSummary {
            dataset_id: "BTCUSDT_1h".to_string(),
            symbol: "BTCUSDT".to_string(),
            timeframe: "1h".to_string(),
            start: 1000,
            end: 2000,
            bars: 720,
            has_funding: true,
            source: "fixture".to_string(),
            origin: "fixture".to_string(),
            cached_copy: false,
        };
        let value = serde_json::to_value(&summary).unwrap();
        assert_eq!(
            value,
            json!({
                "dataset_id": "BTCUSDT_1h",
                "symbol": "BTCUSDT",
                "timeframe": "1h",
                "start": 1000,
                "end": 2000,
                "bars": 720,
                "has_funding": true,
                "source": "fixture",
                "origin": "fixture",
                "cached_copy": false
            })
        );
    }
}
