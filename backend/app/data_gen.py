"""Synthetic transaction generator for SentinelPay.

Produces ~5,000 transactions for a pool of users. Most are "normal" and follow
each user's personal habits (home city, usual devices, typical spend, active
hours). A configurable fraction are fraudulent and deliberately exhibit one of
five real-world fraud patterns:

    1. odd_hour            -- transaction between 00:00 and 05:00 local-ish
    2. new_device_high     -- brand-new device + amount far above the user's norm
    3. location_anomaly    -- a city thousands of km from the user's home city
    4. velocity            -- a rapid burst of transactions in a few minutes
    5. amount_spike        -- amount many times the user's historical average

Every row carries a ground-truth `is_fraud` label so the ML model and the
rule engine can be evaluated later. Nothing here is persisted; callers hand
the rows to `db.insert_transactions`.
"""
from __future__ import annotations

import math
import random
import uuid
from datetime import datetime, timedelta, timezone
from typing import Dict, List, Tuple

import numpy as np

from .config import FRAUD_RATE, N_TRANSACTIONS, N_USERS, RANDOM_SEED

# Rough lat/lon for a spread of world cities. Used to compute how "far from
# home" a transaction location is (great-circle distance in km).
CITIES: Dict[str, Tuple[float, float]] = {
    "New York": (40.7128, -74.0060),
    "Chicago": (41.8781, -87.6298),
    "Los Angeles": (34.0522, -118.2437),
    "Houston": (29.7604, -95.3698),
    "Miami": (25.7617, -80.1918),
    "Seattle": (47.6062, -122.3321),
    "Denver": (39.7392, -104.9903),
    "Atlanta": (33.7490, -84.3880),
    "Boston": (42.3601, -71.0589),
    "San Francisco": (37.7749, -122.4194),
    "London": (51.5074, -0.1278),
    "Berlin": (52.5200, 13.4050),
    "Lagos": (6.5244, 3.3792),
    "Singapore": (1.3521, 103.8198),
    "Tokyo": (35.6762, 139.6503),
    "Sydney": (-33.8688, 151.2093),
    "Dubai": (25.2048, 55.2708),
    "Mumbai": (19.0760, 72.8777),
}
CITY_NAMES = list(CITIES.keys())

# Standard UTC offset per city (hours). Fraud rules care about the *local* hour:
# 03:00 UTC is the dead of night in London and 11:00 in the morning in Singapore.
# Scoring the raw UTC hour would flag every Asian user's lunch break as a 3am
# transaction. DST is ignored deliberately — an hour of drift doesn't change
# whether a transaction sits in the 00:00-05:00 window.
CITY_UTC_OFFSET: Dict[str, float] = {
    "New York": -5, "Chicago": -6, "Los Angeles": -8, "Houston": -6,
    "Miami": -5, "Seattle": -8, "Denver": -7, "Atlanta": -5,
    "Boston": -5, "San Francisco": -8, "London": 0, "Berlin": 1,
    "Lagos": 1, "Singapore": 8, "Tokyo": 9, "Sydney": 10,
    "Dubai": 4, "Mumbai": 5.5,
}


def local_hour(ts: datetime, location: str) -> int:
    """The hour of day as experienced where the transaction happened."""
    offset = CITY_UTC_OFFSET.get(location, 0.0)
    return int((ts.hour + ts.minute / 60.0 + offset) % 24)

MERCHANTS = [
    "Amazon", "Walmart", "Target", "Starbucks", "Uber", "Netflix", "Apple",
    "Shell Gas", "Whole Foods", "Best Buy", "Delta Airlines", "Airbnb",
    "Steam", "DoorDash", "CVS Pharmacy", "Home Depot", "Nike", "PayPal Transfer",
    "Western Union", "Coinbase", "Crypto.com", "Local ATM", "Wire Transfer",
    "AutoNation Motors", "City General Hospital", "Sterling Jewelers",
    "Elite Dental Care", "University Tuition",
]
# Merchants that are more plausible for a large / suspicious transfer.
HIGH_RISK_MERCHANTS = ["PayPal Transfer", "Western Union", "Wire Transfer",
                       "Coinbase", "Crypto.com", "Local ATM"]

# --- Merchant category risk --------------------------------------------------
#
# Amount anomaly alone can't tell these apart:
#
#     £24,000 at a car dealership   -- a customer who saved for years
#     £24,000 to Western Union      -- someone emptying a stolen account
#
# Same amount, same deviation from the customer's history, completely different
# stories. What separates them is WHERE the money went. "Cash-out" channels
# (wires, money transfer, crypto, ATM) are how stolen funds leave the banking
# system and are irreversible once settled, so a large amount there is far more
# alarming. "Big-ticket" merchants sell things that legitimately cost a lot —
# a large charge at a car dealer, a hospital, or a university is exactly what a
# genuine life event looks like, so amount anomaly there is heavily damped.
CASH_OUT_MERCHANTS = {
    "Western Union", "Wire Transfer", "PayPal Transfer",
    "Coinbase", "Crypto.com", "Local ATM",
}
BIG_TICKET_MERCHANTS = {
    "AutoNation Motors",       # buying a car
    "City General Hospital",   # medical emergency
    "Elite Dental Care",
    "University Tuition",
    "Delta Airlines",
    "Home Depot",
    "Best Buy",
    "Apple",
    "Sterling Jewelers",
    "Airbnb",
}

# Multiplier applied to the amount-deviation signal.
CASH_OUT_FACTOR = 1.30    # amplify: large + irreversible destination
BIG_TICKET_FACTOR = 0.45  # damp: large amounts are normal here
NORMAL_FACTOR = 1.0


def merchant_category(merchant: str) -> str:
    if merchant in CASH_OUT_MERCHANTS:
        return "cash_out"
    if merchant in BIG_TICKET_MERCHANTS:
        return "big_ticket"
    return "everyday"


def merchant_amount_factor(merchant: str) -> float:
    """How much to trust a large amount at this merchant."""
    return {
        "cash_out": CASH_OUT_FACTOR,
        "big_ticket": BIG_TICKET_FACTOR,
    }.get(merchant_category(merchant), NORMAL_FACTOR)


# How often each merchant is picked, relative to the others. Uniform selection
# would have every customer buying two and a half cars a month and paying
# tuition weekly, which is not only silly — it destroys the spend baseline the
# whole system rests on. Life events have to be rare to stay life events.
MERCHANT_WEIGHT: Dict[str, float] = {
    # rare, genuinely large: a handful across the entire population
    "AutoNation Motors": 0.06,
    "University Tuition": 0.12,
    "City General Hospital": 0.20,
    "Sterling Jewelers": 0.20,
    "Elite Dental Care": 0.40,
    # occasional larger purchases
    "Delta Airlines": 1.2,
    "Airbnb": 1.2,
    "Best Buy": 1.2,
    "Home Depot": 1.5,
    "Apple": 1.5,
    # transfers: real but not constant
    "PayPal Transfer": 1.5,
    "Wire Transfer": 0.6,
    "Western Union": 0.6,
    "Coinbase": 0.8,
    "Crypto.com": 0.6,
    "Local ATM": 2.0,
}
DEFAULT_MERCHANT_WEIGHT = 6.0  # everyday spending dominates


def _merchant_weights() -> List[float]:
    return [MERCHANT_WEIGHT.get(m, DEFAULT_MERCHANT_WEIGHT) for m in MERCHANTS]


def haversine_km(a: Tuple[float, float], b: Tuple[float, float]) -> float:
    r = 6371.0
    lat1, lon1, lat2, lon2 = map(math.radians, [a[0], a[1], b[0], b[1]])
    dlat, dlon = lat2 - lat1, lon2 - lon1
    h = math.sin(dlat / 2) ** 2 + math.cos(lat1) * math.cos(lat2) * math.sin(dlon / 2) ** 2
    return 2 * r * math.asin(math.sqrt(h))


def _make_users(rng: random.Random, np_rng: np.random.Generator) -> Dict[str, dict]:
    users: Dict[str, dict] = {}
    for i in range(N_USERS):
        uid = f"U{i:03d}"
        home = rng.choice(CITY_NAMES)
        n_devices = rng.choice([1, 1, 2, 2, 3])
        devices = [f"dev_{uid}_{d}" for d in range(n_devices)]
        typical_amount = float(np_rng.uniform(25, 350))
        users[uid] = {
            "user_id": uid,
            "home_city": home,
            "devices": devices,
            # lognormal params for this user's normal spend
            "amount_mu": math.log(typical_amount),
            "amount_sigma": float(np_rng.uniform(0.35, 0.8)),
            # center of the user's daily activity window (hour of day)
            "active_center": int(rng.choice([9, 10, 11, 12, 13, 14, 18, 19, 20, 21])),
            "active_spread": rng.choice([2, 3, 3, 4]),
            "activity": float(np_rng.uniform(0.4, 1.6)),  # relative tx volume
        }
    return users


def _normal_hour(rng: random.Random, u: dict) -> int:
    h = int(round(rng.gauss(u["active_center"], u["active_spread"]))) % 24
    # keep normal traffic mostly out of the 0-5 window
    if h < 6 and rng.random() < 0.85:
        h = rng.randint(7, 22)
    return h


# How much a legitimate purchase at these merchants costs, as a multiple of the
# customer's typical spend. Without these, the training data would contain no
# large *honest* transactions at all — every big number would be fraud, and the
# model would learn "expensive = criminal". These are the life events: buying a
# car, a hospital bill, a tuition payment.
BIG_TICKET_MULTIPLIER: Dict[str, Tuple[float, float]] = {
    "AutoNation Motors": (30.0, 120.0),
    "University Tuition": (15.0, 60.0),
    "City General Hospital": (8.0, 50.0),
    "Sterling Jewelers": (5.0, 25.0),
    "Elite Dental Care": (3.0, 12.0),
    "Delta Airlines": (2.0, 9.0),
    "Airbnb": (2.0, 7.0),
    "Home Depot": (1.5, 6.0),
    "Best Buy": (1.5, 7.0),
    "Apple": (1.5, 8.0),
}


def _amount(np_rng: np.random.Generator, u: dict, merchant: str = "") -> float:
    base = float(np_rng.lognormal(u["amount_mu"], u["amount_sigma"]))
    lo_hi = BIG_TICKET_MULTIPLIER.get(merchant)
    if lo_hi:
        base = math.exp(u["amount_mu"]) * float(np_rng.uniform(*lo_hi))
    return round(base, 2)


def _ts(
    day_offset: float,
    hour: int,
    rng: random.Random,
    base: datetime,
    location: str = "London",
) -> datetime:
    """Place a transaction at `hour` LOCAL time in `location`, stored as UTC.

    `hour` is what the customer's watch said. We anchor to a whole day (applying
    the hour as an offset from `base` would let transactions spill up to 12 hours
    past either end of the window, leaving thin partial buckets at both edges of
    the daily trend chart), then subtract the city's UTC offset so the stored
    timestamp is true UTC.
    """
    target = base - timedelta(days=int(day_offset))
    local = target.replace(hour=hour % 24, minute=rng.randint(0, 59), second=rng.randint(0, 59))
    utc = local - timedelta(hours=CITY_UTC_OFFSET.get(location, 0.0))

    # Converting to UTC can cross midnight — 02:00 in Singapore is the previous
    # evening in UTC, 22:00 in New York is the next morning. Left alone that
    # spills transactions one day past each end of the window and leaves thin
    # partial buckets at both edges of the daily trend chart. Pin the UTC date
    # back to the day we intended; the local hour, which is what the rules
    # actually score, is preserved exactly.
    drift = (utc.date() - target.date()).days
    if drift:
        utc -= timedelta(days=drift)
    return utc


def generate() -> List[dict]:
    rng = random.Random(RANDOM_SEED)
    np_rng = np.random.default_rng(RANDOM_SEED)
    base = datetime.now(timezone.utc).replace(microsecond=0)
    # A 21-day window puts ~240 transactions in each daily bucket. That matters
    # for the dashboard: the live stream writes into today's bucket at a much
    # higher rate than history, and against a thin 80/day baseline a few minutes
    # of streaming would render as an absurd spike at the right edge of the
    # trend chart. 21 days also gives the chart a readable number of x ticks.
    window_days = 21

    users = _make_users(rng, np_rng)
    n_fraud = int(N_TRANSACTIONS * FRAUD_RATE)
    n_normal = N_TRANSACTIONS - n_fraud

    rows: List[dict] = []

    # ---- normal transactions -------------------------------------------------
    weights = np.array([users[u]["activity"] for u in users])
    weights = weights / weights.sum()
    user_ids = list(users.keys())
    merchant_weights = _merchant_weights()

    for _ in range(n_normal):
        uid = str(np_rng.choice(user_ids, p=weights))
        u = users[uid]
        hour = _normal_hour(rng, u)
        day = float(np_rng.uniform(0, window_days))
        # occasionally a legit new device (~6%) and occasional legit travel (~5%)
        new_device = rng.random() < 0.06
        if rng.random() < 0.05:
            location = rng.choice([c for c in CITY_NAMES if c != u["home_city"]])
        else:
            location = u["home_city"]
        # location first: the hour above is local to wherever they are
        ts = _ts(day, hour, rng, base, location)
        device = f"dev_{uid}_new{rng.randint(0,999)}" if new_device else rng.choice(u["devices"])
        merchant = rng.choices(MERCHANTS, weights=merchant_weights, k=1)[0]
        rows.append({
            "transaction_id": f"tx_{uuid.uuid4().hex[:16]}",
            "user_id": uid,
            "amount": _amount(np_rng, u, merchant),
            "location": location,
            "device_id": device,
            "is_new_device": int(new_device),
            "timestamp": ts.isoformat(),
            "merchant": merchant,
            "is_fraud": 0,
            "source": "seed",
        })

    # ---- fraudulent transactions ------------------------------------------- -
    patterns = ["odd_hour", "new_device_high", "location_anomaly", "velocity", "amount_spike"]
    made = 0
    while made < n_fraud:
        uid = rng.choice(user_ids)
        u = users[uid]
        pattern = rng.choice(patterns)
        day = float(np_rng.uniform(0, window_days))
        typical = math.exp(u["amount_mu"])

        if pattern == "odd_hour":
            hour = rng.randint(0, 4)
            ts = _ts(day, hour, rng, base, u["home_city"])
            rows.append(_fraud_row(uid, u, rng,
                                   amount=round(_amount(np_rng, u) * rng.uniform(1.2, 3.0), 2),
                                   location=u["home_city"],
                                   device=rng.choice(u["devices"]),
                                   new_device=0, ts=ts))
            made += 1

        elif pattern == "new_device_high":
            hour = _normal_hour(rng, u)
            ts = _ts(day, hour, rng, base, u["home_city"])
            rows.append(_fraud_row(uid, u, rng,
                                   amount=round(typical * rng.uniform(6, 14), 2),
                                   location=u["home_city"],
                                   device=f"dev_{uid}_evil{rng.randint(0,999)}",
                                   new_device=1, ts=ts,
                                   merchant=rng.choice(HIGH_RISK_MERCHANTS)))
            made += 1

        elif pattern == "location_anomaly":
            far = _far_city(rng, u["home_city"])
            hour = rng.randint(0, 23)
            ts = _ts(day, hour, rng, base, far)
            rows.append(_fraud_row(uid, u, rng,
                                   amount=round(_amount(np_rng, u) * rng.uniform(1.5, 5.0), 2),
                                   location=far,
                                   device=(f"dev_{uid}_evil{rng.randint(0,999)}"
                                           if rng.random() < 0.7 else rng.choice(u["devices"])),
                                   new_device=int(rng.random() < 0.7), ts=ts))
            made += 1

        elif pattern == "velocity":
            burst = rng.randint(4, 8)
            hour = rng.randint(0, 23)
            start = _ts(day, hour, rng, base, u["home_city"])
            device = f"dev_{uid}_evil{rng.randint(0,999)}"
            for k in range(burst):
                if made >= n_fraud:
                    break
                ts = start + timedelta(seconds=k * rng.randint(20, 90))
                rows.append(_fraud_row(uid, u, rng,
                                       amount=round(typical * rng.uniform(1.5, 4.0), 2),
                                       location=u["home_city"],
                                       device=device, new_device=1, ts=ts,
                                       merchant=rng.choice(HIGH_RISK_MERCHANTS)))
                made += 1

        else:  # amount_spike
            hour = _normal_hour(rng, u)
            ts = _ts(day, hour, rng, base, u["home_city"])
            rows.append(_fraud_row(uid, u, rng,
                                   amount=round(typical * rng.uniform(8, 20), 2),
                                   location=u["home_city"],
                                   device=rng.choice(u["devices"]),
                                   new_device=0, ts=ts,
                                   merchant=rng.choice(HIGH_RISK_MERCHANTS)))
            made += 1

    rng.shuffle(rows)
    return rows


def _fraud_row(uid, u, rng, *, amount, location, device, new_device, ts, merchant=None) -> dict:
    return {
        "transaction_id": f"tx_{uuid.uuid4().hex[:16]}",
        "user_id": uid,
        "amount": amount,
        "location": location,
        "device_id": device,
        "is_new_device": int(new_device),
        "timestamp": ts.isoformat(),
        "merchant": merchant or rng.choice(MERCHANTS),
        "is_fraud": 1,
        "source": "seed",
    }


def _far_city(rng: random.Random, home: str) -> str:
    home_xy = CITIES[home]
    ranked = sorted(
        (c for c in CITY_NAMES if c != home),
        key=lambda c: haversine_km(home_xy, CITIES[c]),
        reverse=True,
    )
    # pick from the farthest half
    return rng.choice(ranked[: max(3, len(ranked) // 2)])
