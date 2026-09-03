"""Threshold evaluation — the precision/recall tradeoff, made explicit.

Every fraud team argues about one number: where to draw the line. Set it low and
you catch nearly all the fraud but bury your analysts in false alarms and annoy
honest customers. Set it high and the queue is clean but fraud walks through.

There is no correct answer — it depends on what a missed fraud costs you versus
what an annoyed customer costs you. This module computes the whole curve so the
tradeoff can be explored rather than asserted.

IMPORTANT: this is only computable because the data is synthetic and therefore
labelled. On real unlabelled transactions you cannot measure any of this
directly — you would need analyst dispositions or chargeback outcomes as a
delayed proxy. That limitation is surfaced in the UI rather than hidden.
"""
from __future__ import annotations

from typing import Dict, List

from .config import RISK_HIGH
from .db import get_conn


def _points(scores_labels: List[tuple], step: int = 1) -> List[dict]:
    """Confusion matrix at every threshold from 0 to 100."""
    total_fraud = sum(1 for _, y in scores_labels if y)
    total_legit = len(scores_labels) - total_fraud

    out: List[dict] = []
    for t in range(0, 101, step):
        tp = fp = 0
        for score, is_fraud in scores_labels:
            if score >= t:
                if is_fraud:
                    tp += 1
                else:
                    fp += 1
        fn = total_fraud - tp
        tn = total_legit - fp
        precision = tp / (tp + fp) if (tp + fp) else 1.0
        recall = tp / total_fraud if total_fraud else 0.0
        f1 = (2 * precision * recall / (precision + recall)) if (precision + recall) else 0.0
        out.append({
            "threshold": t,
            "tp": tp, "fp": fp, "fn": fn, "tn": tn,
            "precision": round(precision, 4),
            "recall": round(recall, 4),
            "f1": round(f1, 4),
            "flagged": tp + fp,
            "flagged_share": round((tp + fp) / len(scores_labels), 4) if scores_labels else 0.0,
            "false_positive_rate": round(fp / total_legit, 4) if total_legit else 0.0,
        })
    return out


def sweep(step: int = 1) -> Dict:
    with get_conn() as conn:
        rows = conn.execute(
            "SELECT risk_score, is_fraud, amount FROM transactions "
            "WHERE risk_score IS NOT NULL"
        ).fetchall()

    scores_labels = [(float(r["risk_score"]), bool(r["is_fraud"])) for r in rows]
    fraud_value = sum(float(r["amount"]) for r in rows if r["is_fraud"])

    points = _points(scores_labels, step)

    # value caught / missed at each threshold, so the tradeoff can be read in
    # money rather than only in ratios
    by_threshold_value: Dict[int, float] = {}
    for p in points:
        t = p["threshold"]
        caught = sum(
            float(r["amount"]) for r in rows if r["is_fraud"] and float(r["risk_score"]) >= t
        )
        by_threshold_value[t] = round(caught, 2)
    for p in points:
        p["fraud_value_caught"] = by_threshold_value[p["threshold"]]
        p["fraud_value_missed"] = round(fraud_value - by_threshold_value[p["threshold"]], 2)

    best_f1 = max(points, key=lambda p: p["f1"])
    current = next((p for p in points if p["threshold"] == int(RISK_HIGH)), best_f1)

    return {
        "points": points,
        "current_threshold": RISK_HIGH,
        "current": current,
        "best_f1": best_f1,
        "totals": {
            "transactions": len(rows),
            "fraud": sum(1 for _, y in scores_labels if y),
            "legitimate": sum(1 for _, y in scores_labels if not y),
            "fraud_value": round(fraud_value, 2),
        },
        "note": (
            "Ground truth is available only because these transactions are "
            "synthetic and carry an is_fraud label. On real unlabelled traffic "
            "these curves cannot be measured directly — you would rely on "
            "analyst dispositions and chargeback outcomes as a delayed proxy."
        ),
    }
