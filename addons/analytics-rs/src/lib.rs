//! Optional `napi-rs` native addon for Cakebase cold observability storage.
//!
//! When compiled and installed, this crate can replace the pure-TS gzipped NDJSON
//! fallback in `@cakebase/observability/src/cold.ts` with native Apache Parquet
//! writing and DataFusion SQL querying over cold archive partitions.

use napi::bindgen_prelude::*;
use napi_derive::napi;

/// Result metadata returned by `export_parquet`.
#[napi(object)]
pub struct ExportParquetResult {
    pub archive_path: String,
    pub row_count: u32,
    pub bytes_written: u32,
}

/// Export NDJSON log records into an Apache Parquet file at `out_path`.
///
/// Scaffold stub: wire `arrow`/`parquet` writers here when enabling the native addon.
#[napi]
pub fn export_parquet(_ndjson_path: String, out_path: String) -> Result<ExportParquetResult> {
    Err(Error::from_reason(format!(
        "cakebase_analytics_rs is a scaffold stub; Parquet export to {out_path} is not yet compiled with arrow/parquet features"
    )))
}

/// Run a read-only DataFusion SQL query over Parquet files matching `parquet_glob`.
///
/// Returns JSON-encoded row array.
/// Scaffold stub: wire `datafusion` execution context here when enabling the native addon.
#[napi]
pub fn query_parquet_sql(parquet_glob: String, _sql: String) -> Result<String> {
    Err(Error::from_reason(format!(
        "cakebase_analytics_rs is a scaffold stub; DataFusion SQL over {parquet_glob} is not yet compiled with datafusion features"
    )))
}
