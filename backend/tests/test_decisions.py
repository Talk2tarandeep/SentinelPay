"""The verdict workflow: dispositions, the audit trail, and the review queue."""
import pytest
from fastapi.testclient import TestClient

from app import db
from app.main import app
from app.triage import suggest


@pytest.fixture(scope="module")
def client():
    return TestClient(app)


@pytest.fixture
def pending_tx(client, seeded):
    """A transaction sitting in the queue, reset to undecided for each test."""
    tx = client.get("/api/queue?status=pending&limit=1").json()["items"][0]
    yield tx
    with db.get_conn() as conn:
        conn.execute("DELETE FROM decisions WHERE transaction_id = ?", (tx["transaction_id"],))
        conn.execute(
            "UPDATE transactions SET decision = NULL, decided_at = NULL, decided_by = NULL "
            "WHERE transaction_id = ?",
            (tx["transaction_id"],),
        )


# ------------------------------------------------------------- suggestions ---

def test_clean_transaction_is_approved():
    assert suggest(12.0)["decision"] == "approve"


def test_uncertain_middle_defaults_to_verify():
    """The band where the machine is least sure is where a human is worth most."""
    assert suggest(45.0)["decision"] == "verify"
    assert suggest(69.0)["decision"] == "verify"


def test_overwhelming_evidence_blocks():
    assert suggest(95.0, ["a", "b", "c"])["decision"] == "block"


def test_life_event_is_verified_never_blocked():
    """The car-purchase case: high score, but the only oddity is the amount."""
    s = suggest(100.0, ["Amount far above user's normal spend"], mitigation="capped")
    assert s["decision"] == "verify"
    assert "confirmation" in s["reason"].lower()


def test_velocity_escalates_because_it_implicates_the_account():
    s = suggest(90.0, ["High transaction velocity (rapid repeats)"], velocity_fired=True)
    assert s["decision"] == "escalate"


def test_every_suggestion_carries_a_reason():
    for score in (10, 45, 72, 99):
        s = suggest(float(score))
        assert s["decision"] in db.DECISIONS
        assert len(s["reason"]) > 20


# ---------------------------------------------------------------- recording --

def test_decision_round_trip(client, pending_tx):
    tx_id = pending_tx["transaction_id"]
    r = client.post(
        f"/api/transactions/{tx_id}/decision",
        json={"decision": "block", "note": "Unknown device, odd hour."},
    )
    assert r.status_code == 200
    assert r.json()["decision"] == "block"

    detail = client.get(f"/api/transactions/{tx_id}/risk").json()
    assert detail["decision"] == "block"
    assert detail["decision_history"][0]["note"] == "Unknown device, odd hour."


def test_decisions_append_rather_than_overwrite(client, pending_tx):
    """A changed mind must stay visible — that is the point of an audit trail."""
    tx_id = pending_tx["transaction_id"]
    client.post(f"/api/transactions/{tx_id}/decision", json={"decision": "block"})
    client.post(
        f"/api/transactions/{tx_id}/decision",
        json={"decision": "approve", "note": "Customer confirmed by phone."},
    )

    history = client.get(f"/api/transactions/{tx_id}/decisions").json()["history"]
    assert len(history) == 2
    assert history[0]["decision"] == "approve"   # newest first
    assert history[1]["decision"] == "block"
    # the transaction carries the latest verdict
    assert db.get_transaction(tx_id)["decision"] == "approve"


def test_decision_captures_the_score_at_the_time(client, pending_tx):
    tx_id = pending_tx["transaction_id"]
    client.post(f"/api/transactions/{tx_id}/decision", json={"decision": "verify"})
    history = db.decision_history(tx_id)
    assert history[0]["risk_score_at_decision"] == pytest.approx(pending_tx["risk_score"])


def test_unknown_decision_is_rejected(client, pending_tx):
    r = client.post(
        f"/api/transactions/{pending_tx['transaction_id']}/decision",
        json={"decision": "shrug"},
    )
    assert r.status_code == 422


def test_deciding_a_missing_transaction_is_404(client, seeded):
    r = client.post("/api/transactions/tx_nope/decision", json={"decision": "block"})
    assert r.status_code == 404


def test_record_decision_rejects_bad_values_at_the_db_layer(seeded):
    tx_id = db.review_queue(limit=1)["items"][0]["transaction_id"]
    with pytest.raises(ValueError):
        db.record_decision(tx_id, "definitely-not-a-decision")


# -------------------------------------------------------------------- queue --

def test_queue_holds_only_scored_undecided_work(client, seeded):
    page = client.get("/api/queue?status=pending&limit=100").json()
    for t in page["items"]:
        assert t["risk_score"] >= db.QUEUE_FLOOR
        assert t["decision"] is None


def test_queue_is_ordered_hardest_first(client, seeded):
    items = client.get("/api/queue?status=pending&limit=50").json()["items"]
    scores = [t["risk_score"] for t in items]
    assert scores == sorted(scores, reverse=True)


def test_deciding_removes_the_case_from_the_queue(client, pending_tx):
    tx_id = pending_tx["transaction_id"]
    before = client.get("/api/queue?status=pending&limit=200").json()
    assert tx_id in {t["transaction_id"] for t in before["items"]}

    client.post(f"/api/transactions/{tx_id}/decision", json={"decision": "approve"})

    after = client.get("/api/queue?status=pending&limit=200").json()
    assert tx_id not in {t["transaction_id"] for t in after["items"]}
    decided = client.get("/api/queue?status=decided&limit=200").json()
    assert tx_id in {t["transaction_id"] for t in decided["items"]}


def test_queue_stats_are_consistent(client, pending_tx):
    tx_id = pending_tx["transaction_id"]
    before = client.get("/api/queue/stats").json()
    client.post(f"/api/transactions/{tx_id}/decision", json={"decision": "escalate"})
    after = client.get("/api/queue/stats").json()

    assert after["pending"] == before["pending"] - 1
    assert after["decided"]["escalate"]["count"] == (
        before["decided"].get("escalate", {}).get("count", 0) + 1
    )
    assert after["recent_decisions"][0]["transaction_id"] == tx_id


def test_queue_can_be_filtered_by_risk_level(client, seeded):
    items = client.get("/api/queue?status=pending&risk_level=high&limit=50").json()["items"]
    assert all(t["risk_level"] == "high" for t in items)


def test_risk_endpoint_offers_a_suggestion(client, seeded):
    tx_id = client.get("/api/queue?limit=1").json()["items"][0]["transaction_id"]
    body = client.get(f"/api/transactions/{tx_id}/risk").json()
    assert body["suggested"]["decision"] in db.DECISIONS
    assert body["suggested"]["reason"]
