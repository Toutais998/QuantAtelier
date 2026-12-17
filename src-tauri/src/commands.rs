//! Tauri IPC command handlers exposed to the `web/` frontend via `invoke()`.
//!
//! All commands use `rename_all = "snake_case"` and return either plain JSON objects or
//! the shared `ApiErrorEnvelope` (`{"error":{"code","message"}}`).

use serde::Serialize;
use serde_json::Value;

use crate::fetcher::{self, FetchPayload};
use crate::storage::{self, ApiErrorEnvelope, ApiResult, DatasetSummary};

const SERVICE_NAME: &str = "quantatelier-engine";
const VERSION: &str = "0.1.0";
const RUNTIME_NAME: &str = "tauri-rust";

/// `qa_health` response payload.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct HealthResponse {
    pub status: String,
    pub service: String,
    pub version: String,
    pub runtime: String,
    pub datasets: usize,
    pub data_dir: String,
    pub source: String,
    pub fixtures: usize,
    pub cached: usize,
}

/// `qa_list_datasets` response envelope.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct DatasetsResponse {
    pub datasets: Vec<DatasetSummary>,
}

/// `qa_paper_status` payload (Phase 2 placeholder mirroring `/api/paper/status`).
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct PaperStatusResponse {
    pub phase: String,
    pub running: bool,
    pub host: String,
    pub last_heartbeat: Option<Value>,
    pub positions: Vec<Value>,
    pub equity: Option<Value>,
    pub note: String,
}

/// Return engine health plus data-directory counts.
///
/// `datasets` is the deduplicated length of `qa_list_datasets().datasets`;
/// `fixtures` counts listed entries whose origin is `fixture`; `cached` counts listed
/// entries that have a cache copy (`cached_copy == true`, including cache-only entries).
#[tauri::command(rename_all = "snake_case")]
pub fn qa_health() -> HealthResponse {
    let root = storage::resolve_data_dir();
    let datasets = storage::list_datasets(&root);
    let fixtures = datasets
        .iter()
        .filter(|entry| entry.origin == "fixture")
        .count();
    let cached = datasets.iter().filter(|entry| entry.cached_copy).count();
    HealthResponse {
        status: "ok".to_string(),
        service: SERVICE_NAME.to_string(),
        version: VERSION.to_string(),
        runtime: RUNTIME_NAME.to_string(),
        datasets: datasets.len(),
        data_dir: root.to_string_lossy().into_owned(),
        source: RUNTIME_NAME.to_string(),
        fixtures,
        cached,
    }
}

/// List fixture and cache datasets with fixture precedence and deterministic sorting.
#[tauri::command(rename_all = "snake_case")]
pub fn qa_list_datasets() -> DatasetsResponse {
    let root = storage::resolve_data_dir();
    DatasetsResponse {
        datasets: storage::list_datasets(&root),
    }
}

/// Return a raw Dataset JSON object, searching fixtures before cache.
#[tauri::command(rename_all = "snake_case")]
pub fn qa_get_dataset(dataset_id: String) -> ApiResult<Value> {
    let root = storage::resolve_data_dir();
    storage::load_dataset(&root, &dataset_id)
}

/// Extract a required string argument from a raw JSON IPC value so malformed/missing
/// arguments still return the shared `{"error":{"code":"invalid_params",...}}` envelope.
fn parse_string_arg(value: Option<Value>, field: &str) -> ApiResult<String> {
    match value {
        Some(Value::String(text)) => Ok(text),
        Some(_) => Err(ApiErrorEnvelope::invalid_params(format!(
            "{field} must be a string"
        ))),
        None => Err(ApiErrorEnvelope::invalid_params(format!(
            "missing required field: {field}"
        ))),
    }
}

/// Fetch/cache a dataset from fixture, Binance, or OKX and return the `/api/fetch` payload.
///
/// Arguments arrive as optional JSON values so invalid/missing payloads are validated inside
/// the handler (shared error envelope + JSON limit parser) instead of failing IPC decoding.
#[tauri::command(rename_all = "snake_case")]
pub async fn qa_fetch_market(
    symbol: Option<Value>,
    timeframe: Option<Value>,
    source: Option<Value>,
    limit: Option<Value>,
) -> ApiResult<FetchPayload> {
    let root = storage::resolve_data_dir();
    let symbol = parse_string_arg(symbol, "symbol")?;
    let timeframe = parse_string_arg(timeframe, "timeframe")?;
    let source = parse_string_arg(source, "source")?;
    let limit = fetcher::parse_limit_value(limit.as_ref().unwrap_or(&Value::Null))?;
    fetcher::fetch_and_cache(&symbol, &timeframe, limit, &source, &root).await
}

/// Return the planned Phase 2 paper-trading status placeholder.
#[tauri::command(rename_all = "snake_case")]
pub fn qa_paper_status() -> PaperStatusResponse {
    PaperStatusResponse {
        phase: "phase_2_planned".to_string(),
        running: false,
        host: "Toutais-Linux".to_string(),
        last_heartbeat: None,
        positions: Vec::new(),
        equity: None,
        note: "Phase 2 lightweight paper-trading daemon is planned for Toutais-Linux.".to_string(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn health_serialization_has_exact_fields() {
        let health = HealthResponse {
            status: "ok".to_string(),
            service: "quantatelier-engine".to_string(),
            version: "0.1.0".to_string(),
            runtime: "tauri-rust".to_string(),
            datasets: 12,
            data_dir: "/tmp/quantatelier/data".to_string(),
            source: "tauri-rust".to_string(),
            fixtures: 12,
            cached: 1,
        };
        let value = serde_json::to_value(&health).unwrap();
        assert_eq!(
            value,
            json!({
                "status": "ok",
                "service": "quantatelier-engine",
                "version": "0.1.0",
                "runtime": "tauri-rust",
                "datasets": 12,
                "data_dir": "/tmp/quantatelier/data",
                "source": "tauri-rust",
                "fixtures": 12,
                "cached": 1
            })
        );
        assert_eq!(value.as_object().unwrap().len(), 9);
    }

    #[test]
    fn datasets_envelope_serialization() {
        let response = DatasetsResponse {
            datasets: vec![DatasetSummary {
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
            }],
        };
        let value = serde_json::to_value(&response).unwrap();
        assert!(value["datasets"].is_array());
        assert_eq!(value["datasets"].as_array().unwrap().len(), 1);
        assert_eq!(
            value["datasets"][0],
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
        assert_eq!(value.as_object().unwrap().len(), 1);
    }

    #[test]
    fn fetch_args_validate_missing_and_wrong_types() {
        assert_eq!(parse_string_arg(Some(json!("BTCUSDT")), "symbol").unwrap(), "BTCUSDT");
        for (value, field) in [
            (None, "symbol"),
            (Some(json!(123)), "timeframe"),
            (Some(json!(true)), "source"),
            (Some(Value::Null), "limit"),
        ] {
            let err = parse_string_arg(value, field).unwrap_err();
            assert_eq!(err.error.code, "invalid_params");
        }
        assert_eq!(fetcher::parse_limit_value(&json!(500)).unwrap(), 500);
        assert_eq!(
            fetcher::parse_limit_value(&json!(500.5)).unwrap_err().error.code,
            "invalid_params"
        );
        assert_eq!(
            fetcher::parse_limit_value(&json!(true)).unwrap_err().error.code,
            "invalid_params"
        );
    }

    #[test]
    fn paper_status_serialization_and_values() {
        let status = qa_paper_status();
        let value = serde_json::to_value(&status).unwrap();
        assert_eq!(
            value,
            json!({
                "phase": "phase_2_planned",
                "running": false,
                "host": "Toutais-Linux",
                "last_heartbeat": null,
                "positions": [],
                "equity": null,
                "note": "Phase 2 lightweight paper-trading daemon is planned for Toutais-Linux."
            })
        );
        assert_eq!(value.as_object().unwrap().len(), 7);
    }
}
