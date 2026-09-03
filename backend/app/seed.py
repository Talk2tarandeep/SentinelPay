"""Seed pipeline: generate synthetic data, build profiles, train the model,
score every transaction, and load it all into SQLite.

Importable (`run_seed()`) so the API can self-seed on first boot, and runnable
as a script via `backend/scripts/seed.py`.
"""
from __future__ import annotations

from typing import Dict

from . import db
from .config import FRAUD_RATE
from .data_gen import generate
from .profiles import build_all
from .scoring import ml
from .scoring.ml import _recent_times_by_row


def run_seed(reset: bool = True, verbose: bool = True) -> Dict[str, float]:
    def log(msg: str) -> None:
        if verbose:
            print(f"[seed] {msg}")

    db.init_db()
    if reset:
        db.clear_all()
        log("cleared existing data")

    log("generating synthetic transactions…")
    rows = generate()
    log(f"generated {len(rows)} transactions "
        f"({sum(r['is_fraud'] for r in rows)} fraudulent)")

    log("building per-user behaviour profiles…")
    profiles = build_all(rows)
    db.save_profiles(profiles)
    log(f"built {len(profiles)} profiles")

    log("training Isolation Forest…")
    ml.train(rows, profiles, contamination=FRAUD_RATE)

    log("scoring every transaction (rules + ML)…")
    from .scoring import score_transaction  # imported here so model is loaded

    recents = _recent_times_by_row(rows)
    tp = fp = fn = tn = 0
    for i, r in enumerate(rows):
        scored = score_transaction(r, profiles.get(r["user_id"]), recents[i])
        r["rule_score"] = scored["rule_score"]
        r["ml_score"] = scored["ml_score"]
        r["risk_score"] = scored["risk_score"]
        r["risk_level"] = scored["risk_level"]
        r["flags"] = scored["flags"]
        pred_high = scored["risk_level"] == "high"
        if pred_high and r["is_fraud"]:
            tp += 1
        elif pred_high and not r["is_fraud"]:
            fp += 1
        elif not pred_high and r["is_fraud"]:
            fn += 1
        else:
            tn += 1

    db.insert_transactions(rows)
    log("loaded transactions into SQLite")

    precision = tp / (tp + fp) if (tp + fp) else 0.0
    recall = tp / (tp + fn) if (tp + fn) else 0.0
    log(f"high-risk band vs ground truth: precision={precision:.2f} "
        f"recall={recall:.2f} (tp={tp} fp={fp} fn={fn} tn={tn})")

    return {
        "transactions": len(rows),
        "fraud": sum(r["is_fraud"] for r in rows),
        "profiles": len(profiles),
        "precision": round(precision, 3),
        "recall": round(recall, 3),
    }


if __name__ == "__main__":
    run_seed()
