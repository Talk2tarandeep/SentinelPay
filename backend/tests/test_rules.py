"""Rule engine — one test per signal, plus regression tests for real bugs."""
import pytest

from app.data_gen import local_hour, merchant_amount_factor, merchant_category
from app.scoring import rules


def intensity_of(result, signal):
    return next(s["intensity"] for s in result["signals"] if s["signal"] == signal)


def contribution_of(result, signal):
    return next(s["contribution"] for s in result["signals"] if s["signal"] == signal)


# --------------------------------------------------------------- amount ------

def test_ordinary_amount_scores_zero(profile, txn):
    r = rules.score(txn(), profile, [])
    assert intensity_of(r, "amount_deviation") == 0.0
    assert r["score"] == 0.0
    assert r["flags"] == []


def test_large_amount_at_everyday_merchant_fires(profile, txn):
    r = rules.score(txn(amount=4000.0, merchant="Starbucks"), profile, [])
    assert intensity_of(r, "amount_deviation") == 1.0
    assert "Amount far above user's normal spend" in r["flags"]


def test_amount_signal_needs_a_baseline(txn):
    r = rules.score(txn(amount=99999.0), None, [])
    assert intensity_of(r, "amount_deviation") == 0.0
    assert "no baseline" in next(
        s["detail"] for s in r["signals"] if s["signal"] == "amount_deviation"
    )


# ------------------------------------------------------------- location ------

def test_home_city_is_not_anomalous(profile, txn):
    r = rules.score(txn(location="London"), profile, [])
    assert intensity_of(r, "location_anomaly") == 0.0


def test_distant_unseen_city_scores_high(profile, txn):
    r = rules.score(txn(location="Sydney"), profile, [])
    assert intensity_of(r, "location_anomaly") > 0.9
    assert "Location anomaly vs user's usual cities" in r["flags"]


def test_location_intensity_grows_with_distance(profile, txn):
    """Distance matters below saturation; anything intercontinental maxes out."""
    unseen = {**profile, "known_cities": ["London"], "city_counts": {"London": 120}}
    near = rules.score(txn(location="Berlin"), unseen, [])       # ~930 km
    mid = rules.score(txn(location="Lagos"), unseen, [])         # ~5,000 km
    assert intensity_of(near, "location_anomaly") < intensity_of(mid, "location_anomaly")
    # a never-seen city is never fully innocent, however close
    assert intensity_of(near, "location_anomaly") >= 0.5
    # and everything intercontinental is equally damning
    assert intensity_of(rules.score(txn(location="Sydney"), unseen, []),
                        "location_anomaly") == 1.0


# --------------------------------------------------------------- device ------

def test_known_device_is_silent(profile, txn):
    assert intensity_of(rules.score(txn(), profile, []), "new_device") == 0.0


def test_unknown_device_saturates(profile, txn):
    r = rules.score(txn(device_id="dev_evil", is_new_device=1), profile, [])
    assert intensity_of(r, "new_device") == 1.0


# ------------------------------------------------------------- odd hour ------

def test_odd_hour_fires_in_the_small_hours(profile, txn):
    # 03:00 UTC == 03:00 local in London
    r = rules.score(txn(timestamp="2026-09-02T03:00:00+00:00"), profile, [])
    assert intensity_of(r, "odd_hour") == 1.0


def test_odd_hour_uses_local_time_not_utc(profile, txn):
    """REGRESSION: 03:00 UTC is mid-morning in Singapore, not the dead of night.

    Scoring the raw UTC hour flagged an entire timezone's ordinary daytime
    spending as 3am fraud — at one point 48% of live transactions.
    """
    singapore = txn(location="Singapore", timestamp="2026-09-02T03:00:00+00:00")
    london = txn(location="London", timestamp="2026-09-02T03:00:00+00:00")

    sg_profile = {**profile, "home_city": "Singapore",
                  "known_cities": ["Singapore"], "city_counts": {"Singapore": 120}}

    assert local_hour_of(singapore) == 11
    assert local_hour_of(london) == 3
    assert intensity_of(rules.score(singapore, sg_profile, []), "odd_hour") == 0.0
    assert intensity_of(rules.score(london, profile, []), "odd_hour") == 1.0


def local_hour_of(t):
    from datetime import datetime
    return local_hour(datetime.fromisoformat(t["timestamp"]), t["location"])


def test_night_owl_is_discounted(profile, txn):
    owl = {**profile, "typical_hours": [1, 2, 3, 22, 23]}
    normal = rules.score(txn(timestamp="2026-09-02T03:00:00+00:00"), profile, [])
    discounted = rules.score(txn(timestamp="2026-09-02T03:00:00+00:00"), owl, [])
    assert intensity_of(discounted, "odd_hour") < intensity_of(normal, "odd_hour")


# ------------------------------------------------------------- velocity ------

def test_a_busy_morning_is_not_fraud(profile, txn):
    """REGRESSION: coffee, parking, petrol and breakfast inside an hour.

    An earlier tuning treated 4 transactions per hour as maximum intensity,
    which flags an ordinary morning as card testing.
    """
    now = "2026-09-02T13:00:00+00:00"
    earlier = [
        "2026-09-02T12:05:00+00:00",
        "2026-09-02T12:25:00+00:00",
        "2026-09-02T12:45:00+00:00",
    ]
    r = rules.score(txn(timestamp=now), profile, earlier)
    assert intensity_of(r, "velocity") < 0.4
    assert "High transaction velocity (rapid repeats)" not in r["flags"]


def test_card_testing_burst_fires(profile, txn):
    now = "2026-09-02T13:00:00+00:00"
    burst = [
        "2026-09-02T12:52:00+00:00",
        "2026-09-02T12:54:00+00:00",
        "2026-09-02T12:56:00+00:00",
        "2026-09-02T12:58:00+00:00",
    ]
    r = rules.score(txn(timestamp=now), profile, burst)
    assert intensity_of(r, "velocity") == 1.0
    assert "High transaction velocity (rapid repeats)" in r["flags"]


def test_no_history_means_no_velocity_signal(profile, txn):
    assert intensity_of(rules.score(txn(), profile, []), "velocity") == 0.0


# ----------------------------------------------------- merchant category -----

@pytest.mark.parametrize("merchant,expected", [
    ("Western Union", "cash_out"),
    ("Wire Transfer", "cash_out"),
    ("Coinbase", "cash_out"),
    ("AutoNation Motors", "big_ticket"),
    ("City General Hospital", "big_ticket"),
    ("Starbucks", "everyday"),
    ("Unknown Shop", "everyday"),
])
def test_merchant_categories(merchant, expected):
    assert merchant_category(merchant) == expected


def test_cash_out_amplifies_and_big_ticket_damps():
    assert merchant_amount_factor("Western Union") > 1.0
    assert merchant_amount_factor("AutoNation Motors") < 1.0
    assert merchant_amount_factor("Starbucks") == 1.0


def test_same_amount_scores_differently_by_merchant(profile, txn):
    """The core of the life-event problem: destination changes the meaning."""
    car = rules.score(txn(amount=20000.0, merchant="AutoNation Motors"), profile, [])
    wire = rules.score(txn(amount=20000.0, merchant="Western Union"), profile, [])
    assert contribution_of(car, "amount_deviation") < contribution_of(wire, "amount_deviation")
    assert car["score"] < wire["score"]


# ------------------------------------------------------------- structure -----

def test_score_is_bounded_and_breakdown_is_complete(profile, txn):
    worst = txn(amount=999999.0, location="Sydney", device_id="x", is_new_device=1,
                timestamp="2026-09-02T03:00:00+00:00", merchant="Western Union")
    r = rules.score(worst, profile, ["2026-09-02T02:58:00+00:00", "2026-09-02T02:59:00+00:00"])
    assert 0.0 <= r["score"] <= 100.0
    assert r["score"] == 100.0
    assert {s["signal"] for s in r["signals"]} == set(rules.WEIGHTS)
    # breakdown is ordered by contribution, descending
    contribs = [s["contribution"] for s in r["signals"]]
    assert contribs == sorted(contribs, reverse=True)


def test_contribution_equals_intensity_times_weight(profile, txn):
    r = rules.score(txn(amount=5000.0, location="Tokyo"), profile, [])
    for s in r["signals"]:
        assert s["contribution"] == pytest.approx(s["intensity"] * s["weight"], abs=0.05)
