"""One PostgreSQL connection for every Python script (data/, ml/, db/postgres/tests/).

DATABASE_URL comes from the environment or from server/.env, the same setting the API
uses. It is never printed.
"""
import os
import sys
from pathlib import Path
from urllib.parse import urlsplit

import psycopg
from dotenv import load_dotenv

ROOT = Path(__file__).resolve().parent.parent
load_dotenv(ROOT / "server" / ".env")          # does not override a variable that is already set


def database_url() -> str:
    url = os.environ.get("DATABASE_URL")
    if not url:
        sys.exit("DATABASE_URL is not set. Run `npm run pg:start`, or copy server/.env.example to server/.env.")
    return url


def target() -> str:
    """'food_delivery on 127.0.0.1' - for messages, without user or password."""
    u = urlsplit(database_url())
    return f"{u.path.lstrip('/')} on {u.hostname}"


def connect(autocommit=False, **kwargs) -> psycopg.Connection:
    # prepare_threshold=None: no server-side prepared statements, so it also works
    # through Neon's connection pooler.
    # TimeZone: timestamps without an offset are Pakistan time, in both directions.
    conn = psycopg.connect(database_url(), autocommit=True, prepare_threshold=None, **kwargs)
    conn.execute("SET TIME ZONE 'Asia/Karachi'")
    conn.autocommit = autocommit
    return conn
