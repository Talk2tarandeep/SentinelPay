"""Blockchain wallet analysis — real on-chain data via Etherscan.

Pipeline:  wallet address -> transaction history -> transfer graph -> risk score

If `ETHERSCAN_API_KEY` is set we pull the address's real normal-transaction
history from Etherscan. If it is NOT set, we fall back to a small, clearly
labelled **demo** dataset so the feature is still explorable — the response
always carries `data_source` ("etherscan" | "demo") and the UI shows a banner.

Wallet-level risk signals (adapted from the fiat rules for wallet-to-wallet
transfers):

    flagged_interaction  -- counterparty on our known-bad list (illustrative)
    fan_out              -- funds sprayed to many fresh addresses (mixer-like)
    fan_in               -- funds gathered from many addresses (collector)
    sudden_large_xfer    -- a transfer far above the wallet's median
    burst                -- many transfers inside a short window
"""
from __future__ import annotations

import hashlib
import time
from datetime import datetime, timezone
from typing import Dict, List, Optional, Tuple

import httpx

from .config import (ETHERSCAN_API_KEY, ETHERSCAN_BASE, ETHERSCAN_CHAIN_ID,
                     FLAGGED_ADDRESSES)

WEI = 10 ** 18


# --- fetching -------------------------------------------------------------- -- -

async def _fetch_etherscan(address: str) -> List[dict]:
    params = {
        "chainid": ETHERSCAN_CHAIN_ID,  # required by the V2 endpoint
        "module": "account",
        "action": "txlist",
        "address": address,
        "startblock": "0",
        "endblock": "99999999",
        "page": "1",
        "offset": "200",
        "sort": "desc",
        "apikey": ETHERSCAN_API_KEY,
    }
    async with httpx.AsyncClient(timeout=20.0) as client:
        resp = await client.get(ETHERSCAN_BASE, params=params)
        resp.raise_for_status()
        body = resp.json()
    if str(body.get("status")) == "1" and isinstance(body.get("result"), list):
        return body["result"]
    # status "0" with an empty result just means no transactions
    if isinstance(body.get("result"), list):
        return body["result"]
    raise RuntimeError(f"Etherscan error: {body.get('message')} / {body.get('result')}")


def _demo_txs(address: str) -> List[dict]:
    """Deterministic, clearly-labelled sample data (NOT real on-chain data)."""
    addr = address.lower()
    seed = int(hashlib.sha1(addr.encode()).hexdigest(), 16)
    rng = _LcgRng(seed)
    now = int(time.time())

    def mk_addr(tag: int) -> str:
        return "0x" + hashlib.sha1(f"{addr}:{tag}".encode()).hexdigest()[:40]

    counterparties = [mk_addr(i) for i in range(9)]
    # slot one known-bad address in
    flagged = sorted(FLAGGED_ADDRESSES)[0] if FLAGGED_ADDRESSES else mk_addr(99)
    counterparties[3] = flagged

    txs: List[dict] = []
    block = 19_000_000

    # a handful of ordinary inbound/outbound transfers
    for i in range(14):
        block += rng.randint(1, 40)
        inbound = rng.random() < 0.5
        cp = counterparties[rng.randint(0, len(counterparties) - 1)]
        val_eth = round(0.05 + rng.random() * 2.5, 4)
        txs.append(_demo_row(address, cp, inbound, val_eth, now - (14 - i) * 86400, block))

    # a sudden large outbound transfer
    block += rng.randint(1, 10)
    txs.append(_demo_row(address, counterparties[6], False, 42.0, now - 3 * 86400, block))

    # mixer-like fan-out burst: 6 outbound to fresh addresses within minutes
    burst_block = block + 3
    for i in range(6):
        txs.append(_demo_row(address, mk_addr(200 + i), False, 6.9, now - 2 * 86400 + i * 90, burst_block + i))

    # an interaction with the flagged address
    txs.append(_demo_row(address, flagged, False, 8.5, now - 86400, burst_block + 20))

    txs.sort(key=lambda t: int(t["timeStamp"]), reverse=True)
    return txs


def _demo_row(owner: str, cp: str, inbound: bool, val_eth: float, ts: int, block: int) -> dict:
    return {
        "hash": "0x" + hashlib.sha1(f"{owner}{cp}{ts}{block}".encode()).hexdigest(),
        "from": cp if inbound else owner.lower(),
        "to": owner.lower() if inbound else cp,
        "value": str(int(val_eth * WEI)),
        "timeStamp": str(ts),
        "blockNumber": str(block),
        "isError": "0",
        "gasUsed": "21000",
    }


class _LcgRng:
    """Tiny deterministic RNG so demo data is stable per address without numpy."""

    def __init__(self, seed: int) -> None:
        self._s = seed & 0xFFFFFFFF

    def _next(self) -> int:
        self._s = (1103515245 * self._s + 12345) & 0x7FFFFFFF
        return self._s

    def random(self) -> float:
        return self._next() / 0x7FFFFFFF

    def randint(self, a: int, b: int) -> int:
        return a + int(self.random() * (b - a + 1))


# --- graph + scoring ---------------------------------------------------- ----- -

def _to_eth(wei_str: str) -> float:
    try:
        return int(wei_str) / WEI
    except (TypeError, ValueError):
        return 0.0


def build_wallet_graph(address: str, txs: List[dict]) -> dict:
    center = address.lower()
    nodes: Dict[str, dict] = {}
    edges: Dict[Tuple[str, str], dict] = {}

    def node(addr: str) -> dict:
        a = addr.lower()
        if a not in nodes:
            nodes[a] = {
                "id": a,
                "label": a[:6] + "…" + a[-4:],
                "kind": "wallet" if a == center else "counterparty",
                "value": 0.0,
                "suspicious": a in FLAGGED_ADDRESSES,
                "meta": {"is_flagged_address": a in FLAGGED_ADDRESSES, "tx_count": 0},
            }
        return nodes[a]

    node(center)["kind"] = "wallet"
    for tx in txs:
        frm, to = (tx.get("from") or "").lower(), (tx.get("to") or "").lower()
        if not frm or not to:
            continue
        val = _to_eth(tx.get("value", "0"))
        s, d = node(frm), node(to)
        s["value"] += val
        d["value"] += val
        s["meta"]["tx_count"] += 1
        d["meta"]["tx_count"] += 1
        susp = frm in FLAGGED_ADDRESSES or to in FLAGGED_ADDRESSES
        key = (frm, to)
        e = edges.get(key)
        if e is None:
            e = edges[key] = {
                "source": frm, "target": to, "value": 0.0, "count": 0,
                "suspicious": susp, "meta": {"total_eth": 0.0},
            }
        e["value"] += val
        e["count"] += 1
        e["meta"]["total_eth"] = round(e["meta"]["total_eth"] + val, 4)
        if susp:
            e["suspicious"] = True

    for n in nodes.values():
        n["value"] = round(n["value"], 4)

    return {"nodes": list(nodes.values()), "edges": list(edges.values())}


def score_wallet(address: str, txs: List[dict]) -> dict:
    center = address.lower()
    out = [t for t in txs if (t.get("from") or "").lower() == center]
    inc = [t for t in txs if (t.get("to") or "").lower() == center]
    out_vals = sorted(_to_eth(t.get("value", "0")) for t in out)
    counterparties_out = {(t.get("to") or "").lower() for t in out}
    counterparties_in = {(t.get("from") or "").lower() for t in inc}

    signals: List[dict] = []

    def add(name: str, intensity: float, weight: float, detail: str) -> None:
        intensity = max(0.0, min(1.0, intensity))
        signals.append({
            "signal": name, "weight": weight, "intensity": round(intensity, 3),
            "contribution": round(intensity * weight, 1), "detail": detail,
        })

    # flagged interaction (dominant signal)
    flagged_hits = [
        t for t in txs
        if (t.get("from") or "").lower() in FLAGGED_ADDRESSES
        or (t.get("to") or "").lower() in FLAGGED_ADDRESSES
    ]
    add("flagged_interaction", 1.0 if flagged_hits else 0.0, 35.0,
        f"{len(flagged_hits)} transfer(s) touching a known-bad address"
        if flagged_hits else "no interaction with flagged addresses")

    # fan-out (mixer-like): many distinct recipients relative to outbound count
    fo = (len(counterparties_out) / len(out)) if out else 0.0
    add("fan_out", (fo if len(counterparties_out) >= 5 else 0.0), 20.0,
        f"{len(counterparties_out)} distinct recipients over {len(out)} outbound tx")

    # fan-in (collector)
    fi = (len(counterparties_in) / len(inc)) if inc else 0.0
    add("fan_in", (fi if len(counterparties_in) >= 5 else 0.0), 10.0,
        f"{len(counterparties_in)} distinct senders over {len(inc)} inbound tx")

    # Sudden large transfer, measured against the wallet's own typical outbound.
    #
    # Most on-chain activity is contract calls carrying zero ETH, so the median
    # outbound value is frequently exactly 0 and a naive ratio explodes into
    # meaningless numbers like "3,059,895,089x median". Compare against the
    # median of the NON-ZERO transfers instead, and fall back to an absolute
    # judgement when a wallet has never made a meaningful value transfer.
    nonzero = [v for v in out_vals if v > 1e-9]
    if len(nonzero) >= 4:
        med = nonzero[len(nonzero) // 2]
        largest = nonzero[-1]
        ratio = largest / med
        add("sudden_large_xfer", (ratio - 3.0) / 12.0, 20.0,
            f"largest outbound {largest:.4g} ETH = {ratio:.1f}x this wallet's "
            f"median transfer of {med:.4g} ETH")
    elif nonzero:
        largest = nonzero[-1]
        # no baseline to compare against — judge the size alone (10 ETH -> 1.0)
        add("sudden_large_xfer", largest / 10.0, 20.0,
            f"largest outbound {largest:.4g} ETH, too few value transfers "
            f"({len(nonzero)}) to establish a baseline")
    else:
        add("sudden_large_xfer", 0.0, 20.0,
            "no non-zero outbound transfers — contract calls only")

    # burst: >=5 transfers within any 15-minute window
    ts = sorted(int(t.get("timeStamp", 0)) for t in txs)
    burst = 0
    for i in range(len(ts)):
        j = i
        while j < len(ts) and ts[j] - ts[i] <= 900:
            j += 1
        burst = max(burst, j - i)
    add("burst", (burst - 3) / 7.0 if burst >= 4 else 0.0, 15.0,
        f"max {burst} transfers within a 15-minute window")

    total = min(100.0, sum(s["contribution"] for s in signals))
    signals.sort(key=lambda s: s["contribution"], reverse=True)
    flags = [s["detail"] for s in signals if s["intensity"] >= 0.4]
    return {"wallet_score": round(total, 1), "signals": signals, "flags": flags}


# --- orchestrator ------------------------------------------------------ ------ -

async def analyze_wallet(address: str) -> dict:
    address = address.strip()
    is_valid = address.startswith("0x") and len(address) == 42
    if not is_valid:
        return {"error": "not a valid 0x… Ethereum address", "address": address}

    data_source = "demo"
    note = ("No ETHERSCAN_API_KEY configured — showing clearly-labelled DEMO data, "
            "not real on-chain activity. Set the key in backend/.env for live data.")
    txs: List[dict] = []
    if ETHERSCAN_API_KEY:
        try:
            txs = await _fetch_etherscan(address)
            data_source = "etherscan"
            note = "Live on-chain data from Etherscan (normal transactions, most recent 200)."
        except Exception as exc:  # network / rate-limit / bad key -> fall back
            txs = _demo_txs(address)
            note = f"Etherscan request failed ({exc}); showing DEMO data instead."
    else:
        txs = _demo_txs(address)

    norm: List[dict] = []
    for t in txs:
        norm.append({
            "hash": t.get("hash"),
            "from": (t.get("from") or "").lower(),
            "to": (t.get("to") or "").lower(),
            "value_eth": round(_to_eth(t.get("value", "0")), 6),
            "timestamp": datetime.fromtimestamp(
                int(t.get("timeStamp", 0)), tz=timezone.utc
            ).isoformat(),
            "block": t.get("blockNumber"),
            "direction": "out" if (t.get("from") or "").lower() == address.lower() else "in",
            "counterparty_flagged": (
                (t.get("from") or "").lower() in FLAGGED_ADDRESSES
                or (t.get("to") or "").lower() in FLAGGED_ADDRESSES
            ),
        })

    graph = build_wallet_graph(address, txs)
    risk = score_wallet(address, txs)

    inflow = round(sum(t["value_eth"] for t in norm if t["direction"] == "in"), 4)
    outflow = round(sum(t["value_eth"] for t in norm if t["direction"] == "out"), 4)

    return {
        "address": address,
        "data_source": data_source,
        "note": note,
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "summary": {
            "tx_count": len(norm),
            "inflow_eth": inflow,
            "outflow_eth": outflow,
            "distinct_counterparties": len(
                {n["id"] for n in graph["nodes"]} - {address.lower()}
            ),
            "flagged_touch": any(t["counterparty_flagged"] for t in norm),
        },
        "risk": risk,
        "graph": graph,
        "transactions": norm,
    }
