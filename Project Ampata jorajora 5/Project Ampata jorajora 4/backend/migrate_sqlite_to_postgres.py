"""
One-time idempotent migration from local SQLite (soil_data.db) to production PostgreSQL (DATABASE_URL).

Usage:
  export DATABASE_URL="postgresql://user:pass@host/db?sslmode=require"
  python migrate_sqlite_to_postgres.py
"""

import os
import sqlite3
import sys

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
if BASE_DIR not in sys.path:
    sys.path.insert(0, BASE_DIR)

from services.db import connect_db, get_database_url, is_postgres

SQLITE_PATH = os.environ.get("SQLITE_SOURCE", os.path.join(BASE_DIR, "soil_data.db"))

TABLES_WITH_ID = [
    "users",
    "soil_readings",
    "crop_recommendations",
    "testing_sessions",
    "live_sensor_logs",
    "live_advice",
    "alerts",
]

TABLES_TEXT_PK = [
    ("user_sessions", "token"),
    ("weather_cache", "city"),
]


def main():
    if not is_postgres():
        print("ERROR: DATABASE_URL is not set. Export DATABASE_URL first.")
        sys.exit(1)
    if not os.path.isfile(SQLITE_PATH):
        print(f"ERROR: SQLite file not found at {SQLITE_PATH}")
        sys.exit(1)

    # Importing app initializes schema in PostgreSQL via init_db()
    import app as cropy_app  # noqa: F401

    sq = sqlite3.connect(SQLITE_PATH)
    sq.row_factory = sqlite3.Row
    pg = connect_db(SQLITE_PATH)

    try:
        for table in TABLES_WITH_ID:
            rows = sq.execute(f"SELECT * FROM {table} ORDER BY id ASC").fetchall()
            if not rows:
                print(f"[migrate] {table}: 0 rows (skipped)")
                continue
            cols = list(rows[0].keys())
            placeholders = ",".join(["?"] * len(cols))
            col_list = ",".join(cols)
            inserted = 0
            for r in rows:
                vals = tuple(r[c] for c in cols)
                try:
                    pg._conn.cursor().execute(
                        f"INSERT INTO {table} ({col_list}) VALUES ({','.join(['%s']*len(cols))}) ON CONFLICT (id) DO NOTHING",
                        vals,
                    )
                    inserted += 1
                except Exception as ex:
                    pg.rollback()
                    print(f"[migrate] {table} row id={r['id']} skipped: {ex}")
            pg.commit()
            # Sync PostgreSQL sequence
            cur = pg._conn.cursor()
            cur.execute(
                f"SELECT setval(pg_get_serial_sequence('{table}', 'id'), COALESCE((SELECT MAX(id) FROM {table}), 1), true)"
            )
            pg.commit()
            print(f"[migrate] {table}: {inserted}/{len(rows)} rows synced")

        for table, pk in TABLES_TEXT_PK:
            rows = sq.execute(f"SELECT * FROM {table}").fetchall()
            if not rows:
                print(f"[migrate] {table}: 0 rows (skipped)")
                continue
            cols = list(rows[0].keys())
            col_list = ",".join(cols)
            inserted = 0
            for r in rows:
                vals = tuple(r[c] for c in cols)
                try:
                    pg._conn.cursor().execute(
                        f"INSERT INTO {table} ({col_list}) VALUES ({','.join(['%s']*len(cols))}) ON CONFLICT ({pk}) DO NOTHING",
                        vals,
                    )
                    inserted += 1
                except Exception as ex:
                    pg.rollback()
                    print(f"[migrate] {table} row skipped: {ex}")
            pg.commit()
            print(f"[migrate] {table}: {inserted}/{len(rows)} rows synced")

        print("[migrate] Migration completed successfully.")
    finally:
        sq.close()
        pg.close()


if __name__ == "__main__":
    main()
