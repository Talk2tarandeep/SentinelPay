"""Money-flow graph builder for the synthetic (fiat) transactions.

Nodes are accounts: real users (`U###`) plus merchants / counterparties.
Peer-to-peer style merchants (wire, PayPal, Western Union) are resolved to a
deterministic *recipient user* so the graph shows user->user money movement;
everything else flows user->merchant.

An edge is `suspicious` if it carries at least one high-risk transaction; a
node is `suspicious` if it touches any high-risk flow.
"""
from __future__ import annotations

import hashlib
from datetime import datetime, timezone
from typing import Dict, List, Optional

P2P_MERCHANTS = {"PayPal Transfer", "Wire Transfer", "Western Union"}


def _recipient_user(tx: dict, user_ids: List[str]) -> str:
    h = int(hashlib.sha1(tx["transaction_id"].encode()).hexdigest(), 16)
    cand = user_ids[h % len(user_ids)]
    if cand == tx["user_id"]:
        cand = user_ids[(h + 1) % len(user_ids)]
    return cand


def build_transaction_graph(
    transactions: List[dict],
    high_threshold: float = 70.0,
    user_totals: Optional[Dict[str, dict]] = None,
) -> dict:
    """Build the money-flow graph.

    `user_totals` maps user_id -> {"tx_count", "flagged_count"} over that user's
    FULL history. It matters: the caller usually passes a risk-filtered slice of
    transactions, so a node's high-risk share *within the slice* is meaningless
    (filter to >=70 and every node is 100% high-risk). Account-level suspicion is
    judged against the user's whole history instead; only edges — which describe
    one specific flow — are judged from the transactions in hand.
    """
    user_ids = sorted({t["user_id"] for t in transactions}) or ["U000"]
    nodes: Dict[str, dict] = {}
    edges: Dict[tuple, dict] = {}

    def touch_node(node_id: str, kind: str) -> dict:
        if node_id not in nodes:
            nodes[node_id] = {
                "id": node_id, "label": node_id, "kind": kind,
                "value": 0.0, "suspicious": False,
                "meta": {"tx_count": 0, "high_risk_count": 0},
            }
        return nodes[node_id]

    for tx in transactions:
        src = tx["user_id"]
        if tx["merchant"] in P2P_MERCHANTS:
            dst, dst_kind = _recipient_user(tx, user_ids), "user"
        else:
            dst, dst_kind = f"merchant:{tx['merchant']}", "merchant"

        amount = float(tx["amount"])
        risk = float(tx.get("risk_score") or 0.0)
        is_high = risk >= high_threshold

        s_node = touch_node(src, "user")
        d_node = touch_node(dst, dst_kind)
        for n in (s_node, d_node):
            n["value"] += amount
            n["meta"]["tx_count"] += 1
            if is_high:
                n["meta"]["high_risk_count"] += 1

        key = (src, dst)
        e = edges.get(key)
        if e is None:
            e = edges[key] = {
                "source": src, "target": dst, "value": 0.0, "count": 0,
                "suspicious": False,
                "meta": {"max_risk": 0.0, "high_risk_count": 0},
            }
        e["value"] += amount
        e["count"] += 1
        e["meta"]["max_risk"] = max(e["meta"]["max_risk"], risk)
        if is_high:
            e["suspicious"] = True
            e["meta"]["high_risk_count"] += 1

    # An account is "suspicious" only when high-risk activity is a real share of
    # what it does, not merely present — with 60 users nearly everyone touches a
    # flagged transaction eventually, and a graph where every node is red says
    # nothing. Thresholds: at least 3 flagged, and at least 15% of its history.
    MIN_FLAGGED = 3
    MIN_SHARE = 0.15

    for n in nodes.values():
        n["value"] = round(n["value"], 2)
        n["label"] = n["id"].split("merchant:")[-1]

        if n["kind"] == "user" and user_totals and n["id"] in user_totals:
            tot = user_totals[n["id"]]
            flagged = int(tot.get("flagged_count") or 0)
            total = max(1, int(tot.get("tx_count") or 0))
        else:
            flagged = n["meta"]["high_risk_count"]
            total = max(1, n["meta"]["tx_count"])

        share = flagged / total
        n["meta"]["lifetime_tx_count"] = total
        n["meta"]["lifetime_flagged"] = flagged
        n["meta"]["flagged_share"] = round(share, 3)
        n["suspicious"] = flagged >= MIN_FLAGGED and share >= MIN_SHARE
    for e in edges.values():
        e["value"] = round(e["value"], 2)
        e["meta"]["max_risk"] = round(e["meta"]["max_risk"], 1)

    return {
        "nodes": list(nodes.values()),
        "edges": list(edges.values()),
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "note": "Synthetic fiat transactions. P2P-style merchants are resolved "
                "to a deterministic recipient user to show account-to-account flow.",
    }
