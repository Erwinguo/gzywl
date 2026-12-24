"""Loopback-only disposable browser fixture. No production test endpoints are installed."""
import json
import sys
import tempfile
import threading
from http.server import ThreadingHTTPServer
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from backend.server import Application, handler
from backend.core import now, password_hash
from test_platform import PNG, FakeWeChat

with tempfile.TemporaryDirectory(prefix='lead-browser-') as folder:
    app = Application(folder, 'admin', 'browser-test-password-2026', FakeWeChat())
    with app.store.connect() as db:
        tenant = 'a' * 24
        db.execute('INSERT INTO tenants VALUES(?,?,?,?,?,?,?)',
                   (tenant, 'Browser QA', 'browser-qa', 1, 'Browser QA', 'QA consent', now()))
        db.execute('INSERT INTO accounts VALUES(?,?,?,?,?)',
                   ('b'*24, 'qa-client', password_hash('browser-client-password'), 'client', tenant))
        for slot in (0, 1):
            media = str(slot)*32
            (Path(folder)/'media'/media).write_bytes(PNG)
            db.execute('INSERT INTO media VALUES(?,?,?,?,?)', (media, tenant, slot, 'image/png', media))
        db.execute('INSERT INTO leads(id,tenant_id,openid,phone,source,consent,created,last_seen) VALUES(?,?,?,?,?,?,?,?)',
                   ('c'*24,tenant,'browser-fixture-user','13800138000','browser-qa','QA consent',now(),now()))
    server = ThreadingHTTPServer(('127.0.0.1', 0), handler(app))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    print(json.dumps({'port':server.server_port}), flush=True)
    try:
        sys.stdin.readline()
    finally:
        server.shutdown()
        server.server_close()
