//! Market data fetching, normalization, funding lookup, and cache updates.
//!
//! Mirrors the behavior of `engine/data_fetcher.py`:
//! - `fixture` slices local fixture JSON with funding/basis adjustments and caches it.
//! - `binance` pulls public `/api/v3/klines` and `/fapi/v1/fundingRate`.
//! - `okx` pulls public `/api/v5/market/candles` and `/api/v5/public/funding-rate-history`.
//! - Requests retry up to 3 attempts with a small linear backoff.

use std::collections::BTreeMap;
use std::env;
use std::fs;
use std::path::Path;
use std::time::Duration;

use reqwest::header::{HeaderMap, HeaderValue, ACCEPT};
use reqwest::Client;
use serde::Serialize;
use serde_json::{json, Map, Value};

use crate::storage::{
    self, gap_report, slice_raw_dataset, timeframe_ms, value_to_f64, value_to_i64,
    ApiErrorEnvelope, ApiResult, Bar, TIMEFRAMES,
};

/// User-Agent sent to public market data endpoints.
pub const USER_AGENT: &str = "QuantAtelier/0.1.0 (local research engine)";
/// Client connect timeout in seconds.
const CONNECT_TIMEOUT_SECS: u64 = 10;
/// Total request timeout in seconds.
const REQUEST_TIMEOUT_SECS: u64 = 20;
/// Total attempts (including the first) for retryable HTTP/network failures.
const MAX_ATTEMPTS: u32 = 3;
/// Linear retry backoff step: attempt N sleeps `N * 400ms` before attempt N+1.
const RETRY_BACKOFF_MS: u64 = 400;
/// Hard upper bound for a single fetch request's bar limit.
pub const MAX_LIMIT: i64 = 10_000;
/// Public data sources accepted by `qa_fetch_market`.
pub const SUPPORTED_SOURCES: [&str; 3] = ["fixture", "binance", "okx"];
/// Timeframes whose cached datasets include funding settlements.
pub const FUNDED_TIMEFRAMES: [&str; 2] = ["1h", "4h"];

const BINANCE_KLINES_URL: &str = "https://api.binance.com/api/v3/klines";
const BINANCE_FUNDING_URL: &str = "https://fapi.binance.com/fapi/v1/fundingRate";
const OKX_CANDLES_URL: &str = "https://www.okx.com/api/v5/market/candles";
const OKX_FUNDING_URL: &str = "https://www.okx.com/api/v5/public/funding-rate-history";

/// Exact `/api/fetch` response shape returned by `qa_fetch_market`.
#[derive(Debug, Clone, Serialize)]
pub struct FetchPayload {
    pub dataset_id: String,
    pub symbol: String,
    pub timeframe: String,
    pub source: String,
    pub bars: usize,
    pub start: i64,
    pub end: i64,
    pub dataset: Value,
}

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

/// Trim and uppercase a symbol, then require `^[A-Z0-9]{4,20}$`.
pub fn normalize_symbol(symbol: &str) -> ApiResult<String> {
    let normalized = symbol.trim().to_ascii_uppercase();
    let bytes = normalized.as_bytes();
    let valid = (4..=20).contains(&bytes.len())
        && bytes
            .iter()
            .all(|byte| byte.is_ascii_uppercase() || byte.is_ascii_digit());
    if !valid {
        return Err(ApiErrorEnvelope::invalid_params(format!(
            "invalid symbol: {symbol:?}"
        )));
    }
    Ok(normalized)
}

/// Require a supported timeframe string.
pub fn validate_timeframe(timeframe: &str) -> ApiResult<&str> {
    if timeframe_ms(timeframe).is_none() {
        return Err(ApiErrorEnvelope::invalid_params(format!(
            "unsupported timeframe: expected one of {}",
            TIMEFRAMES.join(", ")
        )));
    }
    Ok(timeframe)
}

/// Require a supported source string.
pub fn validate_source(source: &str) -> ApiResult<&str> {
    if !SUPPORTED_SOURCES.contains(&source) {
        return Err(ApiErrorEnvelope::invalid_params(format!(
            "unsupported source: expected one of {}",
            SUPPORTED_SOURCES.join(", ")
        )));
    }
    Ok(source)
}

/// Require an integer bar limit in `1..=10000`.
pub fn validate_limit(limit: i64) -> ApiResult<i64> {
    if !(1..=MAX_LIMIT).contains(&limit) {
        return Err(ApiErrorEnvelope::invalid_params(format!(
            "limit must be between 1 and {MAX_LIMIT}"
        )));
    }
    Ok(limit)
}

/// Validate a JSON limit value with Python parity: booleans and non-integral numbers
/// are rejected, integral numbers (including integral floats) in `1..=10000` pass.
pub fn parse_limit_value(value: &Value) -> ApiResult<i64> {
    match value {
        Value::Number(number) => {
            if let Some(integer) = number.as_i64() {
                return validate_limit(integer);
            }
            if let Some(unsigned) = number.as_u64() {
                return i64::try_from(unsigned)
                    .map_err(|_| ApiErrorEnvelope::invalid_params("limit is out of range"))
                    .and_then(validate_limit);
            }
            let Some(float) = number.as_f64() else {
                return Err(ApiErrorEnvelope::invalid_params("limit must be an integer"));
            };
            if !float.is_finite() || float.fract() != 0.0 {
                return Err(ApiErrorEnvelope::invalid_params("limit must be an integer"));
            }
            if !(1.0..=MAX_LIMIT as f64).contains(&float) {
                return Err(ApiErrorEnvelope::invalid_params(format!(
                    "limit must be between 1 and {MAX_LIMIT}"
                )));
            }
            Ok(float as i64)
        }
        _ => Err(ApiErrorEnvelope::invalid_params("limit must be an integer")),
    }
}

// ---------------------------------------------------------------------------
// Bar normalization
// ---------------------------------------------------------------------------

fn round10(value: f64) -> f64 {
    (value * 1e10).round() / 1e10
}

/// Align timestamps to timeframe boundaries, round to 10 decimals, dedupe (last wins),
/// sort ascending, and keep only the most recent `limit` bars.
pub fn normalize_bars(raw: &[Value], timeframe: &str, limit: Option<usize>) -> Vec<Bar> {
    let bar_ms = timeframe_ms(timeframe).unwrap_or(60 * 60 * 1000);
    let mut by_time: BTreeMap<i64, Bar> = BTreeMap::new();
    for row in raw {
        let Some(arr) = row.as_array() else {
            continue;
        };
        if arr.len() < 6 {
            continue;
        }
        let Some(raw_t) = value_to_i64(&arr[0]) else {
            continue;
        };
        let (Some(o), Some(h), Some(l), Some(c), Some(v)) = (
            value_to_f64(&arr[1]),
            value_to_f64(&arr[2]),
            value_to_f64(&arr[3]),
            value_to_f64(&arr[4]),
            value_to_f64(&arr[5]),
        ) else {
            continue;
        };
        if !(o.is_finite() && h.is_finite() && l.is_finite() && c.is_finite() && v.is_finite()) {
            continue;
        }
        let t = raw_t.div_euclid(bar_ms) * bar_ms;
        let normalized = Bar {
            t,
            o: round10(o),
            h: round10(h),
            l: round10(l),
            c: round10(c),
            v: round10(v),
        };
        if !(normalized.o.is_finite()
            && normalized.h.is_finite()
            && normalized.l.is_finite()
            && normalized.c.is_finite()
            && normalized.v.is_finite())
        {
            continue;
        }
        by_time.insert(t, normalized);
    }
    let mut ordered: Vec<Bar> = by_time.into_values().collect();
    if let Some(max_bars) = limit {
        if ordered.len() > max_bars {
            ordered = ordered.split_off(ordered.len() - max_bars);
        }
    }
    ordered
}

/// Serialize normalized bars back to JSON arrays `[t, o, h, l, c, v]`.
pub fn bars_to_values(bars: &[Bar]) -> Vec<Value> {
    bars.iter()
        .map(|bar| {
            Value::Array(vec![
                json!(bar.t),
                json!(bar.o),
                json!(bar.h),
                json!(bar.l),
                json!(bar.c),
                json!(bar.v),
            ])
        })
        .collect()
}

fn build_payload(
    dataset_id: String,
    symbol: String,
    timeframe: String,
    source: String,
    dataset: Value,
) -> FetchPayload {
    let bars = dataset
        .get("bars")
        .and_then(Value::as_array)
        .map(|rows| rows.len())
        .unwrap_or(0);
    let start = dataset.get("start").and_then(value_to_i64).unwrap_or(0);
    let end = dataset.get("end").and_then(value_to_i64).unwrap_or(0);
    FetchPayload {
        dataset_id,
        symbol,
        timeframe,
        source,
        bars,
        start,
        end,
        dataset,
    }
}

/// Log a warning for missing bars and persist the dataset to the cache directory.
fn log_gap_warning(dataset_id: &str, bars: &[Bar], timeframe: &str) {
    let report = gap_report(bars, timeframe);
    if report.has_gaps {
        eprintln!(
            "[fetch] warning: {} has {} missing bars across {} gap(s)",
            dataset_id,
            report.missing_bars,
            report.gaps.len()
        );
    }
}

// ---------------------------------------------------------------------------
// Fixture source (offline)
// ---------------------------------------------------------------------------

fn fetch_fixture(
    symbol: &str,
    timeframe: &str,
    limit: i64,
    data_dir: &Path,
) -> ApiResult<FetchPayload> {
    let dataset_id = format!("{symbol}_{timeframe}");
    let fixture_path = data_dir.join("fixtures").join(format!("{dataset_id}.json"));
    let text = fs::read_to_string(&fixture_path).map_err(|_| {
        ApiErrorEnvelope::not_found(format!("fixture dataset not found: {dataset_id}"))
    })?;
    let parsed: Value = serde_json::from_str(&text).map_err(|_| {
        ApiErrorEnvelope::not_found(format!("fixture dataset is not valid JSON: {dataset_id}"))
    })?;
    let Some(full_object) = parsed.as_object() else {
        return Err(ApiErrorEnvelope::not_found(format!(
            "fixture dataset is not a JSON object: {dataset_id}"
        )));
    };
    if !full_object
        .get("bars")
        .map(Value::is_array)
        .unwrap_or(false)
    {
        return Err(ApiErrorEnvelope::not_found(format!(
            "fixture dataset has no bars array: {dataset_id}"
        )));
    }

    let mut sliced = slice_raw_dataset(full_object, limit as usize);
    let raw_bars = sliced
        .get("bars")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    let bars = normalize_bars(&raw_bars, timeframe, Some(limit as usize));
    sliced.insert("dataset_id".to_string(), Value::String(dataset_id.clone()));
    sliced.insert("symbol".to_string(), Value::String(symbol.to_string()));
    sliced.insert(
        "timeframe".to_string(),
        Value::String(timeframe.to_string()),
    );
    sliced.insert("source".to_string(), Value::String("fixture".to_string()));
    sliced.insert("bars".to_string(), Value::Array(bars_to_values(&bars)));
    if let (Some(first), Some(last)) = (bars.first(), bars.last()) {
        sliced.insert("start".to_string(), json!(first.t));
        sliced.insert("end".to_string(), json!(last.t));
    }
    let dataset = Value::Object(sliced);

    log_gap_warning(&dataset_id, &bars, timeframe);
    storage::write_cache_json(data_dir, &dataset)?;
    Ok(build_payload(
        dataset_id,
        symbol.to_string(),
        timeframe.to_string(),
        "fixture".to_string(),
        dataset,
    ))
}

// ---------------------------------------------------------------------------
// HTTP client and JSON GET with retries
// ---------------------------------------------------------------------------

/// Pick an explicit proxy URL from the environment, supporting uppercase/lowercase
/// `HTTPS_PROXY`, `HTTP_PROXY`, and `ALL_PROXY` forms. Returns the env var name alongside
/// the URL so diagnostics can avoid printing credential-bearing values.
fn env_proxy_url() -> Option<(&'static str, String)> {
    for key in [
        "HTTPS_PROXY",
        "https_proxy",
        "HTTP_PROXY",
        "http_proxy",
        "ALL_PROXY",
        "all_proxy",
    ] {
        if let Ok(value) = env::var(key) {
            let trimmed = value.trim();
            if !trimmed.is_empty() {
                return Some((key, trimmed.to_string()));
            }
        }
    }
    None
}

fn build_client() -> ApiResult<Client> {
    let mut headers = HeaderMap::new();
    headers.insert(ACCEPT, HeaderValue::from_static("application/json"));
    let mut builder = Client::builder()
        .connect_timeout(Duration::from_secs(CONNECT_TIMEOUT_SECS))
        .timeout(Duration::from_secs(REQUEST_TIMEOUT_SECS))
        .user_agent(USER_AGENT)
        .default_headers(headers);
    if let Some((env_key, proxy_url)) = env_proxy_url() {
        match reqwest::Proxy::all(&proxy_url) {
            Ok(proxy) => {
                builder = builder.proxy(proxy);
            }
            Err(_) => {
                // Never log the raw proxy value; it may embed credentials.
                eprintln!(
                    "[fetch] warning: ignoring invalid proxy configuration from environment variable {env_key}"
                );
            }
        }
    }
    builder.build().map_err(|err| {
        ApiErrorEnvelope::upstream_unavailable(format!("failed to build HTTP client: {err}"))
    })
}

async fn backoff(attempt: u32) {
    // `attempt` is 1-based: retry delays are 400ms, then 800ms.
    tokio::time::sleep(Duration::from_millis(RETRY_BACKOFF_MS * attempt as u64)).await;
}

async fn http_get_json(client: &Client, url: &str, params: &[(&str, String)]) -> ApiResult<Value> {
    let mut last_error = format!("failed to fetch {url}");
    for attempt in 1..=MAX_ATTEMPTS {
        match client.get(url).query(params).send().await {
            Ok(response) => {
                let status = response.status();
                let code = status.as_u16();
                if code == 429 || status.is_server_error() {
                    let body = response.text().await.unwrap_or_default();
                    let snippet: String = body.trim().chars().take(300).collect();
                    let mut detail = format!("HTTP {code} from upstream {url}");
                    if !snippet.is_empty() {
                        detail.push_str(&format!(": {snippet}"));
                    }
                    last_error = detail;
                    if attempt < MAX_ATTEMPTS {
                        backoff(attempt).await;
                        continue;
                    }
                    return Err(ApiErrorEnvelope::upstream_unavailable(last_error));
                }
                if !status.is_success() {
                    let body = response.text().await.unwrap_or_default();
                    let snippet: String = body.trim().chars().take(300).collect();
                    let mut detail = format!("HTTP {code} from upstream {url}");
                    if !snippet.is_empty() {
                        detail.push_str(&format!(": {snippet}"));
                    }
                    return Err(ApiErrorEnvelope::upstream_unavailable(detail));
                }
                let text = match response.text().await {
                    Ok(text) => text,
                    Err(err) => {
                        last_error = format!("network error calling {url}: {err}");
                        if attempt < MAX_ATTEMPTS {
                            backoff(attempt).await;
                            continue;
                        }
                        return Err(ApiErrorEnvelope::upstream_unavailable(last_error));
                    }
                };
                return serde_json::from_str::<Value>(&text).map_err(|err| {
                    ApiErrorEnvelope::upstream_unavailable(format!(
                        "invalid JSON from upstream {url}: {err}"
                    ))
                });
            }
            Err(err) => {
                last_error = format!("network error calling {url}: {err}");
                if attempt < MAX_ATTEMPTS {
                    backoff(attempt).await;
                    continue;
                }
                return Err(ApiErrorEnvelope::upstream_unavailable(last_error));
            }
        }
    }
    Err(ApiErrorEnvelope::upstream_unavailable(last_error))
}

// ---------------------------------------------------------------------------
// Binance public endpoints
// ---------------------------------------------------------------------------

async fn fetch_binance_klines(
    client: &Client,
    symbol: &str,
    timeframe: &str,
    limit: i64,
) -> ApiResult<Vec<Bar>> {
    let mut collected: Vec<Value> = Vec::new();
    let mut end_time: Option<i64> = None;
    while (collected.len() as i64) < limit {
        let remaining = limit - collected.len() as i64;
        let request_limit = remaining.min(1000);
        let mut params: Vec<(&str, String)> = vec![
            ("symbol", symbol.to_string()),
            ("interval", timeframe.to_string()),
            ("limit", request_limit.to_string()),
        ];
        if let Some(end_time) = end_time {
            params.push(("endTime", end_time.to_string()));
        }
        let payload = http_get_json(client, BINANCE_KLINES_URL, &params).await?;
        let Some(rows) = payload.as_array() else {
            return Err(ApiErrorEnvelope::upstream_unavailable(
                "Binance klines returned a non-list payload",
            ));
        };
        if rows.is_empty() {
            break;
        }
        let mut batch: Vec<Value> = Vec::new();
        for row in rows {
            let Some(arr) = row.as_array() else {
                continue;
            };
            if arr.len() < 6 {
                continue;
            }
            let (Some(t), Some(o), Some(h), Some(l), Some(c), Some(v)) = (
                value_to_i64(&arr[0]),
                value_to_f64(&arr[1]),
                value_to_f64(&arr[2]),
                value_to_f64(&arr[3]),
                value_to_f64(&arr[4]),
                value_to_f64(&arr[5]),
            ) else {
                continue;
            };
            if !(o.is_finite() && h.is_finite() && l.is_finite() && c.is_finite() && v.is_finite())
            {
                continue;
            }
            batch.push(json!([t, o, h, l, c, v]));
        }
        if batch.is_empty() {
            break;
        }
        let mut merged = Vec::with_capacity(batch.len() + collected.len());
        merged.extend(batch.iter().cloned());
        merged.extend(collected.into_iter());
        collected = merged;
        if (batch.len() as i64) < request_limit {
            break;
        }
        let oldest = batch
            .iter()
            .filter_map(Value::as_array)
            .filter_map(|arr| arr.first())
            .filter_map(value_to_i64)
            .min()
            .unwrap_or(0);
        let next_end = oldest - 1;
        if let Some(previous_end) = end_time {
            if next_end >= previous_end {
                break;
            }
        }
        end_time = Some(next_end);
        if next_end <= 0 {
            break;
        }
    }
    Ok(normalize_bars(&collected, timeframe, Some(limit as usize)))
}

async fn fetch_binance_funding(
    client: &Client,
    symbol: &str,
    start: Option<i64>,
    end: Option<i64>,
) -> ApiResult<Vec<(i64, f64)>> {
    let mut collected: BTreeMap<i64, f64> = BTreeMap::new();
    let mut cursor = start;
    for _ in 0..40 {
        let mut params: Vec<(&str, String)> = vec![
            ("symbol", symbol.to_string()),
            ("limit", "1000".to_string()),
        ];
        if let Some(cursor) = cursor {
            params.push(("startTime", cursor.to_string()));
        }
        if let Some(end) = end {
            params.push(("endTime", end.to_string()));
        }
        let payload = http_get_json(client, BINANCE_FUNDING_URL, &params).await?;
        let Some(rows) = payload.as_array() else {
            return Err(ApiErrorEnvelope::upstream_unavailable(
                "Binance funding returned a non-list payload",
            ));
        };
        if rows.is_empty() {
            break;
        }
        let mut max_time: Option<i64> = None;
        for row in rows {
            let Some(object) = row.as_object() else {
                continue;
            };
            let (Some(t), Some(rate)) = (
                object.get("fundingTime").and_then(value_to_i64),
                object.get("fundingRate").and_then(value_to_f64),
            ) else {
                continue;
            };
            if !rate.is_finite() {
                continue;
            }
            let rate = round10(rate);
            if !rate.is_finite() {
                continue;
            }
            collected.insert(t, rate);
            max_time = Some(max_time.map(|current| current.max(t)).unwrap_or(t));
        }
        if rows.len() < 1000 || max_time.is_none() {
            break;
        }
        let next_cursor = max_time.unwrap_or(0) + 1;
        if let Some(end) = end {
            if next_cursor > end {
                break;
            }
        }
        if let Some(current) = cursor {
            if next_cursor <= current {
                break;
            }
        }
        cursor = Some(next_cursor);
    }
    Ok(collected
        .into_iter()
        .filter(|(t, _)| start.map(|value| *t >= value).unwrap_or(true))
        .filter(|(t, _)| end.map(|value| *t <= value).unwrap_or(true))
        .collect())
}

// ---------------------------------------------------------------------------
// OKX public endpoints
// ---------------------------------------------------------------------------

fn okx_spot_inst(symbol: &str) -> String {
    match symbol.strip_suffix("USDT") {
        Some(base) => format!("{base}-USDT"),
        None => symbol.to_string(),
    }
}

fn okx_swap_inst(symbol: &str) -> String {
    match symbol.strip_suffix("USDT") {
        Some(base) => format!("{base}-USDT-SWAP"),
        None => format!("{symbol}-SWAP"),
    }
}

fn value_to_plain_string(value: &Value) -> String {
    match value {
        Value::String(text) => text.clone(),
        Value::Number(number) => number.to_string(),
        other => other.to_string(),
    }
}

async fn fetch_okx_klines(
    client: &Client,
    symbol: &str,
    timeframe: &str,
    limit: i64,
) -> ApiResult<Vec<Bar>> {
    let bar = match timeframe {
        "15m" => "15m",
        "1h" => "1H",
        "4h" => "4H",
        "1d" => "1D",
        _ => {
            return Err(ApiErrorEnvelope::invalid_params(
                "unsupported timeframe for OKX",
            ))
        }
    };
    let inst_id = okx_spot_inst(symbol);
    let mut collected: Vec<Value> = Vec::new();
    let mut after: Option<i64> = None;
    for _ in 0..50 {
        let remaining = limit - collected.len() as i64;
        if remaining <= 0 {
            break;
        }
        let request_limit = remaining.min(300);
        let mut params: Vec<(&str, String)> = vec![
            ("instId", inst_id.clone()),
            ("bar", bar.to_string()),
            ("limit", request_limit.to_string()),
        ];
        if let Some(after) = after {
            params.push(("after", after.to_string()));
        }
        let payload = http_get_json(client, OKX_CANDLES_URL, &params).await?;
        let Some(object) = payload.as_object() else {
            return Err(ApiErrorEnvelope::upstream_unavailable(
                "OKX candles returned an unexpected payload",
            ));
        };
        let code = object
            .get("code")
            .map(value_to_plain_string)
            .unwrap_or_else(|| "0".to_string());
        if code != "0" {
            let message = object.get("msg").and_then(Value::as_str).unwrap_or("");
            return Err(ApiErrorEnvelope::upstream_unavailable(format!(
                "OKX candles error code {code}: {message}"
            )));
        }
        let rows = object
            .get("data")
            .and_then(Value::as_array)
            .cloned()
            .unwrap_or_default();
        if rows.is_empty() {
            break;
        }
        let mut batch: Vec<Value> = Vec::new();
        let mut oldest: Option<i64> = None;
        for row in &rows {
            let Some(arr) = row.as_array() else {
                continue;
            };
            if arr.len() < 6 {
                continue;
            }
            let (Some(t), Some(o), Some(h), Some(l), Some(c), Some(v)) = (
                value_to_i64(&arr[0]),
                value_to_f64(&arr[1]),
                value_to_f64(&arr[2]),
                value_to_f64(&arr[3]),
                value_to_f64(&arr[4]),
                value_to_f64(&arr[5]),
            ) else {
                continue;
            };
            if !(o.is_finite() && h.is_finite() && l.is_finite() && c.is_finite() && v.is_finite())
            {
                continue;
            }
            batch.push(json!([t, o, h, l, c, v]));
            oldest = Some(oldest.map(|current: i64| current.min(t)).unwrap_or(t));
        }
        if batch.is_empty() {
            break;
        }
        batch.reverse(); // OKX returns newest first.
        let mut merged = Vec::with_capacity(batch.len() + collected.len());
        merged.extend(batch.iter().cloned());
        merged.extend(collected.into_iter());
        collected = merged;
        let Some(oldest) = oldest else {
            break;
        };
        if (batch.len() as i64) < request_limit {
            break;
        }
        if let Some(previous_after) = after {
            if oldest >= previous_after {
                break;
            }
        }
        let next_after = oldest - 1;
        if next_after <= 0 {
            break;
        }
        after = Some(next_after);
    }
    Ok(normalize_bars(&collected, timeframe, Some(limit as usize)))
}

async fn fetch_okx_funding(
    client: &Client,
    symbol: &str,
    start: Option<i64>,
    end: Option<i64>,
) -> ApiResult<Vec<(i64, f64)>> {
    let inst_id = okx_swap_inst(symbol);
    let mut collected: BTreeMap<i64, f64> = BTreeMap::new();
    let mut after: Option<i64> = None;
    for _ in 0..40 {
        let mut params: Vec<(&str, String)> =
            vec![("instId", inst_id.clone()), ("limit", "100".to_string())];
        if let Some(after) = after {
            params.push(("after", after.to_string()));
        }
        let payload = http_get_json(client, OKX_FUNDING_URL, &params).await?;
        let Some(object) = payload.as_object() else {
            return Err(ApiErrorEnvelope::upstream_unavailable(
                "OKX funding returned an unexpected payload",
            ));
        };
        let code = object
            .get("code")
            .map(value_to_plain_string)
            .unwrap_or_else(|| "0".to_string());
        if code != "0" {
            let message = object.get("msg").and_then(Value::as_str).unwrap_or("");
            return Err(ApiErrorEnvelope::upstream_unavailable(format!(
                "OKX funding error code {code}: {message}"
            )));
        }
        let rows = object
            .get("data")
            .and_then(Value::as_array)
            .cloned()
            .unwrap_or_default();
        if rows.is_empty() {
            break;
        }
        let mut oldest: Option<i64> = None;
        for row in &rows {
            let Some(object) = row.as_object() else {
                continue;
            };
            let (Some(t), Some(rate)) = (
                object.get("fundingTime").and_then(value_to_i64),
                object.get("fundingRate").and_then(value_to_f64),
            ) else {
                continue;
            };
            if !rate.is_finite() {
                continue;
            }
            let rate = round10(rate);
            if !rate.is_finite() {
                continue;
            }
            collected.insert(t, rate);
            oldest = Some(oldest.map(|current: i64| current.min(t)).unwrap_or(t));
        }
        let Some(oldest) = oldest else {
            break;
        };
        if rows.len() < 100 {
            break;
        }
        if let Some(start) = start {
            if oldest <= start {
                break;
            }
        }
        let next_after = oldest - 1;
        if next_after <= 0 {
            break;
        }
        after = Some(next_after);
    }
    Ok(collected
        .into_iter()
        .filter(|(t, _)| start.map(|value| *t >= value).unwrap_or(true))
        .filter(|(t, _)| end.map(|value| *t <= value).unwrap_or(true))
        .collect())
}

async fn fetch_klines(
    client: &Client,
    symbol: &str,
    timeframe: &str,
    limit: i64,
    source: &str,
) -> ApiResult<Vec<Bar>> {
    if source == "binance" {
        fetch_binance_klines(client, symbol, timeframe, limit).await
    } else {
        fetch_okx_klines(client, symbol, timeframe, limit).await
    }
}

async fn fetch_funding(
    client: &Client,
    symbol: &str,
    start: Option<i64>,
    end: Option<i64>,
    source: &str,
) -> ApiResult<Vec<(i64, f64)>> {
    if source == "binance" {
        fetch_binance_funding(client, symbol, start, end).await
    } else {
        fetch_okx_funding(client, symbol, start, end).await
    }
}

// ---------------------------------------------------------------------------
// Public entry point
// ---------------------------------------------------------------------------

/// Fetch or build a dataset, mirror `engine/data_fetcher.py` behavior, and cache it to
/// `<data_dir>/cache/<dataset_id>.json`. Returns the `/api/fetch` payload shape.
pub async fn fetch_and_cache(
    symbol: &str,
    timeframe: &str,
    limit: i64,
    source: &str,
    data_dir: &Path,
) -> ApiResult<FetchPayload> {
    let symbol = normalize_symbol(symbol)?;
    let timeframe = validate_timeframe(timeframe)?.to_string();
    let limit = validate_limit(limit)?;
    let source = validate_source(source)?.to_string();
    let dataset_id = format!("{symbol}_{timeframe}");

    if source == "fixture" {
        return fetch_fixture(&symbol, &timeframe, limit, data_dir);
    }

    let client = build_client()?;
    let bars = fetch_klines(&client, &symbol, &timeframe, limit, &source).await?;
    if bars.is_empty() {
        return Err(ApiErrorEnvelope::upstream_unavailable(format!(
            "no klines returned for {symbol} {timeframe} from {source}"
        )));
    }
    let start = bars[0].t;
    let end = bars[bars.len() - 1].t;
    let bar_ms = timeframe_ms(&timeframe).unwrap_or(60 * 60 * 1000);
    let funding_value = if FUNDED_TIMEFRAMES.contains(&timeframe.as_str()) {
        let events = fetch_funding(
            &client,
            &symbol,
            Some(start),
            Some(end + bar_ms - 1),
            &source,
        )
        .await?;
        if events.is_empty() {
            Value::Null
        } else {
            Value::Array(
                events
                    .into_iter()
                    .map(|(t, rate)| Value::Array(vec![json!(t), json!(rate)]))
                    .collect(),
            )
        }
    } else {
        Value::Null
    };

    let mut dataset = Map::new();
    dataset.insert("dataset_id".to_string(), Value::String(dataset_id.clone()));
    dataset.insert("symbol".to_string(), Value::String(symbol.clone()));
    dataset.insert("timeframe".to_string(), Value::String(timeframe.clone()));
    dataset.insert("source".to_string(), Value::String(source.clone()));
    dataset.insert("start".to_string(), json!(start));
    dataset.insert("end".to_string(), json!(end));
    dataset.insert("bars".to_string(), Value::Array(bars_to_values(&bars)));
    dataset.insert("funding".to_string(), funding_value);
    dataset.insert("basis_bps".to_string(), Value::Null);
    let dataset = Value::Object(dataset);

    log_gap_warning(&dataset_id, &bars, &timeframe);
    storage::write_cache_json(data_dir, &dataset)?;
    Ok(build_payload(
        dataset_id, symbol, timeframe, source, dataset,
    ))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::storage::TestTempDir;
    use std::io::Write;

    fn write_text(path: &Path, text: &str) {
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent).unwrap();
        }
        let mut file = fs::File::create(path).unwrap();
        file.write_all(text.as_bytes()).unwrap();
    }

    fn err_code<T: std::fmt::Debug>(result: ApiResult<T>) -> String {
        result.expect_err("expected error").error.code
    }

    #[test]
    fn symbol_validation_normalizes_and_rejects_bad_values() {
        assert_eq!(normalize_symbol(" btcusdt ").unwrap(), "BTCUSDT");
        assert_eq!(normalize_symbol("ethusdt").unwrap(), "ETHUSDT");
        assert_eq!(normalize_symbol("1000PEPE").unwrap(), "1000PEPE");
        assert_eq!(normalize_symbol("ABCD").unwrap(), "ABCD");
        let twenty = "A".repeat(20);
        assert_eq!(normalize_symbol(&twenty).unwrap(), twenty);

        for bad in [
            "",
            "   ",
            "BTC",
            "BTC/USDT",
            "BTC-USDT",
            "BTC$USDT",
            "BTC USDT",
            "BTCUSDT_",
            "btcusdté",
            &"A".repeat(21),
        ] {
            assert_eq!(
                err_code(normalize_symbol(bad)),
                "invalid_params",
                "symbol {bad:?}"
            );
        }
    }

    #[test]
    fn timeframe_source_and_limit_validation() {
        for tf in ["15m", "1h", "4h", "1d"] {
            assert_eq!(validate_timeframe(tf).unwrap(), tf);
        }
        for bad in ["", "5m", "1H", "2h", "1D"] {
            assert_eq!(err_code(validate_timeframe(bad)), "invalid_params");
        }

        for source in ["fixture", "binance", "okx"] {
            assert_eq!(validate_source(source).unwrap(), source);
        }
        for bad in ["", "kraken", "Binance", "okxx"] {
            assert_eq!(err_code(validate_source(bad)), "invalid_params");
        }

        assert_eq!(validate_limit(1).unwrap(), 1);
        assert_eq!(validate_limit(10_000).unwrap(), 10_000);
        for bad in [0i64, -1, -500, 10_001, i64::MIN, i64::MAX] {
            assert_eq!(
                err_code(validate_limit(bad)),
                "invalid_params",
                "limit {bad}"
            );
        }
    }

    #[test]
    fn limit_json_validation_rejects_bool_negative_and_too_large() {
        assert_eq!(parse_limit_value(&json!(1)).unwrap(), 1);
        assert_eq!(parse_limit_value(&json!(500)).unwrap(), 500);
        assert_eq!(parse_limit_value(&json!(10_000)).unwrap(), 10_000);
        assert_eq!(parse_limit_value(&json!(500.0)).unwrap(), 500);
        for bad in [
            json!(true),
            json!(false),
            json!(null),
            json!("500"),
            json!(0),
            json!(-1),
            json!(-500),
            json!(10_001),
            json!(500.5),
            json!([500]),
        ] {
            assert_eq!(
                err_code(parse_limit_value(&bad)),
                "invalid_params",
                "value {bad}"
            );
        }
    }

    #[test]
    fn normalize_bars_aligns_dedupes_sorts_and_limits() {
        let bar_ms = timeframe_ms("1h").unwrap();
        let t0 = 1_704_067_200_000i64;
        let raw = vec![
            json!([t0 + bar_ms, 10.123456789012, 12.0, 9.0, 11.0, 100.0]),
            json!([t0 + 5, 99.0, 99.0, 99.0, 99.0, 99.0]), // aligns to t0, overrides earlier
            json!([t0, 1.0, 2.0, 0.5, 1.5, 5.0]), // earlier duplicate loses to t0+5? order: inserted before? see below
            json!([t0 + 2 * bar_ms, 20.0, 22.0, 19.0, 21.0, 200.0]),
            json!(["bad", 1.0, 1.0, 1.0, 1.0, 1.0]),
            json!([t0 + 3 * bar_ms, 1.0, 1.0]),
        ];
        // Last write for an aligned timestamp wins: t0+5 comes before t0 entry in the list,
        // so the later t0 item overwrites it. Use explicit order expectation.
        let bars = normalize_bars(&raw, "1h", None);
        assert_eq!(bars.len(), 3);
        assert!(bars.windows(2).all(|pair| pair[0].t < pair[1].t));
        assert_eq!(bars[0].t, t0);
        assert_eq!(bars[0].o, 1.0);
        assert_eq!(bars[1].t, t0 + bar_ms);
        assert_eq!(bars[1].o, 10.123456789);
        assert_eq!(bars[2].t, t0 + 2 * bar_ms);
        let limited = normalize_bars(&raw, "1h", Some(2));
        assert_eq!(limited.len(), 2);
        assert_eq!(limited[0].t, t0 + bar_ms);
        assert_eq!(limited[1].t, t0 + 2 * bar_ms);
        // Tail slice keeps the most recent bars.
        let limited_one = normalize_bars(&raw, "1h", Some(1));
        assert_eq!(limited_one[0].t, t0 + 2 * bar_ms);
    }

    #[test]
    fn normalize_bars_rounds_and_dedupes_last_wins() {
        let t0 = 1_704_067_200_000i64;
        let raw = vec![
            json!([t0, 1.0, 2.0, 0.5, 1.5, 5.0]),
            json!([t0, 2.0, 3.0, 1.5, 2.5, 7.0]),
        ];
        let bars = normalize_bars(&raw, "1h", None);
        assert_eq!(bars.len(), 1);
        assert_eq!(bars[0].o, 2.0);
        assert_eq!(bars[0].c, 2.5);
    }

    #[test]
    fn fixture_fetch_slices_bars_funding_basis_and_writes_cache() {
        let tmp = TestTempDir::new("fixture_fetch");
        let root = tmp.path();
        let bar_ms = timeframe_ms("1h").unwrap();
        let t0 = 1_704_067_200_000i64;
        let times: Vec<i64> = (0..5).map(|i| t0 + i * bar_ms).collect();
        let bars: Vec<Value> = times
            .iter()
            .enumerate()
            .map(|(i, t)| {
                json!([
                    t,
                    100.0 + i as f64,
                    101.0 + i as f64,
                    99.0 + i as f64,
                    100.5 + i as f64,
                    10.0 + i as f64
                ])
            })
            .collect();
        let funding = json!([
            [times[0], 0.0001],
            [times[1], 0.0002],
            [times[4], 0.0003],
            [times[4] + bar_ms, 0.0004],
            [times[4] + bar_ms + 1, 0.0005],
        ]);
        let basis = json!([
            [times[0], 1.0],
            [times[2], 3.0],
            [times[4], 5.0],
            [times[4] + bar_ms, 6.0],
        ]);
        let fixture = json!({
            "dataset_id": "BTCUSDT_1h",
            "symbol": "BTCUSDT",
            "timeframe": "1h",
            "source": "fixture",
            "start": times[0],
            "end": times[4],
            "bars": bars,
            "funding": funding,
            "basis_bps": basis,
        });
        write_text(
            &root.join("fixtures").join("BTCUSDT_1h.json"),
            &fixture.to_string(),
        );

        let payload =
            tauri::async_runtime::block_on(fetch_and_cache(" btcusdt ", "1h", 3, "fixture", root))
                .expect("fixture fetch should succeed");

        assert_eq!(payload.dataset_id, "BTCUSDT_1h");
        assert_eq!(payload.symbol, "BTCUSDT");
        assert_eq!(payload.timeframe, "1h");
        assert_eq!(payload.source, "fixture");
        assert_eq!(payload.bars, 3);
        assert_eq!(payload.start, times[2]);
        assert_eq!(payload.end, times[4]);

        let dataset = payload.dataset.as_object().unwrap();
        assert_eq!(dataset["dataset_id"], "BTCUSDT_1h");
        assert_eq!(dataset["symbol"], "BTCUSDT");
        assert_eq!(dataset["timeframe"], "1h");
        assert_eq!(dataset["source"], "fixture");
        assert_eq!(dataset["start"], times[2]);
        assert_eq!(dataset["end"], times[4]);
        let out_bars = dataset["bars"].as_array().unwrap();
        assert_eq!(out_bars.len(), 3);
        assert_eq!(out_bars[0][0], times[2]);
        assert_eq!(out_bars[2][0], times[4]);
        assert_eq!(
            dataset["funding"],
            json!([[times[4], 0.0003], [times[4] + bar_ms, 0.0004]])
        );
        assert_eq!(
            dataset["basis_bps"],
            json!([[times[2], 3.0], [times[4], 5.0]])
        );

        // Cache file is compact JSON with a trailing newline.
        let cache_path = root.join("cache").join("BTCUSDT_1h.json");
        assert!(cache_path.is_file());
        let cache_text = fs::read_to_string(&cache_path).unwrap();
        assert!(cache_text.ends_with('\n'));
        assert_eq!(
            cache_text,
            format!("{}\n", serde_json::to_string(&payload.dataset).unwrap())
        );
        assert!(!cache_text.trim_end().contains('\n'));

        // Listing sees the fixture plus its cached copy without duplicating it.
        let listed = storage::list_datasets(root);
        assert_eq!(listed.len(), 1);
        assert_eq!(listed[0].origin, "fixture");
        assert!(listed[0].cached_copy);
        assert_eq!(listed[0].bars, 5);

        // Raw dataset lookup still prefers the fixture file over the cache.
        let raw = storage::load_dataset(root, "BTCUSDT_1h").unwrap();
        assert_eq!(raw["bars"].as_array().unwrap().len(), 5);
    }

    #[test]
    fn fixture_fetch_full_limit_keeps_all_bars_and_basis() {
        let tmp = TestTempDir::new("fixture_full");
        let root = tmp.path();
        let bar_ms = timeframe_ms("4h").unwrap();
        let t0 = 1_704_067_200_000i64;
        let fixture = json!({
            "dataset_id": "ETHUSDT_4h",
            "symbol": "ETHUSDT",
            "timeframe": "4h",
            "source": "fixture",
            "start": t0,
            "end": t0 + bar_ms,
            "bars": [
                [t0, 10.0, 11.0, 9.0, 10.5, 2.0],
                [t0 + bar_ms, 10.5, 12.0, 10.0, 11.5, 3.0]
            ],
            "funding": [[t0, 0.0001]],
            "basis_bps": [[t0, 2.0], [t0 + bar_ms, 3.0]]
        });
        write_text(
            &root.join("fixtures").join("ETHUSDT_4h.json"),
            &fixture.to_string(),
        );
        let payload =
            tauri::async_runtime::block_on(fetch_and_cache("ETHUSDT", "4h", 10, "fixture", root))
                .unwrap();
        assert_eq!(payload.bars, 2);
        assert_eq!(payload.start, t0);
        assert_eq!(payload.end, t0 + bar_ms);
        assert_eq!(payload.dataset["funding"], json!([[t0, 0.0001]]));
        assert_eq!(
            payload.dataset["basis_bps"],
            json!([[t0, 2.0], [t0 + bar_ms, 3.0]])
        );
    }

    #[test]
    fn fixture_fetch_missing_or_invalid_file_errors() {
        let tmp = TestTempDir::new("fixture_missing");
        let root = tmp.path();
        let err =
            tauri::async_runtime::block_on(fetch_and_cache("DOGEUSDT", "1h", 10, "fixture", root))
                .unwrap_err();
        assert_eq!(err.error.code, "not_found");

        write_text(&root.join("fixtures").join("BTCUSDT_1h.json"), "{broken");
        let err =
            tauri::async_runtime::block_on(fetch_and_cache("BTCUSDT", "1h", 10, "fixture", root))
                .unwrap_err();
        assert_eq!(err.error.code, "not_found");
    }

    #[test]
    fn fetch_and_cache_validates_arguments_before_io() {
        let root = Path::new("definitely-not-read");
        let cases: [(ApiResult<FetchPayload>, &str); 5] = [
            (
                tauri::async_runtime::block_on(fetch_and_cache("BTC", "1h", 10, "fixture", root)),
                "symbol",
            ),
            (
                tauri::async_runtime::block_on(fetch_and_cache(
                    "BTCUSDT", "5m", 10, "fixture", root,
                )),
                "timeframe",
            ),
            (
                tauri::async_runtime::block_on(fetch_and_cache(
                    "BTCUSDT", "1h", 0, "fixture", root,
                )),
                "limit zero",
            ),
            (
                tauri::async_runtime::block_on(fetch_and_cache(
                    "BTCUSDT", "1h", 10_001, "fixture", root,
                )),
                "limit huge",
            ),
            (
                tauri::async_runtime::block_on(fetch_and_cache(
                    "BTCUSDT", "1h", 10, "kraken", root,
                )),
                "source",
            ),
        ];
        for (result, label) in cases {
            assert_eq!(err_code(result), "invalid_params", "case {label}");
        }
    }

    #[test]
    fn fetch_payload_serialization_has_exact_shape() {
        let payload = FetchPayload {
            dataset_id: "BTCUSDT_1h".to_string(),
            symbol: "BTCUSDT".to_string(),
            timeframe: "1h".to_string(),
            source: "binance".to_string(),
            bars: 2,
            start: 1000,
            end: 4600000,
            dataset: json!({"dataset_id": "BTCUSDT_1h", "bars": [[1000, 1, 2, 0, 1, 5]]}),
        };
        let value = serde_json::to_value(&payload).unwrap();
        let object = value.as_object().unwrap();
        let keys: Vec<&str> = object.keys().map(String::as_str).collect();
        for key in [
            "dataset_id",
            "symbol",
            "timeframe",
            "source",
            "bars",
            "start",
            "end",
            "dataset",
        ] {
            assert!(object.contains_key(key), "missing key {key}");
        }
        assert_eq!(keys.len(), 8);
        assert_eq!(value["dataset_id"], "BTCUSDT_1h");
        assert_eq!(value["bars"], 2);
        assert_eq!(value["start"], 1000);
        assert_eq!(value["end"], 4600000);
        assert!(value["dataset"].is_object());
    }

    #[test]
    fn okx_instrument_mapping_matches_python() {
        assert_eq!(okx_spot_inst("BTCUSDT"), "BTC-USDT");
        assert_eq!(okx_swap_inst("BTCUSDT"), "BTC-USDT-SWAP");
        assert_eq!(okx_spot_inst("BTCUSD"), "BTCUSD");
        assert_eq!(okx_swap_inst("BTCUSD"), "BTCUSD-SWAP");
    }

    #[test]
    #[ignore]
    fn live_fetch_binance_smoke() {
        let tmp = TestTempDir::new("live_binance");
        let root = tmp.path();
        let payload =
            tauri::async_runtime::block_on(fetch_and_cache("BTCUSDT", "1h", 50, "binance", root))
                .expect("live Binance fetch should succeed");
        assert!(payload.bars > 0, "expected at least one bar");
        assert_eq!(payload.dataset_id, "BTCUSDT_1h");
        assert_eq!(payload.symbol, "BTCUSDT");
        assert_eq!(payload.timeframe, "1h");
        assert_eq!(payload.source, "binance");
        let dataset = payload.dataset.as_object().expect("dataset object");
        for key in [
            "dataset_id",
            "symbol",
            "timeframe",
            "source",
            "start",
            "end",
            "bars",
            "funding",
            "basis_bps",
        ] {
            assert!(dataset.contains_key(key), "missing dataset key {key}");
        }
        assert!(dataset["basis_bps"].is_null());
        assert!(dataset["funding"].is_null() || dataset["funding"].is_array());
        let rows = dataset["bars"].as_array().expect("bars array");
        assert_eq!(rows.len(), payload.bars);
        let mut bars = Vec::new();
        let mut previous: Option<i64> = None;
        for row in rows {
            let arr = row.as_array().expect("bar array");
            assert_eq!(arr.len(), 6);
            let t = arr[0].as_i64().expect("bar timestamp int");
            if let Some(prev) = previous {
                assert!(t > prev, "bar timestamps must ascend uniquely");
            }
            previous = Some(t);
            bars.push(Bar {
                t,
                o: arr[1].as_f64().unwrap(),
                h: arr[2].as_f64().unwrap(),
                l: arr[3].as_f64().unwrap(),
                c: arr[4].as_f64().unwrap(),
                v: arr[5].as_f64().unwrap(),
            });
        }
        assert_eq!(payload.start, bars[0].t);
        assert_eq!(payload.end, bars[bars.len() - 1].t);
        let report = gap_report(&bars, "1h");
        assert!(!report.has_gaps, "unexpected gaps: {:?}", report.gaps);
        assert!(root.join("cache").join("BTCUSDT_1h.json").is_file());
    }

    #[test]
    #[ignore]
    fn live_fetch_okx_smoke() {
        let tmp = TestTempDir::new("live_okx");
        let root = tmp.path();
        let payload =
            tauri::async_runtime::block_on(fetch_and_cache("BTCUSDT", "1h", 50, "okx", root))
                .expect("live OKX fetch should succeed");
        assert!(payload.bars > 0, "expected at least one bar");
        assert_eq!(payload.dataset_id, "BTCUSDT_1h");
        assert_eq!(payload.symbol, "BTCUSDT");
        assert_eq!(payload.timeframe, "1h");
        assert_eq!(payload.source, "okx");
        let dataset = payload.dataset.as_object().expect("dataset object");
        for key in [
            "dataset_id",
            "symbol",
            "timeframe",
            "source",
            "start",
            "end",
            "bars",
            "funding",
            "basis_bps",
        ] {
            assert!(dataset.contains_key(key), "missing dataset key {key}");
        }
        assert!(dataset["basis_bps"].is_null());
        assert!(dataset["funding"].is_null() || dataset["funding"].is_array());
        let rows = dataset["bars"].as_array().expect("bars array");
        assert_eq!(rows.len(), payload.bars);
        let mut bars = Vec::new();
        let mut previous: Option<i64> = None;
        for row in rows {
            let arr = row.as_array().expect("bar array");
            assert_eq!(arr.len(), 6);
            let t = arr[0].as_i64().expect("bar timestamp int");
            if let Some(prev) = previous {
                assert!(t > prev, "bar timestamps must ascend uniquely");
            }
            previous = Some(t);
            bars.push(Bar {
                t,
                o: arr[1].as_f64().unwrap(),
                h: arr[2].as_f64().unwrap(),
                l: arr[3].as_f64().unwrap(),
                c: arr[4].as_f64().unwrap(),
                v: arr[5].as_f64().unwrap(),
            });
        }
        assert_eq!(payload.start, bars[0].t);
        assert_eq!(payload.end, bars[bars.len() - 1].t);
        let report = gap_report(&bars, "1h");
        assert!(!report.has_gaps, "unexpected gaps: {:?}", report.gaps);
        assert!(root.join("cache").join("BTCUSDT_1h.json").is_file());
    }
}
