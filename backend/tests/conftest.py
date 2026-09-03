"""Test configuration.

The environment is set up BEFORE any app module is imported, because
`app.config` reads these variables at import time. Tests run against a small
throwaway database in a temp directory — never the development one.
"""
import os
import sys
import tempfile
from pathlib import Path

_ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(_ROOT))

_TMP = Path(tempfile.mkdtemp(prefix="sentinelpay-tests-"))
os.environ["SENTINELPAY_DB"] = str(_TMP / "test.db")
os.environ["SENTINELPAY_MODEL"] = str(_TMP / "model.pkl")
os.environ["SENTINELPAY_N_TX"] = "600"
os.environ["SENTINELPAY_N_USERS"] = "15"
os.environ["SENTINELPAY_FRAUD_RATE"] = "0.10"
os.environ["SENTINELPAY_SEED"] = "7"
# Force the demo path in wallet tests. Set to empty rather than popped: config.py
# calls load_dotenv(), which would otherwise read a developer's real key out of
# backend/.env and make the suite pass or fail depending on whose machine it runs
# on — and hit the live network. load_dotenv does not override keys already
# present in the environment, so an explicit empty value wins.
os.environ["ETHERSCAN_API_KEY"] = ""

import pytest  # noqa: E402


@pytest.fixture(scope="session")
def seeded():
    """A fully seeded database + trained model, built once for the session."""
    from app.seed import run_seed
    stats = run_seed(reset=True, verbose=False)
    return stats


@pytest.fixture
def profile():
    """A stable, hand-built user profile to score against.

    Typical spend ~$100, home city London, one known device, active 09:00-17:00
    local. Deliberately hand-written rather than generated so the expected
    scoring behaviour is obvious from reading the test.
    """
    return {
        "user_id": "U_TEST",
        "n_transactions": 120,
        "amount_mean": 110.0,
        "amount_std": 45.0,
        "amount_median": 100.0,
        "amount_mad": 40.0,
        "amount_p75": 140.0,
        "amount_p95": 220.0,
        "amount_max": 300.0,
        "home_city": "London",
        "city_counts": {"London": 118, "Berlin": 2},
        "known_cities": ["London", "Berlin"],
        "devices": ["dev_known_0"],
        "hour_hist": [0] * 9 + [12] * 9 + [0] * 6,
        "typical_hours": list(range(9, 18)),
        "median_gap_minutes": 240.0,
        "first_seen": "2026-08-01T09:00:00+00:00",
        "last_seen": "2026-09-01T17:00:00+00:00",
    }


@pytest.fixture
def txn():
    """A perfectly ordinary transaction for that user. Tests mutate one field."""
    def _make(**overrides):
        base = {
            "transaction_id": "tx_test",
            "user_id": "U_TEST",
            "amount": 95.0,
            "location": "London",
            "device_id": "dev_known_0",
            "is_new_device": 0,
            # 13:00 UTC == 13:00 local in London
            "timestamp": "2026-09-02T13:00:00+00:00",
            "merchant": "Starbucks",
        }
        base.update(overrides)
        return base
    return _make
