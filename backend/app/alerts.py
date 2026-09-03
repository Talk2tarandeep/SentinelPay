"""Live transaction stream + WebSocket fan-out.

A background task wakes every `STREAM_INTERVAL_SEC`, synthesises one new
transaction for a random existing user (a configurable fraction of them
deliberately fraudulent), scores it with both layers, persists it, and pushes
it to every connected WebSocket client:

    {"type": "transaction", "data": <tx>}                # every tick
    {"type": "alert",       "data": {transaction, reason, created_at}}  # high risk

The frontend uses the first to live-append rows and the second to raise a toast.
"""
from __future__ import annotations

import asyncio
import json
import math
import random
import uuid
from collections import deque
from datetime import datetime, timedelta, timezone
from typing import Deque, Dict, List, Optional

from . import db
from .config import STREAM_FRAUD_RATE, STREAM_INTERVAL_SEC
from .data_gen import (CITIES, CITY_NAMES, CITY_UTC_OFFSET, HIGH_RISK_MERCHANTS,
                       MERCHANTS, haversine_km)
from .profiles import build_profile
from .scoring import score_transaction

_RECENT_ALERTS: Deque[dict] = deque(maxlen=50)
_rng = random.Random()


class ConnectionManager:
    def __init__(self) -> None:
        self.active: List = []
        self._lock = asyncio.Lock()

    async def connect(self, ws) -> None:
        await ws.accept()
        async with self._lock:
            self.active.append(ws)

    async def disconnect(self, ws) -> None:
        async with self._lock:
            if ws in self.active:
                self.active.remove(ws)

    async def broadcast(self, message: dict) -> None:
        payload = json.dumps(message, default=str)
        dead = []
        for ws in list(self.active):
            try:
                await ws.send_text(payload)
            except Exception:
                dead.append(ws)
        if dead:
            async with self._lock:
                for ws in dead:
                    if ws in self.active:
                        self.active.remove(ws)


manager = ConnectionManager()


def recent_alerts() -> List[dict]:
    return list(reversed(_RECENT_ALERTS))


def _at_local_hour(now: datetime, target_local_hour: int, location: str) -> datetime:
    """Today's timestamp (UTC) whose LOCAL hour in `location` is the one given.

    Keeps the minute/second from the real clock so the stream still looks live.
    """
    offset = CITY_UTC_OFFSET.get(location, 0.0)
    local_now = now + timedelta(hours=offset)
    local_at = local_now.replace(hour=int(target_local_hour) % 24)
    return local_at - timedelta(hours=offset)


def _synthesize(user_id: str, profile: dict, make_fraud: bool) -> dict:
    now = datetime.now(timezone.utc).replace(microsecond=0)
    mean = max(profile.get("amount_mean", 50.0), 5.0)
    home = profile.get("home_city") or CITY_NAMES[0]
    devices = profile.get("devices") or [f"dev_{user_id}_0"]

    if not make_fraud:
        # A legitimate transaction happens during the customer's normal waking
        # hours *in their own timezone*. Stamping it with the server's current
        # UTC clock instead meant that whenever the demo ran between 00:00 and
        # 05:00 UTC, every ordinary transaction in the stream tripped the
        # odd-hour rule and the dashboard filled up with false alerts.
        location = home if _rng.random() > 0.08 else _rng.choice(CITY_NAMES)
        hours = profile.get("typical_hours") or [12, 13, 14]
        return {
            "transaction_id": f"tx_{uuid.uuid4().hex[:16]}",
            "user_id": user_id,
            "amount": round(max(1.0, _rng.lognormvariate(math.log(mean), 0.5)), 2),
            "location": location,
            "device_id": _rng.choice(devices),
            "is_new_device": int(_rng.random() < 0.05),
            "timestamp": _at_local_hour(now, _rng.choice(hours), location).isoformat(),
            "merchant": _rng.choice(MERCHANTS),
            "is_fraud": 0,
            "source": "stream",
        }

    pattern = _rng.choice(["odd_hour", "new_device_high", "location_anomaly", "amount_spike"])
    loc = home
    device = _rng.choice(devices)
    new_device = 0
    amount = mean * _rng.uniform(1.5, 3.0)
    ts = now

    if pattern == "odd_hour":
        ts = _at_local_hour(now, _rng.randint(0, 4), loc)
        amount = mean * _rng.uniform(1.5, 4.0)
    elif pattern == "new_device_high":
        new_device = 1
        device = f"dev_{user_id}_live{_rng.randint(0, 999)}"
        amount = mean * _rng.uniform(6, 14)
    elif pattern == "location_anomaly":
        far = sorted(
            (c for c in CITY_NAMES if c != home),
            key=lambda c: haversine_km(CITIES.get(home, (0, 0)), CITIES[c]),
            reverse=True,
        )
        loc = _rng.choice(far[:5])
        new_device = int(_rng.random() < 0.7)
        if new_device:
            device = f"dev_{user_id}_live{_rng.randint(0, 999)}"
    else:  # amount_spike
        amount = mean * _rng.uniform(8, 18)

    return {
        "transaction_id": f"tx_{uuid.uuid4().hex[:16]}",
        "user_id": user_id,
        "amount": round(amount, 2),
        "location": loc,
        "device_id": device,
        "is_new_device": int(new_device),
        "timestamp": ts.isoformat(),
        "merchant": _rng.choice(HIGH_RISK_MERCHANTS),
        "is_fraud": 1,
        "source": "stream",
    }


def _profile_for(user_id: str) -> dict:
    prof = db.get_profile(user_id)
    if prof:
        return prof
    hist = db.get_user_transactions(user_id)
    return build_profile(user_id, hist) if hist else {"user_id": user_id, "n_transactions": 0}


def generate_and_store_one() -> dict:
    users = db.all_users()
    if not users:
        raise RuntimeError("no users in DB; seed first")
    user_id = _rng.choice(users)
    profile = _profile_for(user_id)
    make_fraud = _rng.random() < STREAM_FRAUD_RATE
    txn = _synthesize(user_id, profile, make_fraud)

    recent = db.recent_user_tx_times(user_id, txn["timestamp"])
    scored = score_transaction(txn, profile, recent)
    txn.update({
        "rule_score": scored["rule_score"],
        "ml_score": scored["ml_score"],
        "risk_score": scored["risk_score"],
        "risk_level": scored["risk_level"],
        "flags": scored["flags"],
    })
    db.insert_transaction(txn)
    return txn


async def stream_loop(stop: asyncio.Event) -> None:
    # small warm-up so clients can connect before the first event
    try:
        await asyncio.wait_for(stop.wait(), timeout=2.0)
    except asyncio.TimeoutError:
        pass

    while not stop.is_set():
        try:
            txn = await asyncio.get_event_loop().run_in_executor(None, generate_and_store_one)
            await manager.broadcast({"type": "transaction", "data": txn})
            if txn["risk_level"] == "high":
                alert = {
                    "transaction": txn,
                    "reason": txn["flags"] or ["High blended risk score"],
                    "created_at": datetime.now(timezone.utc).isoformat(),
                }
                _RECENT_ALERTS.append(alert)
                await manager.broadcast({"type": "alert", "data": alert})
        except Exception as exc:  # keep the loop alive
            await manager.broadcast({"type": "error", "data": {"message": str(exc)}})

        try:
            await asyncio.wait_for(stop.wait(), timeout=STREAM_INTERVAL_SEC)
        except asyncio.TimeoutError:
            pass
