"""The blend and the life-event mitigation."""
import numpy as np
import pytest

from app.profiles import build_profile
from app.scoring import score_transaction


def test_blend_escalates_rather_than_averages(profile, txn, seeded):
    """A single loud signal must survive a quiet second opinion.

    Averaging 95 and 20 gives 57 — comfortably below the high threshold, so the
    fraud walks. The blend takes whichever engine is more alarmed instead.
    """
    obvious = txn(amount=50000.0, location="Sydney", device_id="evil",
                  is_new_device=1, merchant="Western Union")
    r = score_transaction(obvious, profile, [])
    assert r["risk_score"] >= max(r["rule_score"], r["ml_score"]) * 0.8
    assert r["risk_score"] >= min(r["rule_score"], r["ml_score"])
    assert r["risk_level"] == "high"


def test_clean_transaction_stays_low(profile, txn, seeded):
    r = score_transaction(txn(), profile, [])
    assert r["risk_level"] == "low"
    assert r["flags"] == []


def test_score_never_leaves_the_range(profile, txn, seeded):
    for amount in (0.01, 100.0, 10_000_000.0):
        r = score_transaction(txn(amount=amount), profile, [])
        assert 0.0 <= r["risk_score"] <= 100.0
        assert r["risk_level"] in {"low", "medium", "high"}


def test_risk_level_matches_the_score(profile, txn, seeded):
    for t in (txn(), txn(amount=9000.0), txn(amount=90000.0, location="Tokyo")):
        r = score_transaction(t, profile, [])
        expected = "high" if r["risk_score"] >= 70 else "medium" if r["risk_score"] >= 40 else "low"
        assert r["risk_level"] == expected


# --------------------------------------------------- life-event mitigation ---

def test_car_purchase_is_verified_not_blocked(profile, txn, seeded):
    """A first car after years of saving: large, but nothing else is wrong."""
    car = txn(amount=28500.0, merchant="AutoNation Motors",
              location="London", device_id="dev_known_0", is_new_device=0)
    r = score_transaction(car, profile, [])
    assert r["mitigation"] is not None
    assert r["risk_level"] == "medium", "must reach a human, must not be auto-blocked"
    assert r["risk_score"] <= 65.0


def test_medical_emergency_is_verified_not_blocked(profile, txn, seeded):
    bill = txn(amount=16400.0, merchant="City General Hospital",
               location="London", device_id="dev_known_0", is_new_device=0)
    r = score_transaction(bill, profile, [])
    assert r["mitigation"] is not None
    assert r["risk_level"] == "medium"


def test_same_amount_to_a_cash_out_channel_is_blocked(profile, txn, seeded):
    wire = txn(amount=28500.0, merchant="Western Union",
               location="London", device_id="dev_known_0", is_new_device=0)
    r = score_transaction(wire, profile, [])
    assert r["mitigation"] is None
    assert r["risk_level"] == "high"


@pytest.mark.parametrize("corroborating", [
    {"is_new_device": 1, "device_id": "dev_thief"},
    {"location": "Lagos"},
    {"timestamp": "2026-09-02T03:00:00+00:00"},
])
def test_mitigation_withdrawn_when_anything_else_is_wrong(profile, txn, seeded, corroborating):
    """A thief buying a car trips something else. That cancels the mitigation."""
    car = txn(amount=28500.0, merchant="AutoNation Motors", **corroborating)
    r = score_transaction(car, profile, [])
    assert r["mitigation"] is None
    assert r["risk_level"] == "high"


def test_mitigation_never_applies_to_everyday_merchants(profile, txn, seeded):
    r = score_transaction(txn(amount=28500.0, merchant="Starbucks"), profile, [])
    assert r["mitigation"] is None


def test_mitigation_only_caps_it_never_raises(profile, txn, seeded):
    small = txn(amount=120.0, merchant="AutoNation Motors")
    r = score_transaction(small, profile, [])
    assert r["risk_score"] < 65.0


# ------------------------------------------------------ robust statistics ----

def test_one_life_event_does_not_wreck_the_baseline():
    """REGRESSION: mean and std are not robust to outliers.

    A customer spends ~$100 a hundred times, then buys a $30,000 car. Using the
    mean and standard deviation, the baseline moves so far that later fraud
    looks unremarkable. Median and MAD barely move.
    """
    rows = [
        {"amount": 100.0 + i % 7, "timestamp": f"2026-08-{(i % 27) + 1:02d}T12:00:00+00:00",
         "location": "London", "device_id": "dev_0"}
        for i in range(100)
    ]
    before = build_profile("U", rows)
    after = build_profile("U", rows + [{
        "amount": 30000.0, "timestamp": "2026-08-28T12:00:00+00:00",
        "location": "London", "device_id": "dev_0",
    }])

    # the mean is dragged far upward...
    assert after["amount_mean"] > before["amount_mean"] * 2
    # ...while the robust centre and spread hold steady
    assert after["amount_median"] == pytest.approx(before["amount_median"], rel=0.05)
    assert after["amount_mad"] == pytest.approx(before["amount_mad"], rel=0.30)


def test_mad_has_a_floor_for_ultra_consistent_spenders():
    """Identical amounts every time would give a zero denominator."""
    rows = [
        {"amount": 50.0, "timestamp": f"2026-08-{(i % 27) + 1:02d}T12:00:00+00:00",
         "location": "London", "device_id": "dev_0"}
        for i in range(40)
    ]
    p = build_profile("U", rows)
    assert p["amount_mad"] > 0
    assert np.isfinite((100.0 - p["amount_median"]) / p["amount_mad"])
