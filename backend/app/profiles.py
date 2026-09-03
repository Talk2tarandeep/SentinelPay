"""Per-user behavioural baselines.

A profile summarises what "normal" looks like for one user. Both scorers use
it as the reference point an incoming transaction is compared against:

    amount_mean / amount_std / amount_p95  -- spend envelope
    home_city + city_counts                -- where they usually transact
    devices                                -- device IDs seen before
    hour_hist / typical_hours              -- when they're usually active
    median_gap_minutes                     -- usual spacing between transactions

Profiles are built from a user's transaction history (normal + fraud mixed,
exactly as a real system would see it) and cached in the `user_profiles`
table by the seed step.
"""
from __future__ import annotations

from collections import Counter
from datetime import datetime
from statistics import median
from typing import Dict, Iterable, List

import numpy as np

from .data_gen import local_hour


def _parse(ts: str) -> datetime:
    return datetime.fromisoformat(ts)


def build_profile(user_id: str, txns: List[dict]) -> dict:
    txns = sorted(txns, key=lambda t: t["timestamp"])
    amounts = np.array([float(t["amount"]) for t in txns], dtype=float)
    # Local to wherever each transaction happened — a Singapore customer's
    # "typical hours" should describe their day, not a UTC clock.
    hours = [local_hour(_parse(t["timestamp"]), t.get("location", "")) for t in txns]
    cities = Counter(t["location"] for t in txns)
    devices = sorted({t["device_id"] for t in txns if not str(t["device_id"]).count("evil")})

    hour_hist = [0] * 24
    for h in hours:
        hour_hist[h] += 1
    # hours that together cover >= 80% of activity
    ranked_hours = sorted(range(24), key=lambda h: hour_hist[h], reverse=True)
    typical_hours: List[int] = []
    running = 0
    total_h = max(1, sum(hour_hist))
    for h in ranked_hours:
        if hour_hist[h] == 0:
            break
        typical_hours.append(h)
        running += hour_hist[h]
        if running / total_h >= 0.8:
            break

    gaps_min: List[float] = []
    for a, b in zip(txns, txns[1:]):
        gaps_min.append((_parse(b["timestamp"]) - _parse(a["timestamp"])).total_seconds() / 60.0)

    # Robust spread. Mean and standard deviation are not robust to outliers: one
    # car purchase in a customer's history drags the mean far above anything they
    # normally spend and inflates the standard deviation enormously, so genuine
    # fraud afterwards no longer looks unusual against their own baseline. The
    # median and the median absolute deviation tolerate up to half the sample
    # being extreme, so a life event shifts them barely at all. The 1.4826 factor
    # rescales MAD to be comparable to a standard deviation on normal data.
    if len(amounts):
        med = float(np.median(amounts))
        mad = float(np.median(np.abs(amounts - med))) * 1.4826
        # floor it: a customer whose spending is nearly identical every time
        # would otherwise get a near-zero denominator and enormous z-scores
        mad = max(mad, med * 0.15, 1.0)
    else:
        med, mad = 0.0, 1.0

    return {
        "user_id": user_id,
        "n_transactions": len(txns),
        "amount_mean": float(np.mean(amounts)) if len(amounts) else 0.0,
        "amount_std": float(np.std(amounts)) if len(amounts) else 0.0,
        "amount_median": med,
        "amount_mad": mad,
        "amount_p95": float(np.percentile(amounts, 95)) if len(amounts) else 0.0,
        "amount_p75": float(np.percentile(amounts, 75)) if len(amounts) else 0.0,
        "amount_max": float(np.max(amounts)) if len(amounts) else 0.0,
        "home_city": cities.most_common(1)[0][0] if cities else None,
        "city_counts": dict(cities),
        "known_cities": sorted(cities.keys()),
        "devices": devices,
        "hour_hist": hour_hist,
        "typical_hours": sorted(typical_hours),
        "median_gap_minutes": float(median(gaps_min)) if gaps_min else None,
        "first_seen": txns[0]["timestamp"] if txns else None,
        "last_seen": txns[-1]["timestamp"] if txns else None,
    }


def build_all(rows: Iterable[dict]) -> Dict[str, dict]:
    by_user: Dict[str, List[dict]] = {}
    for r in rows:
        by_user.setdefault(r["user_id"], []).append(r)
    return {uid: build_profile(uid, txns) for uid, txns in by_user.items()}
