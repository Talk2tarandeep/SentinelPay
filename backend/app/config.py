"""Central configuration and filesystem paths.

Environment variables (all optional) are read from a `.env` file in the
`backend/` directory if present. See `.env.example`.
"""
from __future__ import annotations

import os
from pathlib import Path

from dotenv import load_dotenv

BACKEND_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = BACKEND_DIR / "data"
DATA_DIR.mkdir(exist_ok=True)

load_dotenv(BACKEND_DIR / ".env")

# --- Database / model artifacts ------------------------------------------------
DB_PATH = Path(os.getenv("SENTINELPAY_DB", DATA_DIR / "sentinelpay.db"))
MODEL_PATH = Path(os.getenv("SENTINELPAY_MODEL", DATA_DIR / "model.pkl"))

# --- Synthetic data generation ----------------------------------------------- -
N_TRANSACTIONS = int(os.getenv("SENTINELPAY_N_TX", "5000"))
N_USERS = int(os.getenv("SENTINELPAY_N_USERS", "60"))
FRAUD_RATE = float(os.getenv("SENTINELPAY_FRAUD_RATE", "0.08"))
RANDOM_SEED = int(os.getenv("SENTINELPAY_SEED", "42"))

# --- Risk thresholds (shared by API + frontend semantics) --------------------
RISK_MED = 40.0   # >= MED and < HIGH  -> "medium" (yellow)
RISK_HIGH = 70.0  # >= HIGH            -> "high"   (red)

# --- Live alert stream ------------------------------------------------------- -
STREAM_INTERVAL_SEC = float(os.getenv("SENTINELPAY_STREAM_INTERVAL", "6.0"))
# Deliberately higher than the 8% baked into the historical data: the point of
# the live stream is to demo the alert path, so alerts need to actually fire
# while someone is watching the dashboard.
STREAM_FRAUD_RATE = float(os.getenv("SENTINELPAY_STREAM_FRAUD_RATE", "0.30"))

# --- Blockchain --------------------------------------------------------------- -
ETHERSCAN_API_KEY = os.getenv("ETHERSCAN_API_KEY", "").strip()
# V2 multichain endpoint. The old https://api.etherscan.io/api (V1) is retired
# and now answers "NOTOK / deprecated V1 endpoint" for every request. V2 takes
# the same module/action parameters plus a required `chainid` (1 = mainnet).
ETHERSCAN_BASE = os.getenv("ETHERSCAN_BASE", "https://api.etherscan.io/v2/api")
ETHERSCAN_CHAIN_ID = os.getenv("ETHERSCAN_CHAIN_ID", "1")
# Illustrative only — a tiny set of addresses we treat as "known bad" for the
# demo. In a real system this would be a threat-intel feed (e.g. OFAC SDN list).
FLAGGED_ADDRESSES = {
    a.lower()
    for a in os.getenv(
        "SENTINELPAY_FLAGGED_ADDRESSES",
        # Tornado Cash router + a couple of well-known sanctioned addresses.
        "0x8589427373d6d84e98730d7795d8f6f8731fda16,"
        "0x722122df12d4e14e13ac3b6895a86e84145b6967,"
        "0xdd4c48c0b24039969fc16d1cdf626eab821d3384",
    ).split(",")
    if a.strip()
}


def risk_level(score: float) -> str:
    """Map a 0-100 risk score to a traffic-light band."""
    if score >= RISK_HIGH:
        return "high"
    if score >= RISK_MED:
        return "medium"
    return "low"
