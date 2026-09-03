"""API surface, driven through FastAPI's TestClient.

The lifespan handler is deliberately not run — it would start the live stream
and write to the database underneath the assertions. The `seeded` fixture
provides the data instead.
"""
import pytest
from fastapi.testclient import TestClient

from app.main import app


@pytest.fixture(scope="module")
def client():
    # no `with` block: skipping lifespan keeps the background stream out of the tests
    return TestClient(app)


def test_health(client, seeded):
    r = client.get("/api/health")
    assert r.status_code == 200
    assert r.json()["seeded"] is True


def test_meta_exposes_thresholds_and_model(client, seeded):
    body = client.get("/api/meta").json()
    assert body["thresholds"] == {"medium": 40.0, "high": 70.0}
    assert body["model"]["ready"] is True
    assert len(body["model"]["features"]) == 14
    assert body["etherscan_configured"] is False


# ---------------------------------------------------------- transactions ----

def test_list_transactions_paginates(client, seeded):
    body = client.get("/api/transactions?limit=10").json()
    assert len(body["items"]) == 10
    assert body["total"] > 10

    page2 = client.get("/api/transactions?limit=10&offset=10").json()
    assert {t["transaction_id"] for t in body["items"]} & {
        t["transaction_id"] for t in page2["items"]
    } == set()


def test_filter_by_risk_level(client, seeded):
    body = client.get("/api/transactions?risk_level=high&limit=50").json()
    assert all(t["risk_level"] == "high" for t in body["items"])
    assert all(t["risk_score"] >= 70 for t in body["items"])


def test_sorting_is_applied(client, seeded):
    body = client.get("/api/transactions?sort=amount&order=desc&limit=20").json()
    amounts = [t["amount"] for t in body["items"]]
    assert amounts == sorted(amounts, reverse=True)


def test_invalid_risk_level_is_rejected(client, seeded):
    assert client.get("/api/transactions?risk_level=banana").status_code == 422


def test_transaction_detail_and_risk_breakdown(client, seeded):
    tx_id = client.get("/api/transactions?limit=1").json()["items"][0]["transaction_id"]

    detail = client.get(f"/api/transactions/{tx_id}").json()
    assert detail["transaction_id"] == tx_id
    assert detail["profile"]["user_id"] == detail["user_id"]

    risk = client.get(f"/api/transactions/{tx_id}/risk").json()
    assert len(risk["rule_breakdown"]) == 5
    assert risk["ml_detail"]["status"] == "ok"
    assert 0 <= risk["risk_score"] <= 100
    # the blend is dominated by whichever engine scored higher
    assert risk["risk_score"] >= min(risk["rule_score"], risk["ml_score"])


def test_unknown_transaction_is_404(client, seeded):
    assert client.get("/api/transactions/tx_nope").status_code == 404
    assert client.get("/api/transactions/tx_nope/risk").status_code == 404


# ------------------------------------------------------------------ users ----

def test_users_list_and_detail(client, seeded):
    users = client.get("/api/users").json()["users"]
    assert users
    uid = users[0]["user_id"]

    detail = client.get(f"/api/users/{uid}").json()
    assert detail["profile"]["user_id"] == uid
    assert all(t["user_id"] == uid for t in detail["transactions"])
    assert all(t["risk_level"] == "high" for t in detail["flagged"])


def test_unknown_user_is_404(client, seeded):
    assert client.get("/api/users/U_NOBODY").status_code == 404


# --------------------------------------------------- stats / eval / graph ----

def test_stats_are_internally_consistent(client, seeded):
    s = client.get("/api/stats").json()
    assert s["total_transactions"] == sum(s["by_level"].values())
    assert s["flagged_count"] == s["by_level"].get("high", 0)
    assert s["flagged_volume"] <= s["total_volume"]
    assert sum(d["tx"] for d in s["trend"]) == s["total_transactions"]
    assert len(s["top_flagged"]) <= 10


def test_evaluation_endpoint(client, seeded):
    e = client.get("/api/evaluation?step=10").json()
    assert len(e["points"]) == 11
    assert e["current_threshold"] == 70.0
    assert 0 <= e["best_f1"]["f1"] <= 1


def test_graph_filter_changes_the_result(client, seeded):
    unfiltered = client.get("/api/graph?min_score=0&limit=200").json()
    high_only = client.get("/api/graph?min_score=70&limit=200").json()

    def share(g):
        return sum(1 for e in g["edges"] if e["suspicious"]) / max(1, len(g["edges"]))

    # filtering to high risk must concentrate the suspicious flows
    assert share(high_only) > share(unfiltered)


# --------------------------------------------------------------- wallet ----

def test_wallet_rejects_a_malformed_address(client, seeded):
    assert client.get("/api/wallet/not-an-address").status_code == 400


def test_wallet_demo_data_is_labelled_as_demo(client, seeded):
    """Without an API key the response must never claim to be real chain data."""
    body = client.get("/api/wallet/0xde0B295669a9FD93d5F28D9Ec85E40f4cb697BAe").json()
    assert body["data_source"] == "demo"
    assert "DEMO" in body["note"]
    assert body["graph"]["nodes"] and body["transactions"]
    assert 0 <= body["risk"]["wallet_score"] <= 100


def test_wallet_scoring_is_deterministic(client, seeded):
    addr = "0xde0B295669a9FD93d5F28D9Ec85E40f4cb697BAe"
    a = client.get(f"/api/wallet/{addr}").json()
    b = client.get(f"/api/wallet/{addr}").json()
    assert a["risk"]["wallet_score"] == b["risk"]["wallet_score"]
