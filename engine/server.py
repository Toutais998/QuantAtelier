"""Stdlib HTTP bridge serving the web UI and JSON simulation API.

Implements Docs/CONTRACT.md §8 with ``ThreadingHTTPServer`` and
``BaseHTTPRequestHandler`` only (no third-party runtime dependencies).
"""

from __future__ import annotations

import argparse
import json
import math
import mimetypes
import os
import signal
import sys
import threading
import urllib.parse
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any

from engine import __version__
from engine.data_fetcher import (
    UpstreamError,
    fetch_and_cache,
    list_datasets,
    load_dataset,
)
from engine.simulator import ValidationError, simulate

REPO_ROOT = Path(__file__).resolve().parent.parent
DEFAULT_WEB_DIR = REPO_ROOT / "web"
DEFAULT_DATA_DIR = REPO_ROOT / "data"
SERVICE_NAME = "quantatelier-engine"
MAX_BODY_BYTES = 2_000_000

MIME_TYPES: dict[str, str] = {
    ".html": "text/html; charset=utf-8",
    ".htm": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".mjs": "text/javascript; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".map": "application/json; charset=utf-8",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".gif": "image/gif",
    ".webp": "image/webp",
    ".ico": "image/x-icon",
    ".woff": "font/woff",
    ".woff2": "font/woff2",
    ".ttf": "font/ttf",
    ".otf": "font/otf",
    ".wasm": "application/wasm",
    ".txt": "text/plain; charset=utf-8",
}


class ApiError(Exception):
    """Internal control-flow error converted into the JSON error envelope."""

    def __init__(self, status: int, code: str, message: str) -> None:
        super().__init__(message)
        self.status = status
        self.code = code
        self.message = message


def round_floats(value: Any, digits: int = 6) -> Any:
    """Recursively round floats to ``digits`` decimals for outgoing JSON."""
    if isinstance(value, bool) or value is None:
        return value
    if isinstance(value, float):
        if not math.isfinite(value):
            return None
        rounded = round(value, digits)
        return 0.0 if rounded == 0 else rounded
    if isinstance(value, dict):
        return {key: round_floats(item, digits) for key, item in value.items()}
    if isinstance(value, (list, tuple)):
        return [round_floats(item, digits) for item in value]
    return value


def _guess_mime(path: Path) -> str:
    suffix = path.suffix.lower()
    if suffix in MIME_TYPES:
        return MIME_TYPES[suffix]
    guessed = mimetypes.guess_type(str(path))[0]
    if guessed:
        if guessed.startswith("text/") or guessed in (
            "application/javascript",
            "application/json",
        ):
            return f"{guessed}; charset=utf-8"
        return guessed
    return "application/octet-stream"


def _resolve_default_data_dir() -> Path:
    raw = os.environ.get("QA_DATA_DIR")
    if raw:
        candidate = Path(raw).expanduser()
        if not candidate.is_absolute():
            candidate = REPO_ROOT / candidate
        return candidate
    return DEFAULT_DATA_DIR


class QuantAtelierServer(ThreadingHTTPServer):
    """HTTP server carrying runtime config for handlers."""

    daemon_threads = True
    allow_reuse_address = True

    def __init__(
        self,
        server_address: tuple[str, int],
        handler_cls: type[BaseHTTPRequestHandler],
        *,
        data_dir: Path,
        web_dir: Path,
        source: str = "binance",
        quiet: bool = False,
    ) -> None:
        super().__init__(server_address, handler_cls)
        self.data_dir = Path(data_dir)
        self.web_dir = Path(web_dir)
        self.source = source
        self.quiet = quiet


def create_server(
    host: str = "127.0.0.1",
    port: int = 8787,
    *,
    data_dir: str | Path | None = None,
    web_dir: str | Path | None = None,
    source: str | None = None,
    quiet: bool = False,
) -> QuantAtelierServer:
    """Create a configured server (useful for tests with port=0)."""
    resolved_data = (
        Path(data_dir) if data_dir is not None else _resolve_default_data_dir()
    )
    resolved_web = Path(web_dir) if web_dir is not None else DEFAULT_WEB_DIR
    resolved_source = source or os.environ.get("QA_DATA_SOURCE", "binance")
    return QuantAtelierServer(
        (host, int(port)),
        QuantAtelierHandler,
        data_dir=resolved_data,
        web_dir=resolved_web,
        source=resolved_source,
        quiet=quiet,
    )


class QuantAtelierHandler(BaseHTTPRequestHandler):
    """Request handler for static files and the JSON API."""

    protocol_version = "HTTP/1.1"
    server_version = "QuantAtelier/0.1.0"
    sys_version = ""

    # -- logging -----------------------------------------------------------

    def log_message(self, fmt: str, *args: Any) -> None:
        if getattr(self.server, "quiet", False):
            return
        stamp = datetime.now(timezone.utc).strftime("%H:%M:%S")
        sys.stderr.write(
            f"[server {stamp}] {self.address_string()} {fmt % args}\n"
        )

    # -- response helpers --------------------------------------------------

    def _cors_headers(self) -> None:
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header(
            "Access-Control-Allow-Headers",
            "Content-Type, Accept, Origin, X-Requested-With",
        )
        self.send_header("Access-Control-Max-Age", "600")

    def _send_json(self, status: int, payload: Any) -> None:
        body = json.dumps(
            round_floats(payload),
            ensure_ascii=False,
            separators=(",", ":"),
            allow_nan=False,
        ).encode("utf-8")
        self.send_response(status)
        self._cors_headers()
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def _send_error(self, status: int, code: str, message: str) -> None:
        self._send_json(status, {"error": {"code": code, "message": message}})

    def _read_json_body(self) -> dict[str, Any]:
        raw_length = self.headers.get("Content-Length")
        if raw_length is None:
            raise ApiError(400, "invalid_request", "request body is required")
        try:
            length = int(raw_length)
        except (TypeError, ValueError) as exc:
            raise ApiError(
                400, "invalid_request", "invalid Content-Length header"
            ) from exc
        if length <= 0:
            raise ApiError(400, "invalid_request", "request body is empty")
        if length > MAX_BODY_BYTES:
            raise ApiError(413, "payload_too_large", "request body is too large")
        raw = self.rfile.read(length)
        try:
            payload = json.loads(raw.decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError) as exc:
            raise ApiError(
                400, "invalid_request", f"request body must be valid JSON: {exc}"
            ) from exc
        if not isinstance(payload, dict):
            raise ApiError(
                400, "invalid_request", "request body must be a JSON object"
            )
        return payload

    # -- API handlers ------------------------------------------------------

    def _handle_health(self) -> None:
        datasets = list_datasets(self.server.data_dir)
        self._send_json(
            200,
            {
                "status": "ok",
                "service": SERVICE_NAME,
                "version": __version__,
                "datasets": len(datasets),
                "data_dir": str(self.server.data_dir),
                "source": self.server.source,
            },
        )

    def _handle_datasets(self) -> None:
        self._send_json(200, {"datasets": list_datasets(self.server.data_dir)})

    def _handle_dataset(self, raw_id: str) -> None:
        dataset_id = urllib.parse.unquote(raw_id).strip()
        if not dataset_id:
            raise ApiError(400, "invalid_params", "dataset_id is required")
        dataset = load_dataset(dataset_id, self.server.data_dir)
        if dataset is None:
            raise ApiError(
                404, "dataset_not_found", f"dataset not found: {dataset_id}"
            )
        self._send_json(200, dataset)

    def _handle_paper_status(self) -> None:
        self._send_json(
            200,
            {
                "phase": "phase_2_planned",
                "running": False,
                "host": "Toutais-Linux",
                "last_heartbeat": None,
                "positions": [],
                "equity": None,
                "note": (
                    "Paper trading is planned for Phase 2; this endpoint is a "
                    "read-only status placeholder."
                ),
            },
        )

    def _handle_simulate(self) -> None:
        body = self._read_json_body()
        dataset_id = body.get("dataset_id")
        if not isinstance(dataset_id, str) or not dataset_id.strip():
            raise ApiError(400, "invalid_params", "dataset_id is required")
        dataset = load_dataset(dataset_id.strip(), self.server.data_dir)
        if dataset is None:
            raise ApiError(
                404, "dataset_not_found", f"dataset not found: {dataset_id}"
            )
        try:
            result = simulate(dataset, body)
        except ValidationError as exc:
            raise ApiError(400, "invalid_params", str(exc)) from exc
        self._send_json(200, result)

    def _handle_fetch(self) -> None:
        body = self._read_json_body()
        symbol = body.get("symbol")
        timeframe = body.get("timeframe")
        limit = body.get("limit", 500)
        source = body.get("source", self.server.source)
        try:
            dataset = fetch_and_cache(
                symbol,
                timeframe,
                limit,
                source,
                data_dir=self.server.data_dir,
            )
        except ValueError as exc:
            raise ApiError(400, "invalid_params", str(exc)) from exc
        except UpstreamError as exc:
            raise ApiError(502, "upstream_unavailable", str(exc)) from exc
        payload = {
            "dataset_id": dataset["dataset_id"],
            "symbol": dataset["symbol"],
            "timeframe": dataset["timeframe"],
            "source": dataset["source"],
            "bars": len(dataset.get("bars") or []),
            "start": dataset.get("start"),
            "end": dataset.get("end"),
            "dataset": dataset,
        }
        self._send_json(200, payload)

    # -- static files ------------------------------------------------------

    def _resolve_static(self, raw_path: str) -> Path | None:
        decoded = urllib.parse.unquote(raw_path)
        if "\x00" in decoded or "\\" in decoded:
            return None
        web_root = self.server.web_dir.resolve()
        if decoded in ("", "/"):
            relative = "index.html"
        else:
            relative = decoded.lstrip("/")
        if not relative:
            relative = "index.html"
        try:
            candidate = (web_root / relative).resolve()
            candidate.relative_to(web_root)
        except (OSError, ValueError):
            return None
        if candidate.is_dir():
            try:
                candidate = (candidate / "index.html").resolve()
                candidate.relative_to(web_root)
            except (OSError, ValueError):
                return None
        if not candidate.is_file():
            return None
        return candidate

    def _serve_static(self, path: str) -> None:
        target = self._resolve_static(path)
        if target is None:
            self._send_error(404, "not_found", f"static file not found: {path}")
            return
        try:
            body = target.read_bytes()
        except OSError as exc:
            raise ApiError(500, "internal_error", f"cannot read static file: {exc}") from exc
        self.send_response(200)
        self._cors_headers()
        self.send_header("Content-Type", _guess_mime(target))
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-cache")
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    # -- dispatch ----------------------------------------------------------

    def _run_guarded(self, handler: Any) -> None:
        try:
            handler()
        except ApiError as exc:
            self._send_error(exc.status, exc.code, exc.message)
        except (BrokenPipeError, ConnectionResetError):
            pass
        except Exception as exc:  # pragma: no cover - defensive safety net
            sys.stderr.write(f"[server] unhandled error: {exc}\n")
            try:
                self._send_error(500, "internal_error", "internal server error")
            except Exception:
                pass

    def _route_get(self) -> None:
        path = urllib.parse.urlsplit(self.path).path
        if path == "/api/health":
            self._handle_health()
        elif path == "/api/datasets":
            self._handle_datasets()
        elif path == "/api/paper/status":
            self._handle_paper_status()
        elif path.startswith("/api/dataset/"):
            self._handle_dataset(path[len("/api/dataset/") :])
        elif path.startswith("/api/"):
            raise ApiError(404, "not_found", f"unknown API endpoint: {path}")
        else:
            self._serve_static(path)

    def _route_post(self) -> None:
        path = urllib.parse.urlsplit(self.path).path
        if path == "/api/simulate":
            self._handle_simulate()
        elif path == "/api/fetch":
            self._handle_fetch()
        elif path.startswith("/api/"):
            raise ApiError(404, "not_found", f"unknown API endpoint: {path}")
        else:
            raise ApiError(405, "method_not_allowed", "POST is not allowed here")

    def do_OPTIONS(self) -> None:  # noqa: N802 - BaseHTTPRequestHandler API
        self.send_response(204)
        self._cors_headers()
        self.send_header("Content-Length", "0")
        self.end_headers()

    def do_GET(self) -> None:  # noqa: N802
        self._run_guarded(self._route_get)

    def do_HEAD(self) -> None:  # noqa: N802
        self._run_guarded(self._route_get)

    def do_POST(self) -> None:  # noqa: N802
        self._run_guarded(self._route_post)

    def do_PUT(self) -> None:  # noqa: N802
        self._run_guarded(
            lambda: (_ for _ in ()).throw(
                ApiError(405, "method_not_allowed", "method not allowed")
            )
        )

    def do_DELETE(self) -> None:  # noqa: N802
        self.do_PUT()


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="quantatelier-server",
        description="QuantAtelier local engine HTTP bridge.",
    )
    parser.add_argument(
        "--host",
        default=os.environ.get("QA_HOST", "127.0.0.1"),
        help="Bind host (default: QA_HOST or 127.0.0.1)",
    )
    parser.add_argument(
        "--port",
        type=int,
        default=int(os.environ.get("QA_PORT", "8787")),
        help="Bind port (default: QA_PORT or 8787)",
    )
    parser.add_argument(
        "--data-dir",
        default=None,
        help="Data directory containing fixtures/ and cache/ (default: QA_DATA_DIR or data)",
    )
    args = parser.parse_args(argv)

    data_dir = (
        Path(args.data_dir) if args.data_dir is not None else _resolve_default_data_dir()
    )
    try:
        server = create_server(args.host, args.port, data_dir=data_dir)
    except OSError as exc:
        print(f"[server] failed to bind {args.host}:{args.port}: {exc}", file=sys.stderr)
        return 1

    actual_port = server.server_address[1]
    print(
        f"[server] {SERVICE_NAME} v{__version__} listening on "
        f"http://{args.host}:{actual_port} (data_dir={server.data_dir})",
        flush=True,
    )

    shutdown_started = threading.Event()

    def _request_shutdown(signum: int, _frame: Any) -> None:
        if shutdown_started.is_set():
            return
        shutdown_started.set()
        print("\n[server] shutdown signal received, stopping...", flush=True)
        # shutdown() must be called from a different thread than serve_forever().
        threading.Thread(target=server.shutdown, daemon=True).start()

    try:
        signal.signal(signal.SIGINT, _request_shutdown)
        signal.signal(signal.SIGTERM, _request_shutdown)
    except ValueError:
        pass  # signal handlers only installable from the main thread

    try:
        server.serve_forever(poll_interval=0.2)
    except KeyboardInterrupt:
        pass
    finally:
        try:
            server.server_close()
        except OSError:
            pass
        print("[server] stopped", flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
