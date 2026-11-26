"""Shared DB connection for the ML scripts: reads db/local.cnf (never prints it)."""
import configparser
from pathlib import Path

import pymysql

ROOT = Path(__file__).resolve().parent.parent


def connect(autocommit=False):
    cp = configparser.RawConfigParser(allow_no_value=True)
    cp.read(ROOT / "db" / "local.cnf", encoding="utf-8-sig")
    c = cp["client"]
    s = lambda v: v.strip().strip('"').strip("'")
    return pymysql.connect(host=s(c.get("host", "127.0.0.1")), port=int(c.get("port", 3306)),
                           user=s(c.get("user")), password=s(c.get("password")),
                           database="food_delivery", charset="utf8mb4", autocommit=autocommit)
