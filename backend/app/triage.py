"""Suggested dispositions.

The system recommends; a human decides. That split is the whole design: a score
is evidence, not a verdict, and the four actions differ enormously in what they
cost when they are wrong.

    approve   let it settle. Wrong -> the money is gone.
    verify    ask the customer to confirm. Wrong -> fifteen seconds of their time.
    block     decline and freeze the card. Wrong -> a furious customer, possibly
              stranded mid-purchase.
    escalate  hand to an investigator. Wrong -> analyst time, nothing worse.

Because those costs are so lopsided, `verify` is the correct default across most
of the uncertain middle. It is the only action whose failure mode is trivial.
"""
from __future__ import annotations

from typing import Dict, Optional

from .config import RISK_HIGH, RISK_MED

SUGGESTIONS = {
    "approve": "Let it through — nothing here departs from this customer's normal behaviour.",
    "verify": "Send a step-up confirmation. Cheap if wrong, decisive if right.",
    "block": "Decline and freeze. Multiple independent signals agree this is not the cardholder.",
    "escalate": "Hand to an investigator — the pattern spans more than this one transaction.",
}


def suggest(
    risk_score: float,
    flags: Optional[list] = None,
    mitigation: Optional[str] = None,
    velocity_fired: bool = False,
) -> Dict[str, str]:
    """Recommend a disposition, with the reason spelled out."""
    flags = flags or []
    score = float(risk_score or 0.0)

    if mitigation:
        return {
            "decision": "verify",
            "reason": "Large amount, but every other signal is normal. A confirmation "
                      "prompt resolves this in seconds without blocking a legitimate "
                      "purchase.",
        }

    if velocity_fired and score >= RISK_HIGH:
        return {
            "decision": "escalate",
            "reason": "A burst pattern implicates the account, not just this charge — "
                      "an investigator should review the whole session.",
        }

    if score >= 85:
        return {
            "decision": "block",
            "reason": f"{len(flags)} independent signals agree. At this score the "
                      "expected loss from approving far exceeds the cost of a "
                      "wrongly declined transaction.",
        }

    if score >= RISK_HIGH:
        return {
            "decision": "verify",
            "reason": "High risk, but not so overwhelming that declining outright is "
                      "justified. Ask the customer.",
        }

    if score >= RISK_MED:
        return {
            "decision": "verify",
            "reason": "The uncertain middle — exactly where a human confirmation is "
                      "worth more than a machine guess.",
        }

    return {
        "decision": "approve",
        "reason": "Consistent with this customer's established pattern.",
    }
