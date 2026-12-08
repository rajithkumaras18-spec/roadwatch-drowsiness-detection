#!/usr/bin/env python3
"""Static server with strict security headers. Usage: python3 server.py [--port 8080] [--host 127.0.0.1] [--cert c.pem --key k.pem]
Camera access needs HTTPS or localhost. For a phone on your Wi-Fi, pass --cert/--key (e.g. made with mkcert) and --host 0.0.0.0."""
import argparse, ssl
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
HEADERS = {
 "Content-Security-Policy": "default-src 'none'; script-src 'self' 'wasm-unsafe-eval' 'unsafe-eval'; style-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self'; worker-src 'self' blob:; base-uri 'none'; form-action 'none'; object-src 'none'; frame-ancestors 'none'",
 "Permissions-Policy": "camera=(self), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()",
 "Referrer-Policy": "no-referrer", "X-Content-Type-Options": "nosniff", "X-Frame-Options": "DENY",
 "Cross-Origin-Opener-Policy": "same-origin", "Cross-Origin-Resource-Policy": "same-origin", "Cache-Control": "no-cache",
 "Strict-Transport-Security": "max-age=31536000"}
class H(SimpleHTTPRequestHandler):
    extensions_map = {**SimpleHTTPRequestHandler.extensions_map, ".wasm": "application/wasm", ".js": "text/javascript", ".data": "application/octet-stream", ".binarypb": "application/octet-stream"}
    def end_headers(self):
        for k, v in HEADERS.items(): self.send_header(k, v)
        super().end_headers()
    def log_message(self, *a): pass   # no request logging
ap = argparse.ArgumentParser(); ap.add_argument("--host", default="127.0.0.1"); ap.add_argument("--port", type=int, default=8080)
ap.add_argument("--cert"); ap.add_argument("--key"); a = ap.parse_args()
srv = ThreadingHTTPServer((a.host, a.port), H)
if a.cert: 
    c = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER); c.load_cert_chain(a.cert, a.key); srv.socket = c.wrap_socket(srv.socket, server_side=True)
print(f"Roadwatch on {'https' if a.cert else 'http'}://{a.host}:{a.port}"); srv.serve_forever()
