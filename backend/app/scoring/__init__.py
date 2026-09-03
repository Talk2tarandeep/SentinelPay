"""Two-layer risk scoring for SentinelPay.

`rules`  -- transparent, weighted, hand-tuned signals (0-100)
`ml`     -- Isolation Forest anomaly score learned from the data (0-100)

`score_transaction` runs both and blends them into a single `risk_score` that
drives the traffic-light badge in the UI, while keeping the two component
scores separate so the dashboard can show "rule-driven vs learned" side by
side.
"""
from __future__ import annotations

from typing import List, Optional

from ..config import risk_level
from ..data_gen import merchant_category
from . import ml, rules

# Cap applied by the life-event mitigation below — top of the "medium" band, so
# the transaction still surfaces for review but never triggers a hard block.
MITIGATION_CAP = 65.0
CORROBORATING = ("location_anomaly", "new_device", "velocity", "odd_hour")


def _life_event_mitigation(txn: dict, rule_result: dict) -> Optional[str]:
    """Recognise a large-but-legitimate purchase.

    An unsupervised model can only tell you a transaction is *rare*. It cannot
    tell you it is *bad*. A hospital bill, a tuition payment or a first car are
    all genuinely rare for the person making them, so the Isolation Forest
    reliably scores them near 100 — and with an escalating blend that alone
    would flag every one of life's expensive moments as theft.

    The rule engine holds knowledge the model has no way to learn: that these
    merchants sell things which legitimately cost a lot. So when a large amount
    is the ONLY thing unusual — same known device, home city, no burst, normal
    hours — we treat it as a life event and cap the score at the top of the
    medium band. It still reaches a human for verification; it just never gets
    auto-blocked.

    A thief who has stolen a card almost always trips something else as well:
    an unrecognised device, a strange city, a 3am timestamp. That's precisely
    what this requires to be absent.
    """
    if merchant_category(txn.get("merchant", "")) != "big_ticket":
        return None
    by_name = {s["signal"]: s for s in rule_result["signals"]}
    for name in CORROBORATING:
        if by_name.get(name, {}).get("intensity", 0.0) >= 0.25:
            return None
    return (
        f"Large amount at {txn.get('merchant')}, but nothing else is unusual — "
        "known device, usual location, normal hours, no rapid repeats. "
        "Treated as a life event: held for verification rather than blocked."
    )

# Fraud escalation, not averaging: if EITHER layer is confident the transaction
# is dangerous, the blended score should reflect that — averaging a loud signal
# against a quiet one just hides fraud. So the blend is dominated by whichever
# layer scored higher, with a small lift when both layers agree (the strongest
# real-world signal is rule + model concurrence).
DOMINANT_WEIGHT = 0.82
SUPPORT_WEIGHT = 0.18
AGREEMENT_BONUS = 8.0  # added when both layers independently clear "medium"


def score_transaction(
    txn: dict,
    profile: Optional[dict],
    recent_tx_times: Optional[List[str]] = None,
) -> dict:
    rule_result = rules.score(txn, profile, recent_tx_times or [])
    ml_result = ml.score(txn, profile, recent_tx_times or [])

    hi = max(rule_result["score"], ml_result["score"])
    lo = min(rule_result["score"], ml_result["score"])
    blended = DOMINANT_WEIGHT * hi + SUPPORT_WEIGHT * lo
    if rule_result["score"] >= 40.0 and ml_result["score"] >= 40.0:
        blended += AGREEMENT_BONUS
    blended = min(100.0, max(0.0, blended))

    mitigation = _life_event_mitigation(txn, rule_result)
    if mitigation and blended > MITIGATION_CAP:
        blended = MITIGATION_CAP

    blended = round(blended, 1)
    return {
        "rule_score": rule_result["score"],
        "ml_score": ml_result["score"],
        "risk_score": blended,
        "risk_level": risk_level(blended),
        "flags": rule_result["flags"],
        "rule_breakdown": rule_result["signals"],
        "ml_detail": ml_result["detail"],
        "mitigation": mitigation,
    }
