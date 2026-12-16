"""Where approvals live. Every backend offers the same compare-and-swap on ``version``."""

import sqlite3
import threading
from collections.abc import Collection, Iterator
from contextlib import closing, contextmanager
from typing import Any, Protocol

from .models import Approval, Status


class Store(Protocol):
    """Storage for approvals. Implementations must be safe to call from several threads."""

    def insert(self, approval: Approval) -> Approval:
        """Store the approval unless its id exists. Return whatever is stored under the id."""
        ...

    def get(self, id: str) -> Approval | None: ...

    def replace(self, approval: Approval, expected_version: int) -> bool:
        """Atomically store ``approval`` if the stored version equals ``expected_version``."""
        ...

    def list(
        self, statuses: Collection[Status] | None = None, limit: int | None = None
    ) -> list[Approval]:
        """Approvals that were put in front of a human, newest first."""
        ...

    def revision(self) -> int:
        """A number that grows with every write, used to detect changes cheaply."""
        ...


class MemoryStore:
    """Keeps approvals in the process. For tests and demos."""

    def __init__(self) -> None:
        self._items: dict[str, str] = {}
        self._revision = 0
        self._lock = threading.Lock()

    def insert(self, approval: Approval) -> Approval:
        with self._lock:
            if approval.id not in self._items:
                self._items[approval.id] = approval.dump()
                self._revision += 1
            return Approval.load(self._items[approval.id])

    def get(self, id: str) -> Approval | None:
        with self._lock:
            raw = self._items.get(id)
        return None if raw is None else Approval.load(raw)

    def replace(self, approval: Approval, expected_version: int) -> bool:
        with self._lock:
            raw = self._items.get(approval.id)
            if raw is None or Approval.load(raw).version != expected_version:
                return False
            self._items[approval.id] = approval.dump()
            self._revision += 1
            return True

    def list(
        self, statuses: Collection[Status] | None = None, limit: int | None = None
    ) -> list[Approval]:
        with self._lock:
            items = [Approval.load(raw) for raw in reversed(self._items.values())]
        found = [a for a in items if not a.auto and (statuses is None or a.status in statuses)]
        found.sort(key=lambda a: a.created_at, reverse=True)
        return found[:limit]

    def revision(self) -> int:
        return self._revision


class SQLiteStore:
    """Keeps approvals in a SQLite file. Safe for several processes on one machine."""

    def __init__(self, path: str) -> None:
        self._path = path
        with self._connect() as conn:
            conn.execute("PRAGMA journal_mode=WAL")
            conn.execute(
                "CREATE TABLE IF NOT EXISTS countersign_approvals ("
                "id TEXT PRIMARY KEY, version INTEGER NOT NULL, status TEXT NOT NULL, "
                "auto INTEGER NOT NULL, created_at TEXT NOT NULL, data TEXT NOT NULL)"
            )
            conn.execute("CREATE TABLE IF NOT EXISTS countersign_revision (value INTEGER NOT NULL)")
            conn.execute(
                "INSERT INTO countersign_revision "
                "SELECT 0 WHERE NOT EXISTS (SELECT 1 FROM countersign_revision)"
            )

    @contextmanager
    def _connect(self) -> Iterator[sqlite3.Connection]:
        with closing(sqlite3.connect(self._path, timeout=10)) as conn, conn:
            yield conn

    def insert(self, approval: Approval) -> Approval:
        with self._connect() as conn:
            cursor = conn.execute(
                "INSERT INTO countersign_approvals VALUES (?, ?, ?, ?, ?, ?) "
                "ON CONFLICT (id) DO NOTHING",
                (
                    approval.id,
                    approval.version,
                    approval.status.value,
                    approval.auto,
                    approval.created_at.isoformat(),
                    approval.dump(),
                ),
            )
            if cursor.rowcount:
                conn.execute("UPDATE countersign_revision SET value = value + 1")
            row = conn.execute(
                "SELECT data FROM countersign_approvals WHERE id = ?", (approval.id,)
            ).fetchone()
        return Approval.load(row[0])

    def get(self, id: str) -> Approval | None:
        with self._connect() as conn:
            row = conn.execute(
                "SELECT data FROM countersign_approvals WHERE id = ?", (id,)
            ).fetchone()
        return None if row is None else Approval.load(row[0])

    def replace(self, approval: Approval, expected_version: int) -> bool:
        with self._connect() as conn:
            cursor = conn.execute(
                "UPDATE countersign_approvals SET version = ?, status = ?, data = ? "
                "WHERE id = ? AND version = ?",
                (
                    approval.version,
                    approval.status.value,
                    approval.dump(),
                    approval.id,
                    expected_version,
                ),
            )
            if cursor.rowcount != 1:
                return False
            conn.execute("UPDATE countersign_revision SET value = value + 1")
        return True

    def list(
        self, statuses: Collection[Status] | None = None, limit: int | None = None
    ) -> list[Approval]:
        query = "SELECT data FROM countersign_approvals WHERE auto = 0"
        params: list[Any] = []
        if statuses is not None:
            query += f" AND status IN ({', '.join('?' * len(statuses))})"
            params += [s.value for s in statuses]
        query += " ORDER BY created_at DESC, rowid DESC LIMIT ?"
        params.append(-1 if limit is None else limit)
        with self._connect() as conn:
            rows = conn.execute(query, params).fetchall()
        return [Approval.load(row[0]) for row in rows]

    def revision(self) -> int:
        with self._connect() as conn:
            value: int = conn.execute("SELECT value FROM countersign_revision").fetchone()[0]
        return value


class PostgresStore:
    """Keeps approvals in Postgres. Needs the ``postgres`` extra."""

    def __init__(self, conninfo: str) -> None:
        from psycopg_pool import ConnectionPool

        self._pool = ConnectionPool(conninfo, min_size=1, open=True)
        with self._pool.connection() as conn:
            # Concurrent CREATE ... IF NOT EXISTS can collide in Postgres; serialise it.
            conn.execute("SELECT pg_advisory_xact_lock(7021604411)")
            conn.execute(
                "CREATE TABLE IF NOT EXISTS countersign_approvals ("
                "id text PRIMARY KEY, version integer NOT NULL, status text NOT NULL, "
                "auto boolean NOT NULL, created_at timestamptz NOT NULL, data text NOT NULL)"
            )
            conn.execute("CREATE SEQUENCE IF NOT EXISTS countersign_revision")

    def close(self) -> None:
        self._pool.close()

    def insert(self, approval: Approval) -> Approval:
        with self._pool.connection() as conn:
            cursor = conn.execute(
                "INSERT INTO countersign_approvals VALUES (%s, %s, %s, %s, %s, %s) "
                "ON CONFLICT (id) DO NOTHING",
                (
                    approval.id,
                    approval.version,
                    approval.status.value,
                    approval.auto,
                    approval.created_at,
                    approval.dump(),
                ),
            )
            inserted = cursor.rowcount == 1
        if inserted:
            self._bump()
        stored = self.get(approval.id)
        assert stored is not None
        return stored

    def get(self, id: str) -> Approval | None:
        with self._pool.connection() as conn:
            row = conn.execute(
                "SELECT data FROM countersign_approvals WHERE id = %s", (id,)
            ).fetchone()
        return None if row is None else Approval.load(row[0])

    def replace(self, approval: Approval, expected_version: int) -> bool:
        with self._pool.connection() as conn:
            cursor = conn.execute(
                "UPDATE countersign_approvals SET version = %s, status = %s, data = %s "
                "WHERE id = %s AND version = %s",
                (
                    approval.version,
                    approval.status.value,
                    approval.dump(),
                    approval.id,
                    expected_version,
                ),
            )
            replaced = cursor.rowcount == 1
        if replaced:
            self._bump()
        return replaced

    def _bump(self) -> None:
        # After the write has committed, so a reader that sees the new number sees the data.
        with self._pool.connection() as conn:
            conn.execute("SELECT nextval('countersign_revision')")

    def list(
        self, statuses: Collection[Status] | None = None, limit: int | None = None
    ) -> list[Approval]:
        query = "SELECT data FROM countersign_approvals WHERE NOT auto"
        params: list[Any] = []
        if statuses is not None:
            query += " AND status = ANY(%s)"
            params.append([s.value for s in statuses])
        query += " ORDER BY created_at DESC LIMIT %s"
        params.append(limit)
        with self._pool.connection() as conn:
            rows = conn.execute(query, params).fetchall()
        return [Approval.load(row[0]) for row in rows]

    def revision(self) -> int:
        with self._pool.connection() as conn:
            row = conn.execute("SELECT last_value FROM countersign_revision").fetchone()
        assert row is not None
        value: int = row[0]
        return value
