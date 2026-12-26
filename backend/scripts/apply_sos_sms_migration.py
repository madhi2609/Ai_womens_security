"""Back up, verify, and apply the additive SOS SMS status migration."""

from __future__ import annotations

import os
import shutil
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path

from sqlalchemy import inspect
from sqlalchemy.engine import make_url

BACKEND_DIR = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(BACKEND_DIR))
BACKUP_DIR = BACKEND_DIR / "backups"
MIGRATION = BACKEND_DIR / "migrations" / "004_sos_sms_delivery.sql"
POSTGRES_BIN = Path(os.environ.get("SAFESTEPS_POSTGRES_BIN", r"C:\Program Files\PostgreSQL\18\bin"))

from app.core.config import settings
from app.database.session import engine


def pg_environment() -> tuple[list[str], dict[str, str]]:
    url = make_url(settings.database_url)
    env = os.environ.copy()
    if url.password:
        env["PGPASSWORD"] = url.password
    if url.query.get("sslmode"):
        env["PGSSLMODE"] = str(url.query["sslmode"])
    args = ["--no-password"]
    if url.host:
        args += ["--host", url.host]
    if url.port:
        args += ["--port", str(url.port)]
    if url.username:
        args += ["--username", url.username]
    if url.database:
        args += ["--dbname", url.database]
    return args, env


def run_checked(arguments: list[str], env: dict[str, str]) -> subprocess.CompletedProcess[str]:
    result = subprocess.run(arguments, env=env, capture_output=True, text=True, check=False)
    if result.returncode != 0:
        raise RuntimeError(f"PostgreSQL utility failed (exit {result.returncode}).")
    return result


def main() -> None:
    pg_dump = Path(shutil.which("pg_dump") or (POSTGRES_BIN / "pg_dump.exe"))
    pg_restore = Path(shutil.which("pg_restore") or (POSTGRES_BIN / "pg_restore.exe"))
    if not pg_dump.is_file() or not pg_restore.is_file():
        raise RuntimeError("PostgreSQL 18 pg_dump/pg_restore were not found at the configured installation path.")
    BACKUP_DIR.mkdir(parents=True, exist_ok=True)
    stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    archive = BACKUP_DIR / f"womens_security_pre_004_sos_sms_{stamp}.dump"
    pg_args, env = pg_environment()

    run_checked(
        [str(pg_dump), *pg_args, "--format=custom", "--no-owner", "--no-privileges", "--file", str(archive)],
        env,
    )
    if not archive.is_file() or archive.stat().st_size <= 0:
        raise RuntimeError("The database backup archive is missing or empty; migration was not applied.")

    listing = run_checked([str(pg_restore), "--list", str(archive)], env).stdout
    expected_tables = ("TABLE public users", "TABLE public sos_alerts", "TABLE public emergency_contacts")
    if not all(table in listing for table in expected_tables):
        raise RuntimeError("The backup did not verify the expected existing tables; migration was not applied.")

    migration_sql = MIGRATION.read_text(encoding="utf-8")
    raw = engine.raw_connection()
    try:
        raw.autocommit = True
        cursor = raw.cursor()
        cursor.execute(migration_sql)
        cursor.close()
    finally:
        raw.close()

    inspector = inspect(engine)
    if not inspector.has_table("sos_contact_sms_deliveries"):
        raise RuntimeError("Migration ran but the SOS SMS delivery table was not found afterward.")
    columns = {column["name"] for column in inspector.get_columns("sos_contact_sms_deliveries")}
    required_columns = {"sos_alert_id", "contact_id", "phone", "status", "attempts", "provider_message_id"}
    if not required_columns.issubset(columns):
        raise RuntimeError("Migration ran but the SOS SMS delivery schema did not verify.")

    print(f"Verified PostgreSQL backup: {archive.name} ({archive.stat().st_size} bytes)")
    print("Migration 004 applied; sos_contact_sms_deliveries table and required columns verified.")


if __name__ == "__main__":
    main()
