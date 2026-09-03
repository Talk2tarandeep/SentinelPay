"""Rule-based risk scorer.

Five weighted signals, each normalised to an intensity in [0, 1], multiplied
by its weight, and summed to a 0-100 score. Weights sum to 100 so the score
is directly readable as "percent of maximum concern".

    WEIGHT  SIGNAL             RATIONALE
    ------  -----------------  --------------------------------------------------
      60    amount_deviation   Biggest single fraud tell: a charge far outside
                               the user's personal spend envelope (z-score vs
                               their mean, plus ratio vs their p95).
      50    location_anomaly   Card-present fraud almost always happens in a
                               city the user has never transacted in; weighted
                               by great-circle distance from their home city.
      45    velocity           Several transactions inside an hour ("card
                               testing" / account draining) — scaled by count.
      45    odd_hour           Charges between 00:00-05:00 are disproportionately
                               fraudulent; discounted if the user is genuinely
                               active then.
      35    new_device         A first-ever device is normal occasionally, but
                               combined with anything else it's a strong tell.

Weights deliberately sum to 235, and the total is clamped to 100. Fraud in the
wild is usually *one* loud signal, not five quiet ones, so any single
unambiguous signal (a 10x spend spike, a transaction 8,000 km from home, a
burst of six charges in two minutes) must be able to carry a transaction into
the danger zone on its own, while two or more signals saturate immediately.

The function returns the score, the list of human-readable flags that fired,
and the full per-signal breakdown (intensity + weighted contribution) so the
UI can show exactly why a transaction scored the way it did.
"""
from __future__ import annotations

from datetime import datetime
from typing import List, Optional

from ..data_gen import (CITIES, haversine_km, local_hour, merchant_amount_factor,
                        merchant_category)

WEIGHTS = {
    "amount_deviation": 60.0,
    "location_anomaly": 50.0,
    "velocity": 45.0,
    "odd_hour": 45.0,
    "new_device": 35.0,
}


def _clamp01(x: float) -> float:
    return max(0.0, min(1.0, x))


def _amount_deviation(txn: dict, profile: Optional[dict]) -> tuple:
    amount = float(txn["amount"])
    if not profile or profile.get("n_transactions", 0) < 3:
        return 0.0, "no baseline yet"
    # Robust centre and spread — see profiles.build_profile for why mean/std are
    # the wrong tools here.
    med = profile.get("amount_median") or profile["amount_mean"]
    mad = max(profile.get("amount_mad") or profile["amount_std"], 1e-6)
    p75 = max(profile.get("amount_p75") or profile["amount_p95"], 1e-6)
    z = (amount - med) / mad
    ratio = amount / p75
    # z <= 3 -> 0 ; z >= 12 -> 1  (MAD z-scores run larger than std z-scores)
    z_int = _clamp01((z - 3.0) / 9.0)
    # at/under p75 -> 0 ; 8x p75 -> 1
    ratio_int = _clamp01((ratio - 1.0) / 7.0)
    raw = max(z_int, ratio_int)
    mean = med  # reported in the explanation below

    # Where the money went decides how much a large amount should worry us.
    merchant = txn.get("merchant", "")
    factor = merchant_amount_factor(merchant)
    intensity = _clamp01(raw * factor)

    detail = f"${amount:,.0f} vs typical ${mean:,.0f} (robust z={z:.1f}, {ratio:.1f}x p75)"
    category = merchant_category(merchant)
    if raw > 0.05 and category == "big_ticket":
        detail += f" — damped, large amounts are normal at {merchant}"
    elif raw > 0.05 and category == "cash_out":
        detail += f" — amplified, {merchant} is an irreversible cash-out channel"
    return intensity, detail


def _location_anomaly(txn: dict, profile: Optional[dict]) -> tuple:
    loc = txn["location"]
    if not profile:
        return 0.0, "no baseline yet"
    known = set(profile.get("known_cities", []))
    if loc in known:
        # seen before, but rare locations still carry a little weight
        share = profile.get("city_counts", {}).get(loc, 0) / max(1, profile["n_transactions"])
        return _clamp01(0.15 - share) if share < 0.1 else 0.0, f"{loc} (seen before)"
    home = profile.get("home_city")
    if home and home in CITIES and loc in CITIES:
        dist = haversine_km(CITIES[home], CITIES[loc])
        # never-seen city is already suspicious (0.5 floor); +1 per 7,500 km
        intensity = _clamp01(0.5 + dist / 7500.0)
        return intensity, f"{loc}, {dist:,.0f} km from home ({home})"
    return 0.8, f"{loc} (never seen, distance unknown)"


def _new_device(txn: dict, profile: Optional[dict]) -> tuple:
    if not txn.get("is_new_device"):
        return 0.0, "known device"
    if profile and txn["device_id"] in set(profile.get("devices", [])):
        return 0.2, "device flagged new but seen in history"
    return 1.0, f"first-ever device {txn['device_id']}"


def _odd_hour(txn: dict, profile: Optional[dict]) -> tuple:
    # Scored in the customer's LOCAL time, not UTC. 03:00 UTC is the middle of
    # the night in London and mid-morning in Singapore; using the raw UTC hour
    # flags an entire timezone's ordinary daytime spending as 3am fraud.
    ts = datetime.fromisoformat(txn["timestamp"])
    hour = local_hour(ts, txn.get("location", ""))
    if hour >= 6:
        return 0.0, f"{hour:02d}:00 local (normal hours)"
    base = 1.0 if hour <= 4 else 0.6
    if profile and hour in set(profile.get("typical_hours", [])):
        # this customer genuinely is a night owl
        base *= 0.3
    return base, f"{hour:02d}:00 local time (00:00-05:00 window)"


def _velocity(txn: dict, recent_tx_times: List[str]) -> tuple:
    if not recent_tx_times:
        return 0.0, "no recent activity"
    # Card testing and account draining happen in MINUTES, not over an hour.
    # An earlier version treated 4 transactions in an hour as maximum intensity,
    # which flags an ordinary morning — coffee, parking, petrol, breakfast — as
    # fraud. The burst window is what actually separates an attack from a busy
    # customer, so the short window dominates and the hourly count only ever
    # contributes a mild background signal.
    now = datetime.fromisoformat(txn["timestamp"])
    within_hour = 0
    within_15m = 0
    for t in recent_tx_times:
        try:
            dt = (now - datetime.fromisoformat(t)).total_seconds()
        except ValueError:
            continue
        if 0 <= dt <= 3600:
            within_hour += 1
        if 0 <= dt <= 900:
            within_15m += 1

    # 5+ in an hour is unusual but not damning on its own; 12 saturates.
    hourly = _clamp01((within_hour - 4) / 8.0)
    # 3 inside a quarter of an hour is the real tell. The window is 15 minutes
    # rather than 5 because a card-testing run paces itself — a burst of six
    # charges 20-90 seconds apart spans about twelve minutes, and a 5-minute
    # window only sees the tail of it.
    burst = _clamp01((within_15m - 1) / 2.0)
    intensity = max(hourly, burst)
    detail = f"{within_hour} tx in last hour, {within_15m} in last 15 min"
    return intensity, detail


# human-readable flag text when a signal is "loud enough" to surface
_FLAG_TEXT = {
    "amount_deviation": "Amount far above user's normal spend",
    "location_anomaly": "Location anomaly vs user's usual cities",
    "new_device": "New / unrecognised device",
    "odd_hour": "Transaction at an odd hour (00:00-05:00)",
    "velocity": "High transaction velocity (rapid repeats)",
}
_FLAG_THRESHOLD = 0.4


def score(txn: dict, profile: Optional[dict], recent_tx_times: List[str]) -> dict:
    intensities = {
        "amount_deviation": _amount_deviation(txn, profile),
        "location_anomaly": _location_anomaly(txn, profile),
        "new_device": _new_device(txn, profile),
        "odd_hour": _odd_hour(txn, profile),
        "velocity": _velocity(txn, recent_tx_times),
    }

    signals = []
    total = 0.0
    flags: List[str] = []
    for name, (intensity, detail) in intensities.items():
        intensity = _clamp01(intensity)
        contribution = round(intensity * WEIGHTS[name], 1)
        total += contribution
        signals.append({
            "signal": name,
            "weight": WEIGHTS[name],
            "intensity": round(intensity, 3),
            "contribution": contribution,
            "detail": detail,
        })
        if intensity >= _FLAG_THRESHOLD:
            flags.append(_FLAG_TEXT[name])

    signals.sort(key=lambda s: s["contribution"], reverse=True)
    return {
        "score": round(min(100.0, max(0.0, total)), 1),
        "flags": flags,
        "signals": signals,
    }
