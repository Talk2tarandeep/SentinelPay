"""ML-based anomaly scorer — scikit-learn Isolation Forest.

Isolation Forest isolates points by random splits; anomalies need fewer splits
to isolate, so they get a lower `score_samples` value. We negate that to get a
"rawness" where higher = weirder, then calibrate it onto 0-100 using the 10th
and 99th percentiles of the training scores.

The model is unsupervised: it never sees the `is_fraud` label. It learns the
*shape* of normal transaction behaviour (relative to each user's profile) and
flags structural outliers the hand-written rules might not anticipate.

Feature vector (all per-transaction, most are relative to the user profile):

    log_amount, hour, is_odd_hour, is_new_device,
    amount_z, amount_ratio_p95, city_known, city_distance_km,
    city_share, device_known, tx_last_hour, gap_ratio,
    merchant_cash_out, merchant_big_ticket
"""
from __future__ import annotations

import math
from datetime import datetime
from typing import List, Optional

import joblib
import numpy as np

from ..config import MODEL_PATH, RANDOM_SEED
from ..data_gen import CITIES, haversine_km, local_hour, merchant_category

FEATURE_NAMES = [
    "log_amount", "hour", "is_odd_hour", "is_new_device",
    "amount_z", "amount_ratio_p95", "city_known", "city_distance_km",
    "city_share", "device_known", "tx_last_hour", "gap_ratio",
    "merchant_cash_out", "merchant_big_ticket",
]

_BUNDLE: Optional[dict] = None


# --- feature extraction ----------------------------------------------------- -

def _features(txn: dict, profile: Optional[dict], recent_tx_times: List[str]) -> List[float]:
    amount = float(txn["amount"])
    ts = datetime.fromisoformat(txn["timestamp"])
    # local, matching the rule engine and the user's profile histogram
    hour = local_hour(ts, txn.get("location", ""))
    cat = merchant_category(txn.get("merchant", ""))

    if profile and profile.get("n_transactions", 0) >= 3:
        # robust centre/spread, same reasoning as the rule engine
        med = profile.get("amount_median") or profile["amount_mean"]
        mad = max(profile.get("amount_mad") or profile["amount_std"], 1e-6)
        p75 = max(profile.get("amount_p75") or profile["amount_p95"], 1e-6)
        amount_z = (amount - med) / mad
        amount_ratio_p95 = amount / p75
        known_cities = set(profile.get("known_cities", []))
        city_known = 1.0 if txn["location"] in known_cities else 0.0
        city_share = profile.get("city_counts", {}).get(txn["location"], 0) / max(
            1, profile["n_transactions"]
        )
        home = profile.get("home_city")
        if home in CITIES and txn["location"] in CITIES:
            city_distance_km = haversine_km(CITIES[home], CITIES[txn["location"]])
        else:
            city_distance_km = 0.0 if city_known else 6000.0
        device_known = 1.0 if txn["device_id"] in set(profile.get("devices", [])) else 0.0
        median_gap = profile.get("median_gap_minutes") or 0.0
    else:
        amount_z = 0.0
        amount_ratio_p95 = 1.0
        city_known = 1.0
        city_share = 1.0
        city_distance_km = 0.0
        device_known = 0.0 if txn.get("is_new_device") else 1.0
        median_gap = 0.0

    within_hour = 0
    last_gap_min = None
    for t in recent_tx_times:
        try:
            delta = (ts - datetime.fromisoformat(t)).total_seconds()
        except ValueError:
            continue
        if 0 <= delta <= 3600:
            within_hour += 1
        if delta >= 0 and (last_gap_min is None or delta / 60.0 < last_gap_min):
            last_gap_min = delta / 60.0

    if median_gap and last_gap_min is not None:
        gap_ratio = min(5.0, median_gap / max(last_gap_min, 0.5))
    else:
        gap_ratio = 0.0

    return [
        math.log1p(amount),
        float(hour),
        1.0 if hour < 6 else 0.0,
        1.0 if txn.get("is_new_device") else 0.0,
        float(np.clip(amount_z, -5, 25)),
        float(np.clip(amount_ratio_p95, 0, 30)),
        city_known,
        float(np.clip(city_distance_km, 0, 20000)),
        float(city_share),
        device_known,
        float(within_hour),
        float(gap_ratio),
        # where the money went — cash-out channels are irreversible, big-ticket
        # merchants legitimately carry large amounts
        1.0 if cat == "cash_out" else 0.0,
        1.0 if cat == "big_ticket" else 0.0,
    ]


def _recent_times_by_row(rows: List[dict]) -> List[List[str]]:
    """For each row, the timestamps of that user's earlier transactions."""
    order = sorted(range(len(rows)), key=lambda i: (rows[i]["user_id"], rows[i]["timestamp"]))
    out: List[List[str]] = [[] for _ in rows]
    prev_user = None
    history: List[str] = []
    for i in order:
        r = rows[i]
        if r["user_id"] != prev_user:
            history = []
            prev_user = r["user_id"]
        out[i] = history[-20:]
        history.append(r["timestamp"])
    return out


# --- training ------------------------------------------------------------- -- -

def train(rows: List[dict], profiles: dict, contamination: float = 0.08) -> dict:
    from sklearn.ensemble import IsolationForest
    from sklearn.preprocessing import StandardScaler

    recents = _recent_times_by_row(rows)
    X = np.array([
        _features(r, profiles.get(r["user_id"]), recents[i])
        for i, r in enumerate(rows)
    ], dtype=float)

    scaler = StandardScaler().fit(X)
    Xs = scaler.transform(X)

    model = IsolationForest(
        n_estimators=250,
        contamination=contamination,
        max_samples="auto",
        random_state=RANDOM_SEED,
        n_jobs=-1,
    ).fit(Xs)

    raw = -model.score_samples(Xs)  # higher = more anomalous
    p10, p99 = float(np.percentile(raw, 10)), float(np.percentile(raw, 99))

    bundle = {
        "model": model,
        "scaler": scaler,
        "feature_names": FEATURE_NAMES,
        "calib": {"p10": p10, "p99": p99},
        "trained_at": datetime.utcnow().isoformat(),
        "n_samples": len(rows),
    }
    joblib.dump(bundle, MODEL_PATH)
    global _BUNDLE
    _BUNDLE = bundle
    return bundle


def load() -> Optional[dict]:
    global _BUNDLE
    if _BUNDLE is None and MODEL_PATH.exists():
        _BUNDLE = joblib.load(MODEL_PATH)
    return _BUNDLE


def is_ready() -> bool:
    return load() is not None


def _calibrate(raw: float, calib: dict) -> float:
    lo, hi = calib["p10"], calib["p99"]
    if hi <= lo:
        return 50.0
    return float(np.clip((raw - lo) / (hi - lo), 0.0, 1.0) * 100.0)


# --- scoring ------------------------------------------------------------- --- -

def score(txn: dict, profile: Optional[dict], recent_tx_times: List[str]) -> dict:
    bundle = load()
    feats = _features(txn, profile, recent_tx_times)
    if bundle is None:
        return {
            "score": 0.0,
            "detail": {"status": "model_not_trained", "features": dict(zip(FEATURE_NAMES, feats))},
        }
    Xs = bundle["scaler"].transform([feats])
    raw = float(-bundle["model"].score_samples(Xs)[0])
    calibrated = round(_calibrate(raw, bundle["calib"]), 1)
    return {
        "score": calibrated,
        "detail": {
            "status": "ok",
            "raw_anomaly": round(raw, 4),
            "calibrated_0_100": calibrated,
            "trained_at": bundle.get("trained_at"),
            "features": {k: round(v, 3) for k, v in zip(FEATURE_NAMES, feats)},
        },
    }
