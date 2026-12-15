"""Real PostgreSQL integration tests for profile role security and RLS policies.

Runs only when TEST_DATABASE_URL and a PostgreSQL client (psycopg or psql) are
available in the environment. Never runs migrations against live production Supabase.
"""

from __future__ import annotations

import json
import os
from pathlib import Path
import shutil
import subprocess
from uuid import uuid4

import pytest

BACKEND_DIR = Path(__file__).resolve().parent.parent
MIGRATION_001 = BACKEND_DIR / "migrations" / "001_security_and_profile_compatibility.sql"
MIGRATION_002 = BACKEND_DIR / "migrations" / "002_fix_profile_role_security.sql"
SCHEMA_FILE = BACKEND_DIR / "supabase_schema.sql"

TEST_DATABASE_URL = os.environ.get("TEST_DATABASE_URL", "").strip()
PSQL_BIN = shutil.which("psql")

try:
    import psycopg  # type: ignore[import-not-found]
except ImportError:
    psycopg = None

HAS_REAL_POSTGRES = bool(TEST_DATABASE_URL and (psycopg is not None or PSQL_BIN))

pytestmark = pytest.mark.skipif(
    not HAS_REAL_POSTGRES,
    reason=(
        "Real PostgreSQL integration database unavailable: set TEST_DATABASE_URL "
        "pointing to an isolated test Postgres instance with psycopg or psql installed."
    ),
)

_AUTH_SHIM_SQL = """
CREATE SCHEMA IF NOT EXISTS auth;

CREATE TABLE IF NOT EXISTS auth.users (
    id UUID PRIMARY KEY,
    email TEXT,
    raw_user_meta_data JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE OR REPLACE FUNCTION auth.uid()
RETURNS UUID
LANGUAGE sql
STABLE
AS $$
    SELECT NULLIF(current_setting('request.jwt.claim.sub', true), '')::uuid;
$$;

CREATE OR REPLACE FUNCTION auth.role()
RETURNS TEXT
LANGUAGE sql
STABLE
AS $$
    SELECT COALESCE(
        NULLIF(current_setting('request.jwt.claim.role', true), ''),
        NULLIF((current_setting('request.jwt.claims', true)::jsonb)->>'role', ''),
        ''
    );
$$;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
        CREATE ROLE anon NOLOGIN;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
        CREATE ROLE authenticated NOLOGIN;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
        CREATE ROLE service_role NOLOGIN BYPASSRLS;
    END IF;
END
$$;

GRANT USAGE ON SCHEMA public TO authenticated, service_role;
GRANT USAGE ON SCHEMA auth TO authenticated, service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO service_role;
"""


def _run_sql_with_psql(sql: str) -> subprocess.CompletedProcess[str]:
    assert PSQL_BIN is not None
    return subprocess.run(
        [PSQL_BIN, TEST_DATABASE_URL, "-v", "ON_ERROR_STOP=1", "-q", "-c", sql],
        capture_output=True,
        text=True,
        check=False,
    )


def _exec_sql(sql: str) -> None:
    if psycopg is not None:
        with psycopg.connect(TEST_DATABASE_URL, autocommit=True) as conn:
            with conn.cursor() as cur:
                cur.execute(sql)
        return
    res = _run_sql_with_psql(sql)
    assert res.returncode == 0, res.stderr


def _exec_expect_failure(sql: str, expected_text: str) -> None:
    if psycopg is not None:
        with pytest.raises(Exception) as exc_info:
            with psycopg.connect(TEST_DATABASE_URL, autocommit=True) as conn:
                with conn.cursor() as cur:
                    cur.execute(sql)
        assert expected_text.lower() in str(exc_info.value).lower()
        return

    res = _run_sql_with_psql(sql)
    assert res.returncode != 0, "Expected PostgreSQL to reject unauthorized role operation."
    assert expected_text.lower() in res.stderr.lower()


def _session_block(user_id: str, jwt_role: str, statement: str) -> str:
    claims = json.dumps({"sub": user_id, "role": jwt_role})
    return f"""
    BEGIN;
    SET LOCAL ROLE {jwt_role};
    SELECT set_config('request.jwt.claim.sub', '{user_id}', true);
    SELECT set_config('request.jwt.claim.role', '{jwt_role}', true);
    SELECT set_config('request.jwt.claims', '{claims}', true);
    {statement}
    COMMIT;
    """


def test_postgresql_profile_role_security_and_rls() -> None:
    """Verify all 10 PostgreSQL role security rules using real roles and JWT claims."""
    _exec_sql(_AUTH_SHIM_SQL)
    _exec_sql(SCHEMA_FILE.read_text(encoding="utf-8"))
    _exec_sql(MIGRATION_001.read_text(encoding="utf-8"))
    _exec_sql(MIGRATION_002.read_text(encoding="utf-8"))
    _exec_sql("GRANT SELECT, INSERT, UPDATE ON public.profiles TO authenticated, service_role;")

    farmer_id = str(uuid4())
    buyer_id = str(uuid4())
    google_id = str(uuid4())
    admin_meta_id = str(uuid4())
    direct_attacker_id = str(uuid4())

    # 1. Farmer signup
    _exec_sql(
        f"INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES "
        f"('{farmer_id}', 'farmer@test.local', '{{\"role\":\"farmer\",\"full_name\":\"Farmer One\"}}');"
    )
    # 2. Buyer signup
    _exec_sql(
        f"INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES "
        f"('{buyer_id}', 'buyer@test.local', '{{\"role\":\"buyer\",\"full_name\":\"Buyer One\"}}');"
    )
    # 3. Missing role defaults to farmer (role_locked = false)
    _exec_sql(
        f"INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES "
        f"('{google_id}', 'google@test.local', '{{\"full_name\":\"Google User\"}}');"
    )
    # 4a. Public signup metadata with admin is NOT assigned admin (defaults to farmer)
    _exec_sql(
        f"INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES "
        f"('{admin_meta_id}', 'spoof@test.local', '{{\"role\":\"admin\",\"full_name\":\"Spoof User\"}}');"
    )
    _exec_sql(
        f"""
        DO $$
        DECLARE
            r_farmer TEXT; l_farmer BOOLEAN;
            r_buyer TEXT; l_buyer BOOLEAN;
            r_google TEXT; l_google BOOLEAN;
            r_spoof TEXT; l_spoof BOOLEAN;
        BEGIN
            SELECT role, role_locked INTO r_farmer, l_farmer FROM public.profiles WHERE id = '{farmer_id}';
            SELECT role, role_locked INTO r_buyer, l_buyer FROM public.profiles WHERE id = '{buyer_id}';
            SELECT role, role_locked INTO r_google, l_google FROM public.profiles WHERE id = '{google_id}';
            SELECT role, role_locked INTO r_spoof, l_spoof FROM public.profiles WHERE id = '{admin_meta_id}';
            ASSERT r_farmer = 'farmer' AND l_farmer = TRUE, 'Farmer signup mismatch';
            ASSERT r_buyer = 'buyer' AND l_buyer = TRUE, 'Buyer signup mismatch';
            ASSERT r_google = 'farmer' AND l_google = FALSE, 'Missing role default mismatch';
            ASSERT r_spoof = 'farmer' AND l_spoof = FALSE, 'Admin metadata escalation occurred';
        END $$;
        """
    )

    # 4b. Direct client INSERT with admin role is rejected
    _exec_expect_failure(
        _session_block(
            direct_attacker_id,
            "authenticated",
            f"INSERT INTO public.profiles (id, full_name, role) VALUES ('{direct_attacker_id}', 'Attacker', 'admin');",
        ),
        "Only a verified service_role request can assign the admin role",
    )

    # 5. Authenticated farmer cannot become admin
    _exec_expect_failure(
        _session_block(
            farmer_id,
            "authenticated",
            f"UPDATE public.profiles SET role = 'admin' WHERE id = '{farmer_id}';",
        ),
        "service_role",
    )

    # 6. Authenticated buyer cannot become admin
    _exec_expect_failure(
        _session_block(
            buyer_id,
            "authenticated",
            f"UPDATE public.profiles SET role = 'admin' WHERE id = '{buyer_id}';",
        ),
        "service_role",
    )

    # 7. Authenticated user cannot unlock role_locked
    _exec_expect_failure(
        _session_block(
            farmer_id,
            "authenticated",
            f"UPDATE public.profiles SET role_locked = FALSE WHERE id = '{farmer_id}';",
        ),
        "role_locked",
    )

    # 8. Established user cannot change role (via UPDATE or UPSERT)
    _exec_expect_failure(
        _session_block(
            farmer_id,
            "authenticated",
            f"UPDATE public.profiles SET role = 'buyer' WHERE id = '{farmer_id}';",
        ),
        "cannot be changed",
    )
    _exec_expect_failure(
        _session_block(
            farmer_id,
            "authenticated",
            f"INSERT INTO public.profiles (id, full_name, role) VALUES ('{farmer_id}', 'Farmer One', 'buyer') "
            f"ON CONFLICT (id) DO UPDATE SET role = EXCLUDED.role;",
        ),
        "cannot be changed",
    )

    # 9. Legitimate first-time Google OAuth role selection works once, then locks
    _exec_sql(
        _session_block(
            google_id,
            "authenticated",
            f"INSERT INTO public.profiles (id, full_name, role, phone, state, district, city_village, location, organization_name, buyer_type) "
            f"VALUES ('{google_id}', 'Google User', 'buyer', '+919876543210', 'Maharashtra', 'Pune', 'Kothrud', 'Kothrud, Pune, Maharashtra', 'Fresh Kitchen', 'restaurant') "
            f"ON CONFLICT (id) DO UPDATE SET "
            f"role = EXCLUDED.role, phone = EXCLUDED.phone, state = EXCLUDED.state, "
            f"district = EXCLUDED.district, city_village = EXCLUDED.city_village, "
            f"location = EXCLUDED.location, organization_name = EXCLUDED.organization_name, buyer_type = EXCLUDED.buyer_type;",
        )
    )
    _exec_expect_failure(
        _session_block(
            google_id,
            "authenticated",
            f"UPDATE public.profiles SET role = 'farmer' WHERE id = '{google_id}';",
        ),
        "cannot be changed",
    )

    # 10. Trusted service_role can perform authorized admin assignment
    _exec_sql(
        _session_block(
            farmer_id,
            "service_role",
            f"UPDATE public.profiles SET role = 'admin', buyer_type = NULL WHERE id = '{farmer_id}';",
        )
    )
