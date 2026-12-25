"""Tencent Ads mini-program reservations, delivered from a durable SQLite outbox."""
import json
import logging
import http.client
import re
import secrets
import sqlite3
import time
from urllib.error import HTTPError
from urllib.parse import urlencode
from urllib.request import HTTPRedirectHandler, Request, build_opener


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def initialize(db):
    db.execute('''CREATE TABLE IF NOT EXISTS ad_reservations(
        lead_id TEXT PRIMARY KEY REFERENCES leads(id) ON DELETE CASCADE,
        account_id INTEGER NOT NULL, dataset_id INTEGER NOT NULL, click_id TEXT NOT NULL,
        occurred INTEGER NOT NULL, due INTEGER NOT NULL, attempts INTEGER NOT NULL DEFAULT 0,
        state TEXT NOT NULL DEFAULT 'pending', result TEXT NOT NULL DEFAULT '')''')
    db.execute('CREATE INDEX IF NOT EXISTS ad_reservations_due ON ad_reservations(state,due)')


def destination(folder, tenant_id):
    # Private file is atomically replaceable for token rotation, independent of code releases.
    try:
        routes = json.loads((folder / 'tencent-ads.json').read_text(encoding='utf-8-sig'))
        route = routes[tenant_id]
        account, dataset, token = (route[key] for key in ('account_id', 'user_action_set_id', 'access_token'))
        if all(type(n) is int and 0 < n < 2**63 for n in (account, dataset)) and isinstance(token, str) and token.strip():
            return account, dataset, token.strip()
    except FileNotFoundError:
        pass
    except (KeyError, TypeError, OSError, ValueError):
        return None


def enqueue(db, route, lead_id, click, timestamp):
    if not route or not isinstance(click, str) or not re.fullmatch(r'[A-Za-z0-9._~=-]{1,512}', click):
        return
    db.execute('''INSERT INTO ad_reservations(lead_id,account_id,dataset_id,click_id,occurred,due)
                  VALUES(?,?,?,?,?,?) ON CONFLICT(lead_id) DO NOTHING''',
               (lead_id, *route[:2], click, timestamp, timestamp))


def send(event, route, appid):
    query = urlencode({'access_token': route[2], 'timestamp': int(time.time()), 'nonce': secrets.token_hex(12)})
    action = {'action_type': 'RESERVATION', 'outer_action_id': event['lead_id'],
              'action_time': event['occurred'], 'channel': 'TENCENT',
              'user_id': {'wechat_app_id': appid, 'wechat_openid': event['openid']},
              'trace': {'click_id': event['click_id']}}
    payload = {'account_id': event['account_id'], 'user_action_set_id': event['dataset_id'], 'actions': [action]}
    request = Request('https://api.e.qq.com/v3.0/user_actions/add?' + query,
                      data=json.dumps(payload).encode(), headers={'Content-Type': 'application/json'})
    try:
        with build_opener(NoRedirect()).open(request, timeout=8) as response:
            code = json.loads(response.read(65536))['code']
        return str(code) if type(code) is int else 'response'
    except HTTPError as exc:
        return 'http-' + str(exc.code)
    except (OSError, http.client.HTTPException, ValueError, TypeError, KeyError):
        return 'network-or-response'


def deliver_one(store, appid, transmit=send):
    timestamp = int(time.time())
    with store.connect() as db:
        db.execute('BEGIN IMMEDIATE')
        event = db.execute('''SELECT r.*, l.tenant_id, l.openid, t.active FROM ad_reservations r
            JOIN leads l ON l.id=r.lead_id JOIN tenants t ON t.id=l.tenant_id
            WHERE r.state='pending' AND r.due<=? ORDER BY r.due LIMIT 1''', (timestamp,)).fetchone()
        if not event:
            return False
        # After a crash the lease expires, and the same outer_action_id is reused.
        db.execute('UPDATE ad_reservations SET due=?,attempts=attempts+1 WHERE lead_id=?',
                   (timestamp + 90, event['lead_id']))
    route = destination(store.folder, event['tenant_id'])
    if timestamp - event['occurred'] >= 86400:
        result = 'expired'
    elif not event['active'] or not route or route[:2] != (event['account_id'], event['dataset_id']):
        result = 'route-unavailable'
    else:
        result = transmit(event, route, appid)
    attempts = event['attempts'] + 1
    state = 'accepted' if result == '0' else 'pending'
    if result in ('expired', 'route-unavailable') or (state == 'pending' and attempts >= 30):
        state = 'failed'
    with store.connect() as db:
        db.execute('''UPDATE ad_reservations SET result=?,state=?,due=?,click_id=CASE WHEN ?='pending'
                      THEN click_id ELSE '' END WHERE lead_id=? AND attempts=?''',
                   (result, state, timestamp + min(3600, 60 * 2**min(attempts-1, 6)), state, event['lead_id'], attempts))
    return True


def run(store, appid, stop):
    while not stop.is_set():
        try:
            if deliver_one(store, appid):
                continue
        except (sqlite3.Error, OSError):
            logging.warning('Tencent Ads reservation queue temporarily unavailable')
        stop.wait(10)
