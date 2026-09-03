"""Generator invariants, profiles, evaluation maths, and the graph builder."""
from collections import Counter
from datetime import datetime

import pytest

from app import db
from app.data_gen import (CITY_UTC_OFFSET, CITIES, generate, local_hour,
                          merchant_category)
from app.evaluation import sweep
from app.graph import build_transaction_graph
from app.profiles import build_all


# ------------------------------------------------------------- generator ----

@pytest.fixture(scope="module")
def rows():
    return generate()


def test_generator_produces_labelled_rows(rows):
    assert len(rows) == 600
    assert all(r["is_fraud"] in (0, 1) for r in rows)
    fraud_share = sum(r["is_fraud"] for r in rows) / len(rows)
    assert 0.05 < fraud_share < 0.15


def test_every_row_has_the_required_fields(rows):
    required = {"transaction_id", "user_id", "amount", "location", "device_id",
                "is_new_device", "timestamp", "merchant", "is_fraud", "source"}
    for r in rows[:50]:
        assert required <= set(r)
    assert len({r["transaction_id"] for r in rows}) == len(rows), "ids must be unique"


def test_amounts_are_positive(rows):
    assert all(r["amount"] > 0 for r in rows)


def test_timestamps_land_on_whole_days(rows):
    """REGRESSION: applying the hour as an offset from `now` let transactions
    spill up to 12h past either end of the window, leaving thin partial buckets
    at both edges of the daily trend chart."""
    days = Counter(r["timestamp"][:10] for r in rows)
    counts = sorted(days.values())
    # no bucket should be a tiny fraction of the typical day
    assert counts[0] > counts[len(counts) // 2] * 0.3


def test_life_events_are_rare(rows):
    """REGRESSION: uniform merchant selection gave every customer 2.5 car
    purchases a month, which destroys the spend baseline."""
    cars = sum(1 for r in rows if r["merchant"] == "AutoNation Motors")
    assert cars / len(rows) < 0.01


def test_fraud_prefers_cash_out_merchants(rows):
    fraud = [r for r in rows if r["is_fraud"]]
    cash_out = sum(1 for r in fraud if merchant_category(r["merchant"]) == "cash_out")
    assert cash_out / len(fraud) > 0.4


# -------------------------------------------------------------- timezone ----

def test_local_hour_shifts_by_city():
    ts = datetime.fromisoformat("2026-09-02T03:00:00+00:00")
    assert local_hour(ts, "London") == 3
    assert local_hour(ts, "Singapore") == 11
    assert local_hour(ts, "New York") == 22


def test_local_hour_wraps_around_midnight():
    ts = datetime.fromisoformat("2026-09-02T23:30:00+00:00")
    assert 0 <= local_hour(ts, "Singapore") < 24
    assert local_hour(ts, "Singapore") == 7


def test_local_hour_falls_back_for_unknown_cities():
    ts = datetime.fromisoformat("2026-09-02T14:00:00+00:00")
    assert local_hour(ts, "Atlantis") == 14


def test_every_city_has_a_timezone():
    assert set(CITIES) == set(CITY_UTC_OFFSET)


# -------------------------------------------------------------- profiles ----

def test_profiles_summarise_each_user(rows):
    profiles = build_all(rows)
    assert profiles
    for p in profiles.values():
        assert p["n_transactions"] > 0
        assert p["amount_median"] > 0
        assert p["amount_mad"] > 0
        assert p["home_city"] in p["known_cities"]
        assert len(p["hour_hist"]) == 24
        assert sum(p["hour_hist"]) == p["n_transactions"]
        assert all(0 <= h < 24 for h in p["typical_hours"])


# ------------------------------------------------------------ evaluation ----

def test_sweep_is_monotonic_and_bounded(seeded):
    result = sweep(step=5)
    points = result["points"]
    assert points[0]["threshold"] == 0
    assert points[-1]["threshold"] == 100

    recalls = [p["recall"] for p in points]
    assert recalls == sorted(recalls, reverse=True), "recall can only fall as the bar rises"

    flagged = [p["flagged"] for p in points]
    assert flagged == sorted(flagged, reverse=True)

    for p in points:
        assert 0.0 <= p["precision"] <= 1.0
        assert 0.0 <= p["recall"] <= 1.0
        assert p["tp"] + p["fn"] == result["totals"]["fraud"]
        assert p["fp"] + p["tn"] == result["totals"]["legitimate"]


def test_threshold_zero_catches_everything(seeded):
    p = sweep(step=10)["points"][0]
    assert p["recall"] == 1.0
    assert p["fn"] == 0


def test_detector_beats_chance_by_a_wide_margin(seeded):
    """The whole point. If this fails, the engine is not working."""
    result = sweep(step=1)
    current = result["current"]
    base_rate = result["totals"]["fraud"] / result["totals"]["transactions"]
    assert current["precision"] > base_rate * 5
    assert current["precision"] > 0.75
    assert current["recall"] > 0.60


# ----------------------------------------------------------------- graph ----

def test_graph_builds_nodes_and_edges(seeded):
    page = db.query_transactions(limit=200)
    totals = {u["user_id"]: u for u in db.user_summaries()}
    g = build_transaction_graph(page["items"], high_threshold=70.0, user_totals=totals)

    assert g["nodes"] and g["edges"]
    ids = {n["id"] for n in g["nodes"]}
    for e in g["edges"]:
        assert e["source"] in ids and e["target"] in ids


def test_node_suspicion_is_a_share_not_mere_presence(seeded):
    """REGRESSION: 'touches any high-risk transaction' marked 77 of 77 nodes,
    which conveys nothing. Suspicion must be a persistent share of history."""
    page = db.query_transactions(limit=400)
    totals = {u["user_id"]: u for u in db.user_summaries()}
    g = build_transaction_graph(page["items"], high_threshold=70.0, user_totals=totals)

    users = [n for n in g["nodes"] if n["kind"] == "user"]
    suspicious = [n for n in users if n["suspicious"]]
    assert len(suspicious) < len(users), "not every account can be suspicious"

    for n in suspicious:
        assert n["meta"]["lifetime_flagged"] >= 3
        assert n["meta"]["flagged_share"] >= 0.15
