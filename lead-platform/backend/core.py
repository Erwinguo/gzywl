import hashlib
import hmac
import os
import secrets
import sqlite3
from contextlib import contextmanager
from datetime import datetime, timezone, timedelta
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


class AppError(Exception):
    def __init__(self, message, status=400):
        self.message, self.status = message, status


def now():
    return datetime.now(timezone(timedelta(hours=8))).isoformat(timespec='seconds')


def password_hash(password):
    salt = secrets.token_hex(16)
    return salt + ':' + hashlib.scrypt(password.encode(), salt=salt.encode(), n=16384, r=8, p=1).hex()


def password_ok(password, stored):
    salt, digest = stored.split(':')
    return hmac.compare_digest(digest, hashlib.scrypt(password.encode(), salt=salt.encode(), n=16384, r=8, p=1).hex())


def token_hash(value):
    return hashlib.sha256(value.encode()).hexdigest()


def text(data, key, maximum=100, minimum=1):
    value = data.get(key, '')
    if not isinstance(value, str) or not minimum <= len(value.strip()) <= maximum:
        raise AppError(f'{key} 长度应为 {minimum}～{maximum} 个字符')
    if any((ord(c) < 32 and c not in '\t\n\r') or 0xD800 <= ord(c) <= 0xDFFF or ord(c) in (0xFFFE, 0xFFFF) for c in value):
        raise AppError(f'{key} 包含无效字符')
    return value.strip()


class Store:
    def __init__(self, folder, username, password):
        self.folder = Path(folder)
        self.folder.mkdir(parents=True, exist_ok=True)
        (self.folder / 'media').mkdir(exist_ok=True)
        self.path = self.folder / 'leads.sqlite3'
        with self.connect() as db:
            db.executescript('''
            PRAGMA journal_mode=WAL;
            CREATE TABLE IF NOT EXISTS migrations(version INTEGER PRIMARY KEY);
            CREATE TABLE IF NOT EXISTS tenants(
              id TEXT PRIMARY KEY,name TEXT NOT NULL,slug TEXT NOT NULL UNIQUE,
              active INTEGER NOT NULL DEFAULT 0,title TEXT NOT NULL,consent TEXT NOT NULL,created TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS accounts(
              id TEXT PRIMARY KEY,username TEXT NOT NULL UNIQUE,password TEXT NOT NULL,
              role TEXT NOT NULL CHECK(role IN ('admin','client')),tenant_id TEXT REFERENCES tenants(id));
            CREATE TABLE IF NOT EXISTS media(
              id TEXT PRIMARY KEY,tenant_id TEXT NOT NULL REFERENCES tenants(id),
              slot INTEGER NOT NULL CHECK(slot BETWEEN 0 AND 2),mime TEXT NOT NULL,path TEXT NOT NULL,
              UNIQUE(tenant_id,slot));
            CREATE TABLE IF NOT EXISTS sessions(
              token TEXT PRIMARY KEY,account_id TEXT REFERENCES accounts(id),tenant_id TEXT REFERENCES tenants(id),
              openid TEXT,authorized INTEGER NOT NULL DEFAULT 0,expires INTEGER NOT NULL);
            CREATE TABLE IF NOT EXISTS leads(
              id TEXT PRIMARY KEY,tenant_id TEXT NOT NULL REFERENCES tenants(id),openid TEXT NOT NULL,
              phone TEXT NOT NULL,source TEXT NOT NULL,consent TEXT NOT NULL,created TEXT NOT NULL,
              last_seen TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'new',note TEXT NOT NULL DEFAULT '',
              UNIQUE(tenant_id,openid,phone));
            CREATE TABLE IF NOT EXISTS audit(
              id INTEGER PRIMARY KEY,account_id TEXT,action TEXT NOT NULL,tenant_id TEXT,created TEXT NOT NULL);
            INSERT OR IGNORE INTO migrations VALUES(1);
            ''')
            if 'subject_id' not in {row[1] for row in db.execute('PRAGMA table_info(audit)')}:
                db.execute('ALTER TABLE audit ADD COLUMN subject_id TEXT')
            db.execute('CREATE INDEX IF NOT EXISTS audit_tenant_page ON audit(tenant_id,id)')
            db.execute('INSERT OR IGNORE INTO migrations VALUES(2)')
            db.execute('''CREATE TABLE IF NOT EXISTS tenant_pages(
                tenant_id TEXT PRIMARY KEY REFERENCES tenants(id),
                page_variant TEXT NOT NULL CHECK(page_variant IN ('classic','direct')),
                top_button_text TEXT NOT NULL,bottom_button_text TEXT NOT NULL,auth_button_text TEXT NOT NULL,materials_button_text TEXT NOT NULL,consult_phone TEXT NOT NULL)''')
            db.execute('INSERT OR IGNORE INTO migrations VALUES(3)')
            from .branches import initialize
            initialize(db)
            from . import tencent_ads
            tencent_ads.initialize(db)
            if not db.execute("SELECT 1 FROM accounts WHERE role='admin'").fetchone():
                if len(password) < 12:
                    raise RuntimeError('首次启动必须设置至少 12 位 ADMIN_PASSWORD')
                db.execute('INSERT INTO accounts VALUES(?,?,?,?,NULL)',
                           (secrets.token_hex(12), username, password_hash(password), 'admin'))

    @contextmanager
    def connect(self):
        db = sqlite3.connect(self.path, timeout=15)
        db.row_factory = sqlite3.Row
        db.execute('PRAGMA foreign_keys=ON')
        try:
            with db:
                yield db
        finally:
            db.close()

    def audit(self, db, actor, action, tenant=None, subject=None):
        db.execute('INSERT INTO audit(account_id,action,tenant_id,created,subject_id) VALUES(?,?,?,?,?)',
                   (actor, action, tenant, now(), subject))
