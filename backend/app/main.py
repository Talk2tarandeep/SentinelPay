"""SentinelPay FastAPI application.

Run (from backend/, venv active):
    uvicorn app.main:app --reload --port 8000

On first boot it self-seeds the database and trains the model if needed, then
starts the live transaction stream that feeds the /ws/alerts WebSocket.
"""
from __future__ import annotations

import asyncio
from contextlib import asynccontextmanager
from typing import Optional

from fastapi import FastAPI, HTTPException, Query, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

from . import __version__, db
from .alerts import manager, recent_alerts, stream_loop
from .blockchain import analyze_wallet
from .config import ETHERSCAN_API_KEY, RISK_HIGH, RISK_MED, STREAM_INTERVAL_SEC
from .evaluation import sweep
from .graph import build_transaction_graph
from .scoring import ml, score_transaction
from .triage import suggest
from .seed import run_seed

_stop = asyncio.Event()
_stream_task: Optional[asyncio.Task] = None


@asynccontextmanager
async def lifespan(app: FastAPI):
    db.init_db()
    if not db.is_seeded():
        print("[startup] database empty — running seed pipeline (first boot)…")
        await asyncio.get_event_loop().run_in_executor(None, run_seed)
    ml.load()
    global _stream_task
    _stop.clear()
    _stream_task = asyncio.create_task(stream_loop(_stop))
    print("[startup] SentinelPay ready. Live stream every "
          f"{STREAM_INTERVAL_SEC}s. Docs at /docs")
    try:
        yield
    finally:
        _stop.set()
        if _stream_task:
            await asyncio.wait_for(_stream_task, timeout=5.0)


app = FastAPI(
    title="SentinelPay API",
    version=__version__,
    description="Rule-based + ML fraud detection for fiat transactions and "
                "on-chain wallets, with a real-time alert stream.",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


# --- meta ----------------------------------------------------------------- -- -

@app.get("/")
def root():
    return {"service": "SentinelPay", "version": __version__, "docs": "/docs"}


@app.get("/api/health")
def health():
    return {"status": "ok", "seeded": db.is_seeded(), "model_ready": ml.is_ready()}


@app.get("/api/meta")
def meta():
    bundle = ml.load()
    return {
        "version": __version__,
        "thresholds": {"medium": RISK_MED, "high": RISK_HIGH},
        "risk_bands": {"low": "< 40 (green)", "medium": "40-70 (yellow)", "high": "> 70 (red)"},
        "blend": {"dominant_weight": 0.82, "support_weight": 0.18, "agreement_bonus": 8.0},
        "model": {
            "ready": bundle is not None,
            "trained_at": bundle.get("trained_at") if bundle else None,
            "n_samples": bundle.get("n_samples") if bundle else None,
            "features": bundle.get("feature_names") if bundle else [],
        },
        "stream_interval_sec": STREAM_INTERVAL_SEC,
        "etherscan_configured": bool(ETHERSCAN_API_KEY),
    }


# --- transactions ------------------------------------------------------- ----- -

@app.get("/api/transactions")
def list_transactions(
    user_id: Optional[str] = None,
    risk_level: Optional[str] = Query(None, pattern="^(low|medium|high)$"),
    min_score: Optional[float] = Query(None, ge=0, le=100),
    merchant: Optional[str] = None,
    location: Optional[str] = None,
    search: Optional[str] = None,
    sort: str = Query("timestamp"),
    order: str = Query("desc", pattern="^(asc|desc)$"),
    limit: int = Query(100, ge=1, le=1000),
    offset: int = Query(0, ge=0),
):
    return db.query_transactions(
        user_id=user_id, risk_level=risk_level, min_score=min_score,
        merchant=merchant, location=location, search=search,
        sort=sort, order=order, limit=limit, offset=offset,
    )


@app.get("/api/transactions/{tx_id}")
def transaction_detail(tx_id: str):
    tx = db.get_transaction(tx_id)
    if not tx:
        raise HTTPException(404, "transaction not found")
    tx["profile"] = db.get_profile(tx["user_id"])
    return tx


@app.get("/api/transactions/{tx_id}/risk")
def transaction_risk(tx_id: str):
    tx = db.get_transaction(tx_id)
    if not tx:
        raise HTTPException(404, "transaction not found")
    profile = db.get_profile(tx["user_id"])
    recent = db.recent_user_tx_times(tx["user_id"], tx["timestamp"])
    scored = score_transaction(tx, profile, recent)
    return {
        "transaction_id": tx_id,
        # the user's baseline travels with the score so the UI can render
        # "flagged transaction vs this user's normal" without a second request
        "transaction": {**tx, "profile": profile},
        "rule_score": scored["rule_score"],
        "ml_score": scored["ml_score"],
        "risk_score": scored["risk_score"],
        "risk_level": scored["risk_level"],
        "flags": scored["flags"],
        "rule_breakdown": scored["rule_breakdown"],
        "ml_detail": scored["ml_detail"],
        "mitigation": scored.get("mitigation"),
        "suggested": suggest(
            scored["risk_score"],
            scored["flags"],
            scored.get("mitigation"),
            velocity_fired=any(
                s["signal"] == "velocity" and s["intensity"] >= 0.4
                for s in scored["rule_breakdown"]
            ),
        ),
        "decision": tx.get("decision"),
        "decision_history": db.decision_history(tx_id),
        "blend": {"dominant_weight": 0.82, "support_weight": 0.18, "agreement_bonus": 8.0},
    }


# --- review queue / decisions ------------------------------------------- ----- -

class DecisionIn(BaseModel):
    decision: str = Field(..., pattern="^(approve|verify|block|escalate)$")
    note: Optional[str] = Field(None, max_length=2000)
    decided_by: str = Field("analyst", max_length=80)


@app.get("/api/queue")
def queue(
    status: str = Query("pending", pattern="^(pending|decided|all)$"),
    risk_level: Optional[str] = Query(None, pattern="^(low|medium|high)$"),
    limit: int = Query(50, ge=1, le=200),
    offset: int = Query(0, ge=0),
):
    """The analyst work queue — scored transactions awaiting a human verdict."""
    return db.review_queue(status=status, risk_level=risk_level, limit=limit, offset=offset)


@app.get("/api/queue/stats")
def queue_summary():
    return db.queue_stats()


@app.post("/api/transactions/{tx_id}/decision")
def decide(tx_id: str, body: DecisionIn):
    try:
        return db.record_decision(tx_id, body.decision, body.note, body.decided_by)
    except KeyError:
        raise HTTPException(404, "transaction not found")
    except ValueError as exc:
        raise HTTPException(422, str(exc))


@app.get("/api/transactions/{tx_id}/decisions")
def decisions(tx_id: str):
    if not db.get_transaction(tx_id):
        raise HTTPException(404, "transaction not found")
    return {"transaction_id": tx_id, "history": db.decision_history(tx_id)}


# --- users -------------------------------------------------------------- ----- -

@app.get("/api/users")
def list_users():
    return {"users": db.user_summaries()}


@app.get("/api/users/{user_id}")
def user_detail(user_id: str):
    profile = db.get_profile(user_id)
    txns = db.get_user_transactions(user_id)
    if not profile and not txns:
        raise HTTPException(404, "user not found")
    return {
        "profile": profile,
        "transactions": txns,
        "flagged": [t for t in txns if t.get("risk_level") == "high"],
    }


# --- alerts / stats / graph ------------------------------------------- ------- -

@app.get("/api/alerts")
def alerts(limit: int = Query(50, ge=1, le=200)):
    live = recent_alerts()
    if live:
        return {"alerts": live[:limit], "source": "stream"}
    page = db.query_transactions(risk_level="high", sort="risk_score", order="desc", limit=limit)
    return {
        "alerts": [
            {"transaction": t, "reason": t["flags"], "created_at": t["timestamp"]}
            for t in page["items"]
        ],
        "source": "database",
    }


@app.get("/api/stats")
def stats():
    return db.stats_summary()


@app.get("/api/evaluation")
def evaluation(step: int = Query(1, ge=1, le=10)):
    """Precision/recall/F1 and the confusion matrix at every threshold."""
    return sweep(step=step)


@app.get("/api/graph")
def graph(
    user_id: Optional[str] = None,
    min_score: float = Query(0, ge=0, le=100),
    limit: int = Query(400, ge=10, le=3000),
):
    # Ordering follows intent. Asking for a risk floor means "show me the risky
    # subgraph", so rank by score. Asking for everything and then ranking by
    # score would still hand back only the top `limit` riskiest rows — the graph
    # would come out uniformly red and the filter would appear to do nothing —
    # so an unfiltered request returns recent activity instead, where flagged
    # flows stand out against normal ones.
    page = db.query_transactions(
        user_id=user_id,
        min_score=min_score or None,
        sort="risk_score" if min_score else "timestamp",
        order="desc",
        limit=limit,
    )
    totals = {u["user_id"]: u for u in db.user_summaries()}
    return build_transaction_graph(
        page["items"], high_threshold=RISK_HIGH, user_totals=totals
    )


# --- blockchain --------------------------------------------------------- ----- -

@app.get("/api/wallet/{address}")
async def wallet(address: str):
    result = await analyze_wallet(address)
    if "error" in result:
        raise HTTPException(400, result["error"])
    return result


# --- websocket -------------------------------------------------------- ------- -

@app.websocket("/ws/alerts")
async def ws_alerts(ws: WebSocket):
    await manager.connect(ws)
    try:
        await ws.send_json({"type": "hello", "data": {"message": "connected to SentinelPay stream"}})
        while True:
            # we don't expect client messages; this keeps the socket open
            await ws.receive_text()
    except WebSocketDisconnect:
        await manager.disconnect(ws)
    except Exception:
        await manager.disconnect(ws)
