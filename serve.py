"""Sert Belay en local : python serve.py [port], puis http://localhost:8000"""
import functools, http.server, pathlib, sys

class Handler(http.server.SimpleHTTPRequestHandler):
    # Sous Windows, le type des .js vient du registre et peut être faux.
    extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map, ".js": "text/javascript", ".css": "text/css"}
    def end_headers(self):
        self.send_header("Cache-Control", "no-cache")
        super().end_headers()
    def log_message(self, *args): pass

if __name__ == "__main__":
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8000
    root = pathlib.Path(__file__).parent
    print(f"Belay : http://localhost:{port}  (Ctrl+C pour arrêter)", flush=True)
    http.server.ThreadingHTTPServer(("127.0.0.1", port), functools.partial(Handler, directory=root)).serve_forever()
