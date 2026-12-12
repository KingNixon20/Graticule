#!/usr/bin/env python3
"""
Graticule — static file server for the Analog CRT Oscilloscope SPA.

Serves the project directory on port 24456.
"""

from __future__ import annotations

import argparse
import os
from pathlib import Path

from flask import Flask, send_from_directory, abort

BASE_DIR = Path(__file__).resolve().parent
PORT = 24456

app = Flask(__name__, static_folder=None)

# Cache-control: keep HTML fresh, allow assets to cache briefly
CACHE_ASSETS = "public, max-age=60"
CACHE_HTML = "no-store"


def _safe_join(root: Path, rel: str) -> Path:
    """Resolve rel under root, rejecting path traversal."""
    candidate = (root / rel).resolve()
    if not str(candidate).startswith(str(root.resolve())):
        abort(403)
    return candidate


@app.after_request
def add_headers(resp):
    # Allow module scripts + local assets
    resp.headers["X-Content-Type-Options"] = "nosniff"
    return resp


@app.route("/")
def index():
    resp = send_from_directory(BASE_DIR, "index.html")
    resp.headers["Cache-Control"] = CACHE_HTML
    return resp


@app.route("/<path:path>")
def assets(path: str):
    file_path = _safe_join(BASE_DIR, path)
    if not file_path.is_file():
        abort(404)

    resp = send_from_directory(BASE_DIR, path)
    if path.endswith(".html"):
        resp.headers["Cache-Control"] = CACHE_HTML
    else:
        resp.headers["Cache-Control"] = CACHE_ASSETS

    # Correct MIME for ES modules
    if path.endswith(".js") or path.endswith(".mjs"):
        resp.headers["Content-Type"] = "application/javascript; charset=utf-8"
        resp.headers["Cache-Control"] = "no-store"
    elif path.endswith(".css"):
        resp.headers["Content-Type"] = "text/css; charset=utf-8"
        resp.headers["Cache-Control"] = "no-store"

    return resp


def main() -> None:
    parser = argparse.ArgumentParser(description="Serve Graticule on port 24456")
    parser.add_argument("--host", default="0.0.0.0", help="Bind address (default: 0.0.0.0)")
    parser.add_argument("--port", type=int, default=PORT, help=f"Port (default: {PORT})")
    parser.add_argument("--debug", action="store_true", help="Enable Flask debug mode")
    args = parser.parse_args()

    print(f"Graticule oscilloscope")
    print(f"Serving {BASE_DIR}")
    print(f"  → http://{args.host}:{args.port}/")

    app.run(host=args.host, port=args.port, debug=args.debug, threaded=True)


if __name__ == "__main__":
    main()
