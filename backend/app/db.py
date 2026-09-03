"""Thin SQLite data-access layer.

We keep this deliberately small: raw SQL, row factory -> dict, and a handful
of query helpers used by the API. No ORM.
"""
from __future__ import annotations

import json
import sqlite3
from contextlib import contextmanager
from datetime import datetime, timezone
from typing import Any, Dict, Iterator, List, Optional

from .config import DB_PATH

SCHEMA = """
CREATE TABLE IF NOT EXISTS transactions (
    transaction_id TEXT PRIMARY KEY,
    user_id        TEXT NOT NULL,
    amount         REAL NOT NULL,
    location       TEXT NOT NULL,
    device_id      TEXT NOT NULL,
    is_new_device  INTEGER NOT NULL,
    timestamp      TEXT NOT NULL,          -- ISO-8601 UTC
    merchant       TEXT NOT NULL,
    rule_score     REAL,
    ml_score       REAL,
    risk_score     REAL,                   -- blended, drives the badge
    risk_level     TEXT,                   -- low | medium | high
    flags          TEXT,                   -- JSON array of reason strings
    is_fraud       INTEGER DEFAULT 0,      -- ground-truth label (synthetic only)
    source         TEXT DEFAULT 'seed'     -- seed | stream
);
CREATE INDEX IF NOT EXISTS idx_tx_user  ON transactions(user_id);
CREATE INDEX IF NOT EXISTS idx_tx_time  ON transactions(timestamp);
CREATE INDEX IF NOT EXISTS idx_tx_score ON transactions(risk_score);

CREATE TABLE IF NOT EXISTS user_profiles (
    user_id      TEXT PRIMARY KEY,
    profile_json TEXT NOT NULL
);

-- Analyst dispositions. Every decision is appended here and never mutated:
-- in a real fraud operation the decision trail is the thing a regulator, a
-- chargeback dispute, or a post-incident review actually asks to see. The
-- current verdict is denormalised onto `transactions` for fast queue queries,
-- but this table is the record of truth.
CREATE TABLE IF NOT EXISTS decisions (
    id                     INTEGER PRIMARY KEY AUTOINCREMENT,
    transaction_id         TEXT NOT NULL,
    decision               TEXT NOT NULL,   -- approve|verify|block|escalate
    note                   TEXT,
    decided_by             TEXT NOT NULL DEFAULT 'analyst',
    decided_at             TEXT NOT NULL,   -- ISO-8601 UTC
    risk_score_at_decision REAL,
    FOREIGN KEY (transaction_id) REFERENCES transactions(transaction_id)
);
CREATE INDEX IF NOT EXISTS idx_dec_tx ON decisions(transaction_id);
CREATE INDEX IF NOT EXISTS idx_dec_at ON decisions(decided_at);
"""

# Columns added to `transactions` after the original schema shipped. SQLite has
# no "ADD COLUMN IF NOT EXISTS", so they are applied defensively at init.
_TX_MIGRATIONS = [
    ("decision", "TEXT"),
    ("decided_at", "TEXT"),
    ("decided_by", "TEXT"),
]

DECISIONS = ("approve", "verify", "block", "escalate")

# Transactions at or above this score enter the review queue. Medium and high
# both need a human: "medium" is precisely the band where the machine is unsure.
QUEUE_FLOOR = 40.0


def _connect() -> sqlite3.Connection:
    conn = sqlite3.connect(DB_PATH, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL;")
    conn.execute("PRAGMA foreign_keys=ON;")
    return conn


@contextmanager
def get_conn() -> Iterator[sqlite3.Connection]:
    conn = _connect()
    try:
        yield conn
        conn.commit()
    finally:
        conn.close()


def init_db() -> None:
    with get_conn() as conn:
        conn.executescript(SCHEMA)
        existing = {r["name"] for r in conn.execute("PRAGMA table_info(transactions)")}
        for col, coltype in _TX_MIGRATIONS:
            if col not in existing:
                conn.execute(f"ALTER TABLE transactions ADD COLUMN {col} {coltype}")
        conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_tx_decision ON transactions(decision)"
        )


def is_seeded() -> bool:
    with get_conn() as conn:
        row = conn.execute("SELECT COUNT(*) AS n FROM transactions").fetchone()
        return bool(row and row["n"] > 0)


# --- write helpers -----------------------------------------------------------

TX_COLUMNS = (
    "transaction_id", "user_id", "amount", "location", "device_id",
    "is_new_device", "timestamp", "merchant", "rule_score", "ml_score",
    "risk_score", "risk_level", "flags", "is_fraud", "source",
)


def _tx_to_row(tx: Dict[str, Any]) -> tuple:
    return tuple(
        json.dumps(tx["flags"]) if col == "flags" else tx.get(col)
        for col in TX_COLUMNS
    )


def insert_transactions(rows: List[Dict[str, Any]]) -> None:
    placeholders = ",".join(["?"] * len(TX_COLUMNS))
    sql = f"INSERT OR REPLACE INTO transactions ({','.join(TX_COLUMNS)}) VALUES ({placeholders})"
    with get_conn() as conn:
        conn.executemany(sql, [_tx_to_row(r) for r in rows])


def insert_transaction(tx: Dict[str, Any]) -> None:
    insert_transactions([tx])


def save_profiles(profiles: Dict[str, dict]) -> None:
    with get_conn() as conn:
        conn.executemany(
            "INSERT OR REPLACE INTO user_profiles (user_id, profile_json) VALUES (?, ?)",
            [(uid, json.dumps(p)) for uid, p in profiles.items()],
        )


def clear_all() -> None:
    with get_conn() as conn:
        # decisions first: they reference transactions
        conn.execute("DELETE FROM decisions")
        conn.execute("DELETE FROM transactions")
        conn.execute("DELETE FROM user_profiles")


# --- read helpers ----------------------------------------------------------- -

def _row_to_tx(row: sqlite3.Row) -> Dict[str, Any]:
    d = dict(row)
    d["is_new_device"] = bool(d["is_new_device"])
    d["is_fraud"] = bool(d.get("is_fraud", 0))
    d["flags"] = json.loads(d["flags"]) if d.get("flags") else []
    d.setdefault("decision", None)
    return d


def query_transactions(
    *,
    user_id: Optional[str] = None,
    risk_level: Optional[str] = None,
    min_score: Optional[float] = None,
    merchant: Optional[str] = None,
    location: Optional[str] = None,
    search: Optional[str] = None,
    sort: str = "timestamp",
    order: str = "desc",
    limit: int = 100,
    offset: int = 0,
) -> Dict[str, Any]:
    where: List[str] = []
    params: List[Any] = []
    if user_id:
        where.append("user_id = ?"); params.append(user_id)
    if risk_level:
        where.append("risk_level = ?"); params.append(risk_level)
    if min_score is not None:
        where.append("risk_score >= ?"); params.append(min_score)
    if merchant:
        where.append("merchant = ?"); params.append(merchant)
    if location:
        where.append("location = ?"); params.append(location)
    if search:
        where.append("(transaction_id LIKE ? OR user_id LIKE ? OR merchant LIKE ?)")
        params.extend([f"%{search}%"] * 3)

    clause = f"WHERE {' AND '.join(where)}" if where else ""

    sort_cols = {
        "timestamp": "timestamp", "amount": "amount",
        "risk_score": "risk_score", "rule_score": "rule_score",
        "ml_score": "ml_score", "user_id": "user_id",
    }
    sort_sql = sort_cols.get(sort, "timestamp")
    order_sql = "ASC" if str(order).lower() == "asc" else "DESC"

    with get_conn() as conn:
        total = conn.execute(
            f"SELECT COUNT(*) AS n FROM transactions {clause}", params
        ).fetchone()["n"]
        rows = conn.execute(
            f"SELECT * FROM transactions {clause} "
            f"ORDER BY {sort_sql} {order_sql} LIMIT ? OFFSET ?",
            params + [limit, offset],
        ).fetchall()

    return {
        "total": total,
        "limit": limit,
        "offset": offset,
        "items": [_row_to_tx(r) for r in rows],
    }


def get_transaction(tx_id: str) -> Optional[Dict[str, Any]]:
    with get_conn() as conn:
        row = conn.execute(
            "SELECT * FROM transactions WHERE transaction_id = ?", (tx_id,)
        ).fetchone()
    return _row_to_tx(row) if row else None


def get_user_transactions(user_id: str, limit: int = 500) -> List[Dict[str, Any]]:
    with get_conn() as conn:
        rows = conn.execute(
            "SELECT * FROM transactions WHERE user_id = ? ORDER BY timestamp ASC LIMIT ?",
            (user_id, limit),
        ).fetchall()
    return [_row_to_tx(r) for r in rows]


def get_profile(user_id: str) -> Optional[dict]:
    with get_conn() as conn:
        row = conn.execute(
            "SELECT profile_json FROM user_profiles WHERE user_id = ?", (user_id,)
        ).fetchone()
    return json.loads(row["profile_json"]) if row else None


def all_users() -> List[str]:
    with get_conn() as conn:
        rows = conn.execute(
            "SELECT DISTINCT user_id FROM transactions ORDER BY user_id"
        ).fetchall()
    return [r["user_id"] for r in rows]


def recent_user_tx_times(user_id: str, before_iso: str, window_hours: int = 24) -> List[str]:
    """Timestamps for a user in the [before - window, before) interval."""
    with get_conn() as conn:
        rows = conn.execute(
            "SELECT timestamp FROM transactions "
            "WHERE user_id = ? AND timestamp < ? "
            "ORDER BY timestamp DESC LIMIT 50",
            (user_id, before_iso),
        ).fetchall()
    return [r["timestamp"] for r in rows]


# --- decisions / review queue ------------------------------------------------

def record_decision(
    tx_id: str,
    decision: str,
    note: Optional[str] = None,
    decided_by: str = "analyst",
) -> Dict[str, Any]:
    """Append a decision and update the transaction's current verdict.

    Appending rather than overwriting means a changed mind is visible: the
    history shows the transaction was blocked, then released, and by whom.
    """
    if decision not in DECISIONS:
        raise ValueError(f"unknown decision {decision!r}; expected one of {DECISIONS}")

    now = datetime.now(timezone.utc).isoformat()
    with get_conn() as conn:
        row = conn.execute(
            "SELECT risk_score FROM transactions WHERE transaction_id = ?", (tx_id,)
        ).fetchone()
        if row is None:
            raise KeyError(tx_id)

        conn.execute(
            "INSERT INTO decisions (transaction_id, decision, note, decided_by, "
            "decided_at, risk_score_at_decision) VALUES (?, ?, ?, ?, ?, ?)",
            (tx_id, decision, note, decided_by, now, row["risk_score"]),
        )
        conn.execute(
            "UPDATE transactions SET decision = ?, decided_at = ?, decided_by = ? "
            "WHERE transaction_id = ?",
            (decision, now, decided_by, tx_id),
        )
    return {
        "transaction_id": tx_id,
        "decision": decision,
        "note": note,
        "decided_by": decided_by,
        "decided_at": now,
    }


def decision_history(tx_id: str) -> List[Dict[str, Any]]:
    with get_conn() as conn:
        rows = conn.execute(
            "SELECT decision, note, decided_by, decided_at, risk_score_at_decision "
            "FROM decisions WHERE transaction_id = ? ORDER BY id DESC",
            (tx_id,),
        ).fetchall()
    return [dict(r) for r in rows]


def review_queue(
    *,
    status: str = "pending",
    risk_level: Optional[str] = None,
    limit: int = 50,
    offset: int = 0,
) -> Dict[str, Any]:
    """The analyst work queue.

    `pending` is everything at or above the queue floor that nobody has ruled on
    yet, hardest case first — an analyst with limited time should spend it where
    the money and the certainty are highest.
    """
    where = ["risk_score >= ?"]
    params: List[Any] = [QUEUE_FLOOR]
    if status == "pending":
        where.append("decision IS NULL")
        order = "risk_score DESC"
    elif status == "decided":
        where.append("decision IS NOT NULL")
        order = "decided_at DESC"
    else:  # all
        order = "risk_score DESC"
    if risk_level:
        where.append("risk_level = ?")
        params.append(risk_level)

    clause = f"WHERE {' AND '.join(where)}"
    with get_conn() as conn:
        total = conn.execute(
            f"SELECT COUNT(*) AS n FROM transactions {clause}", params
        ).fetchone()["n"]
        rows = conn.execute(
            f"SELECT * FROM transactions {clause} ORDER BY {order} LIMIT ? OFFSET ?",
            params + [limit, offset],
        ).fetchall()
    return {
        "total": total,
        "limit": limit,
        "offset": offset,
        "items": [_row_to_tx(r) for r in rows],
    }


def queue_stats() -> Dict[str, Any]:
    with get_conn() as conn:
        pending = conn.execute(
            "SELECT COUNT(*) AS n, COALESCE(SUM(amount), 0) AS v FROM transactions "
            "WHERE risk_score >= ? AND decision IS NULL",
            (QUEUE_FLOOR,),
        ).fetchone()
        by_decision = conn.execute(
            "SELECT decision, COUNT(*) AS n, COALESCE(SUM(amount), 0) AS v "
            "FROM transactions WHERE decision IS NOT NULL GROUP BY decision"
        ).fetchall()
        by_level = conn.execute(
            "SELECT risk_level, COUNT(*) AS n FROM transactions "
            "WHERE risk_score >= ? AND decision IS NULL GROUP BY risk_level",
            (QUEUE_FLOOR,),
        ).fetchall()
        recent = conn.execute(
            "SELECT d.transaction_id, d.decision, d.note, d.decided_by, d.decided_at, "
            "t.amount, t.user_id, t.merchant, t.risk_score, t.risk_level "
            "FROM decisions d JOIN transactions t "
            "ON t.transaction_id = d.transaction_id "
            "ORDER BY d.id DESC LIMIT 12"
        ).fetchall()

    return {
        "queue_floor": QUEUE_FLOOR,
        "pending": pending["n"],
        "pending_value": round(pending["v"], 2),
        "pending_by_level": {r["risk_level"]: r["n"] for r in by_level},
        "decided": {
            r["decision"]: {"count": r["n"], "value": round(r["v"], 2)}
            for r in by_decision
        },
        "recent_decisions": [dict(r) for r in recent],
    }


def user_summaries() -> List[Dict[str, Any]]:
    with get_conn() as conn:
        rows = conn.execute(
            """
            SELECT user_id,
                   COUNT(*) AS tx_count,
                   ROUND(SUM(amount), 2) AS total_amount,
                   ROUND(AVG(risk_score), 1) AS avg_risk,
                   SUM(CASE WHEN risk_level='high' THEN 1 ELSE 0 END) AS flagged_count,
                   MAX(timestamp) AS last_seen
            FROM transactions
            GROUP BY user_id
            ORDER BY flagged_count DESC, avg_risk DESC
            """
        ).fetchall()
    return [dict(r) for r in rows]


def stats_summary() -> Dict[str, Any]:
    with get_conn() as conn:
        base = conn.execute(
            """
            SELECT
                COUNT(*)                                   AS total_tx,
                COALESCE(SUM(amount), 0)                    AS total_volume,
                COALESCE(SUM(CASE WHEN risk_level='high' THEN 1 ELSE 0 END), 0) AS flagged_count,
                COALESCE(SUM(CASE WHEN risk_level='high' THEN amount ELSE 0 END), 0) AS flagged_volume,
                COALESCE(AVG(risk_score), 0)                AS avg_risk
            FROM transactions
            """
        ).fetchone()
        by_level = conn.execute(
            "SELECT risk_level, COUNT(*) AS n FROM transactions GROUP BY risk_level"
        ).fetchall()
        trend = conn.execute(
            """
            SELECT substr(timestamp, 1, 10) AS day,
                   COUNT(*) AS tx,
                   SUM(CASE WHEN risk_level='high' THEN 1 ELSE 0 END) AS flagged,
                   SUM(CASE WHEN risk_level='high' THEN amount ELSE 0 END) AS flagged_volume
            FROM transactions
            GROUP BY day ORDER BY day
            """
        ).fetchall()
        top = conn.execute(
            "SELECT * FROM transactions ORDER BY risk_score DESC LIMIT 10"
        ).fetchall()

    return {
        "total_transactions": base["total_tx"],
        "total_volume": round(base["total_volume"], 2),
        "flagged_count": base["flagged_count"],
        "flagged_volume": round(base["flagged_volume"], 2),
        "avg_risk_score": round(base["avg_risk"], 1),
        "by_level": {r["risk_level"]: r["n"] for r in by_level},
        "trend": [dict(r) for r in trend],
        "top_flagged": [_row_to_tx(r) for r in top],
    }
