"""Guards on what is installed in the service. The service is stateless and must never connect to a database: tenant data reaches it
only in a request from Node, or through the one authenticated callback endpoint Node exposes (ADR 0013)."""

from __future__ import annotations

import re
from importlib import metadata

# Distribution names (normalised) of database drivers and ORMs. Anything here installed next to the service is a violation.
DATABASE_DISTRIBUTIONS = frozenset(
    {
        "pymongo", "motor", "mongoengine", "beanie", "odmantic", "umongo", "mongomock",
        "redis", "aioredis", "hiredis", "fakeredis",
        "psycopg", "psycopg2", "psycopg2-binary", "psycopg-binary", "asyncpg", "pg8000",
        "mysqlclient", "pymysql", "mysql-connector-python", "aiomysql", "oracledb", "cx-oracle",
        "pyodbc", "pymssql", "sqlalchemy", "sqlmodel", "peewee", "tortoise-orm", "django", "psycopg-pool",
        "cassandra-driver", "elasticsearch", "opensearch-py", "neo4j", "clickhouse-driver", "clickhouse-connect",
    }
)  # fmt: skip


def installed_database_drivers() -> list[str]:
    found = set()
    for dist in metadata.distributions():
        name = (dist.metadata["Name"] or "").lower().replace("_", "-")
        if name in DATABASE_DISTRIBUTIONS:
            found.add(name)
    return sorted(found)


def _norm(n: str) -> str:
    return re.split(r"[<>=!~\[; (]", n.strip(), maxsplit=1)[0].lower().replace("_", "-")


def drivers_in_dependency_closure(root: str = "ai-service") -> list[str]:
    """Database drivers reachable from the service's own declared dependencies (extras excluded). Unlike installed_database_drivers it
    ignores unrelated packages that happen to share a developer's Python, so it is stable on any machine."""
    dists = {_norm(d.metadata["Name"] or ""): d for d in metadata.distributions()}
    seen: set[str] = set()
    todo = [root]
    while todo:
        name = todo.pop()
        if name in seen or name not in dists:
            continue
        seen.add(name)
        for req in dists[name].requires or []:
            if "extra ==" in req:
                continue
            todo.append(_norm(req))
    return sorted(seen & DATABASE_DISTRIBUTIONS)


if __name__ == "__main__":  # python -m ai_service.service.guards  (CI runs this inside the built image)
    import sys

    drivers = installed_database_drivers()
    if drivers:
        print(f"database drivers installed in the AI service: {', '.join(drivers)}", file=sys.stderr)
        sys.exit(1)
    print("ok: no database driver is installed")
