"""
Unified database adapter for CROPY (SQLite locally, PostgreSQL in production).

When DATABASE_URL is set in the environment (e.g., Neon / Supabase / Render Postgres),
queries transparently run against PostgreSQL via psycopg2 with ? -> %s translation
and RETURNING id support for INSERTs. When DATABASE_URL is unset, SQLite is used.
"""

import os
import re
import sqlite3
from typing import Any, Iterable, Optional, Tuple

_INSERT_TABLE_RE = re.compile(r"^\s*INSERT\s+INTO\s+([a-zA-Z_][a-zA-Z0-9_]*)", re.IGNORECASE)

# Tables that have an auto-incrementing `id` primary key
_TABLES_WITH_ID = {
    "soil_readings",
    "crop_recommendations",
    "users",
    "testing_sessions",
    "live_sensor_logs",
    "live_advice",
    "alerts",
}


def get_database_url() -> str:
    url = os.environ.get("DATABASE_URL", "").strip()
    if url.startswith("postgres://"):
        url = "postgresql://" + url[len("postgres://"):]
    return url


def is_postgres() -> bool:
    return bool(get_database_url())


def _translate_qmarks(sql: str) -> str:
    """Convert SQLite `?` placeholders to PostgreSQL `%s` outside single-quoted literals."""
    out = []
    in_single_quote = False
    i = 0
    n = len(sql)
    while i < n:
        ch = sql[i]
        if ch == "'":
            if in_single_quote and i + 1 < n and sql[i + 1] == "'":
                out.append("''")
                i += 2
                continue
            in_single_quote = not in_single_quote
            out.append(ch)
        elif ch == "?" and not in_single_quote:
            out.append("%s")
        else:
            out.append(ch)
        i += 1
    return "".join(out)


class HybridRow(dict):
    """Row object supporting both dict key lookup (`row['col']`, `dict(row)`) and index lookup (`row[0]`)."""

    def __init__(self, columns: Iterable[str], values: Iterable[Any]):
        cols = list(columns)
        vals = list(values)
        super().__init__(zip(cols, vals))
        self._values = vals

    def __getitem__(self, key):
        if isinstance(key, int):
            return self._values[key]
        return super().__getitem__(key)


class PostgresCursorWrapper:
    def __init__(self, pg_cursor, lastrowid: Optional[int] = None):
        self._cur = pg_cursor
        self.lastrowid = lastrowid
        self._cols = [d[0] for d in pg_cursor.description] if pg_cursor.description else []

    def fetchone(self):
        row = self._cur.fetchone()
        if row is None:
            return None
        return HybridRow(self._cols, row)

    def fetchall(self):
        rows = self._cur.fetchall()
        return [HybridRow(self._cols, r) for r in rows]

    def __getattr__(self, item):
        return getattr(self._cur, item)


class PostgresConnectionWrapper:
    """Drop-in replacement for sqlite3.Connection backed by psycopg2."""

    def __init__(self, dsn: str):
        import psycopg2  # imported lazily so local SQLite-only runs never require it
        # Enforce SSL for remote managed Postgres if not explicitly specified
        if "sslmode=" not in dsn and "localhost" not in dsn and "127.0.0.1" not in dsn:
            sep = "&" if "?" in dsn else "?"
            dsn = f"{dsn}{sep}sslmode=require"
        self._conn = psycopg2.connect(dsn)

    def execute(self, sql: str, params: Tuple[Any, ...] = ()) -> PostgresCursorWrapper:
        pg_sql = _translate_qmarks(sql).strip()
        pg_params = tuple(params) if params is not None else ()

        # Convert SQLite-specific DDL if any statement reaches execute()
        if pg_sql.upper().startswith("CREATE TABLE"):
            pg_sql = _sqlite_ddl_to_postgres(pg_sql)

        want_returning_id = False
        m = _INSERT_TABLE_RE.match(pg_sql)
        if m and "RETURNING" not in pg_sql.upper():
            tbl = m.group(1).lower()
            if tbl in _TABLES_WITH_ID:
                pg_sql = pg_sql.rstrip(";") + " RETURNING id"
                want_returning_id = True

        cur = self._conn.cursor()
        cur.execute(pg_sql, pg_params)
        last_id = None
        if want_returning_id:
            row = cur.fetchone()
            if row:
                last_id = row[0]
        return PostgresCursorWrapper(cur, lastrowid=last_id)

    def executescript(self, script: str) -> None:
        pg_script = _sqlite_ddl_to_postgres(script)
        cur = self._conn.cursor()
        for stmt in pg_script.split(";"):
            cleaned = stmt.strip()
            if cleaned:
                cur.execute(cleaned)
        cur.close()

    def commit(self) -> None:
        self._conn.commit()

    def rollback(self) -> None:
        self._conn.rollback()

    def close(self) -> None:
        self._conn.close()


def _sqlite_ddl_to_postgres(ddl: str) -> str:
    """Translate our project's SQLite DDL into valid PostgreSQL DDL."""
    out = ddl
    out = re.sub(r"\bINTEGER\s+PRIMARY\s+KEY\s+AUTOINCREMENT\b", "SERIAL PRIMARY KEY", out, flags=re.IGNORECASE)
    out = re.sub(r"\bCOLLATE\s+NOCASE\b", "", out, flags=re.IGNORECASE)
    out = re.sub(r"\bREAL\b", "DOUBLE PRECISION", out, flags=re.IGNORECASE)
    return out


def connect_db(sqlite_path: str = "", timeout: float = 10.0):
    """Open a database connection (PostgreSQL if DATABASE_URL is set, else SQLite)."""
    dsn = get_database_url()
    if dsn:
        return PostgresConnectionWrapper(dsn)
    con = sqlite3.connect(sqlite_path, timeout=timeout)
    con.row_factory = sqlite3.Row
    return con
