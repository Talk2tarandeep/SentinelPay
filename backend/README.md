# SentinelPay — Backend

FastAPI service: synthetic transaction data, two-layer risk scoring
(rule-based + Isolation Forest), per-user behaviour profiles, a money-flow
graph, a real-time alert stream over WebSocket, and on-chain wallet analysis.

## Setup

```bash
cd backend
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env          # optional; add ETHERSCAN_API_KEY for live wallet data
```

## Seed the database + train the model

```bash
python scripts/seed.py
```

Generates ~5,000 transactions across 60 users, builds profiles, trains the
Isolation Forest, scores every transaction, and writes `data/sentinelpay.db`
+ `data/model.pkl`. Prints a precision/recall check of the high-risk band
against the synthetic ground-truth labels.

## Run the API

```bash
uvicorn app.main:app --reload --port 8000
```

First boot self-seeds if the DB is empty. Interactive docs: http://localhost:8000/docs

## Key endpoints

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/api/meta` | thresholds, model info, config |
| GET | `/api/transactions` | filter/sort/paginate (`user_id`, `risk_level`, `min_score`, `merchant`, `search`, `sort`, `order`, `limit`, `offset`) |
| GET | `/api/transactions/{id}` | one transaction + user profile |
| GET | `/api/transactions/{id}/risk` | full rule + ML score breakdown |
| GET | `/api/users` | per-user summary rows |
| GET | `/api/users/{id}` | profile + history + flagged |
| GET | `/api/alerts` | recent high-risk (live stream, DB fallback) |
| GET | `/api/stats` | dashboard summary + daily trend |
| GET | `/api/graph` | money-flow node/edge graph |
| GET | `/api/wallet/{address}` | on-chain wallet risk (Etherscan or DEMO) |
| WS  | `/ws/alerts` | live `transaction` / `alert` events |

## Tests

```bash
pip install -r requirements-dev.txt
pytest
```

## Quick test

```bash
curl -s localhost:8000/api/health
curl -s 'localhost:8000/api/transactions?risk_level=high&limit=3' | python3 -m json.tool
curl -s localhost:8000/api/stats | python3 -m json.tool
curl -s localhost:8000/api/wallet/0xde0b295669a9fd93d5f28d9ec85e40f4cb697bae | python3 -m json.tool
```
