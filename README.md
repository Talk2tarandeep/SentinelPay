# 🛡️ SentinelPay

A fraud detection platform that scores financial transactions with two independent engines —
a transparent rule-based scorer and an unsupervised ML model — visualises money flow as a
graph, extends the same analysis to real on-chain wallets, and streams live alerts to a
React console over WebSockets.

**Precision 0.94 · Recall 0.85 · False positives 0.4% of legitimate transactions.**

---

## What makes this different

Most fraud projects stop at "I trained a classifier and got 99% accuracy" — a number that is
worthless on a dataset that is 99.8% legitimate, because predicting *never fraud* scores
higher. This one is built around the parts that actually matter in production.

### 1. Every decision is fully auditable

Commercial fraud tools are mostly black boxes: you get a score, not a reason. SentinelPay
shows every signal, its weight, its intensity, and its exact point contribution — plus the
model's full feature vector and, when a score was capped, the reasoning in plain English.

That is no longer optional. The EU AI Act classifies financial-access systems as high-risk
and requires explainability; GDPR Article 22 gives people a right to an explanation of
automated decisions. Banks are actively removing models they cannot defend to a regulator.

### 2. Rules and ML are shown side by side, and their disagreement is the signal

Most systems fuse the two invisibly. Here they stay separate — and the disagreement is
diagnostic. A hospital bill scored **rule 28, ML 88**. That gap is what revealed the model
was flagging *rare* rather than *bad*, and it drove the design of the life-event mitigation
below.

### 3. Flagging is not blocking — and the app is built that way

A score is evidence, not a verdict. The **review queue** is where a human closes the loop,
with four dispositions whose failure modes are deliberately asymmetric:

| Action | Wrong means |
| --- | --- |
| `approve` | the money is gone |
| `verify` | fifteen seconds of the customer's time |
| `block` | a furious customer, possibly stranded mid-purchase |
| `escalate` | analyst time, nothing worse |

Because those costs are so lopsided, **verify** is the default across the uncertain middle —
it is the only action whose failure costs almost nothing. The system suggests a disposition
and explains why; the analyst rules with `A` / `V` / `B` / `E` and the queue advances. Every
decision is appended to an audit trail that is never mutated, so a changed mind stays
visible — which is exactly what a regulator, a chargeback dispute, or a post-incident review
asks to see.

### 4. Fiat and on-chain run through one risk framework

Chainalysis does crypto. Sift does cards. Very few run the same pipeline —
*transactions → graph → risk score* — across both.

### What it does **not** do

| | SentinelPay | Commercial platforms |
| --- | --- | --- |
| Real transaction data | ❌ synthetic | ✅ billions |
| Cross-merchant network effects | ❌ | ✅ the actual moat |
| Sub-100ms at scale, PCI/SOC2 | ❌ | ✅ |
| Explainable to a regulator | ✅ | ⚠️ often not |
| Fiat + on-chain unified | ✅ | rarely |

---

## Engineering decisions worth reading

The interesting work was not choosing the algorithms. It was finding out where they were
wrong. Each of these is a real defect that reached a working dashboard before being caught.

### Averaging two fraud scores hides fraud

The obvious blend is `0.6 × rule + 0.4 × ML`. But if the rules scream **95** and the model
says **20**, averaging gives **65** — under the threshold, and the fraud walks. The blend
escalates instead:

```
blended = 0.82 × max(rule, ml) + 0.18 × min(rule, ml)
          + 8 if both independently cleared 40
```

Whichever engine is more alarmed dominates; agreement between them adds a bonus.

### The odd-hour rule was reading UTC

Users live in Singapore, Chicago and Lagos. 03:00 UTC is 11am in Singapore. Scoring the raw
UTC hour flagged an entire timezone's ordinary lunchtime spending as 3am fraud — **48% of
live transactions** carried the odd-hour flag. Every rule, feature and profile histogram now
uses the customer's local hour via a city→UTC-offset table.

### Velocity was tuned so tight it flagged breakfast

Four transactions in an hour hit maximum intensity. Coffee, parking, petrol and a bacon roll
would mark you as a criminal. Real card testing happens in *minutes*, so the burst window is
now 3-in-15-minutes, with the hourly count reduced to a weak background signal.

**Those two fixes together took the live-stream flag rate from 62.9% to ~27%.**

### One car purchase destroyed the baseline

Adding legitimate big-ticket merchants dropped precision from 0.92 to 0.70. Two causes:

1. **Uniform merchant selection gave every customer 2.5 car purchases a month.** Life events
   have to be rare or they stop being anomalies. Merchant choice is now weighted.
2. **Mean and standard deviation are not robust to outliers.** A single $30,000 car dragged
   the mean to 4.4× the median and inflated the spread so much that later fraud looked
   ordinary. The baseline now uses the **median and MAD**, which tolerate up to half the
   sample being extreme.

### A graph where every node is red says nothing

Marking any account that *touches* a high-risk transaction flagged **77 of 77 nodes**. With
60 users, everyone touches one eventually. Account suspicion is now a persistent share of
lifetime history (≥3 flagged **and** ≥15%), judged against the user's whole record rather
than the filtered slice on screen — filtering to "high risk only" would otherwise make every
node 100% suspicious by construction.

### The model can only tell you a transaction is *rare*, not *bad*

An Isolation Forest scores a hospital bill near 100, because for that person it genuinely is
rare. With an escalating blend, that flags every one of life's expensive moments as theft.

The rules hold knowledge the model cannot learn: that some merchants sell things which
legitimately cost a lot. So when a large amount is the **only** thing unusual — known
device, home city, normal hours, no rapid repeats — the score is capped at 65 and held for
verification. A thief using a stolen card almost always trips something else, which is
exactly what this requires to be absent.

| Scenario | Score | Outcome |
| --- | --- | --- |
| £28,500 car, known device, home city | 65 | **verify** |
| £16,400 hospital bill, known device | 65 | **verify** |
| £28,500 to Western Union, same device | 100 | **block** |
| £28,500 car, new device, 3am local | 100 | **block** |
| £28,500 car, new device, Lagos | 100 | **block** |

### A regression test earned its keep immediately

Moving to local-time scoring silently reintroduced partial buckets at both ends of the trend
chart (3 transactions on one day, 53 on another) because UTC conversion crosses midnight.
`test_timestamps_land_on_whole_days` caught it on the first run.

---

## Project layout

```
SentinelPay/
├── backend/          FastAPI + scikit-learn + SQLite
│   ├── app/
│   │   ├── main.py           REST API + /ws/alerts WebSocket
│   │   ├── data_gen.py       synthetic transactions, 5 fraud patterns, merchant risk
│   │   ├── profiles.py       per-user baselines (robust statistics)
│   │   ├── scoring/
│   │   │   ├── rules.py      5 weighted signals → 0–100
│   │   │   ├── ml.py         Isolation Forest → 0–100
│   │   │   └── __init__.py   escalating blend + life-event mitigation
│   │   ├── evaluation.py     precision/recall at every threshold
│   │   ├── triage.py         suggested dispositions, with reasons
│   │   ├── alerts.py         live stream + WebSocket fan-out
│   │   ├── graph.py          money-flow graph builder
│   │   ├── blockchain.py     Etherscan wallet analysis
│   │   ├── db.py             SQLite layer
│   │   └── seed.py           generate → profile → train → score → load
│   ├── tests/                89 tests, including regressions for every bug above
│   └── scripts/seed.py
└── frontend/         Vite + React + Tailwind v4
    └── src/
        ├── pages/            Dashboard, Transactions, Users, Graph, Wallet,
        │                     Threshold explorer, Alerts
        ├── components/       table, charts, risk badges, live rail, toasts
        └── lib/              API client, WebSocket provider, formatters
```

## Quick start

Two terminals.

**Terminal 1 — backend**

```bash
cd backend
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
python scripts/seed.py
uvicorn app.main:app --reload --port 8000
```

**Terminal 2 — frontend**

```bash
cd frontend
npm install
npm run dev
```

Open **http://localhost:5173**. Vite proxies `/api` and `/ws` to the backend, so there is no
CORS setup and the WebSocket works out of the box.

## Tests

```bash
cd backend && source .venv/bin/activate
pip install -r requirements-dev.txt
pytest
```

89 tests covering each rule signal, the blend, the life-event mitigation, robust statistics,
timezone handling, generator invariants, the evaluation maths, the graph builder, the
decision workflow and its audit trail, and the full API surface. Tests run against a throwaway database in a temp directory, never the
development one.

---

## How the scoring works

Two engines run on every transaction and are shown side by side, so it is always clear which
signals are hand-written and which are learned.

### Rule-based (explainable)

Five signals, each normalised to `[0,1]` and multiplied by its weight. Weights sum to 235
and the total is clamped to 100 — real fraud is usually *one* loud signal, not five quiet
ones, so any single unambiguous signal can carry a transaction into the red on its own.

| Weight | Signal | Fires when |
| --- | --- | --- |
| 60 | `amount_deviation` | amount far outside the customer's own spend envelope (robust z-score + ratio to their p75) |
| 50 | `location_anomaly` | a city they have never transacted in, scaled by distance from home |
| 45 | `velocity` | 3 transactions in 15 minutes — card testing / account draining |
| 45 | `odd_hour` | 00:00–05:00 **local**, discounted for genuine night owls |
| 35 | `new_device` | first-ever device ID |

Merchant category modulates the amount signal: damped ×0.45 at **big-ticket** merchants (car
dealers, hospitals, universities) and amplified ×1.30 at **cash-out** channels (wires, money
transfer, crypto, ATM) which are irreversible once settled.

### ML-based (learned)

`IsolationForest` over 14 features, most relative to the customer's own profile
(`amount_z`, `city_distance_km`, `gap_ratio`, `merchant_cash_out`, …). It never sees the
fraud label — it learns the shape of normal behaviour and flags structural outliers the
rules do not anticipate. Raw scores are calibrated onto 0–100 using the 10th/99th training
percentiles.

### Choosing the threshold

The **Threshold explorer** page makes the tradeoff interactive. Drag the line and watch
precision and recall move in opposite directions, with a live confusion matrix and the same
tradeoff expressed in money:

| Threshold | Precision | Recall | False alarms | Fraud value missed |
| --- | --- | --- | --- | --- |
| 40 | 0.47 | 1.00 | 499 | $0 |
| 60 | 0.77 | 0.97 | 127 | $5.4K |
| **70** | **0.94** | **0.86** | **22** | **$28.7K** |
| 80 | 0.99 | 0.69 | 4 | $89.1K |
| 90 | 1.00 | 0.48 | 0 | $190.4K |

There is no correct answer — only a choice about what a missed fraud costs you versus what
an annoyed customer costs you.

---

## Features

- **Admin dashboard** — totals, flagged count, flagged dollar volume, daily trend, risk-band
  distribution
- **Transaction table** — sortable, filterable, paginated, colour-coded risk badges
- **Transaction detail** — 🚨 suspicious banner, rule-vs-ML comparison, per-signal breakdown,
  model feature vector, and the customer's hour-of-day baseline with this transaction marked
- **User profiles** — spend envelope, known cities and devices, activity histogram, flagged
  transactions set against that baseline
- **Money flow graph** — force-directed account network; red edges carry a high-risk
  transaction, red nodes are persistently suspicious accounts
- **Review queue** — one case at a time, hardest first, with a suggested disposition and
  keyboard triage (`A` approve · `V` verify · `B` block · `E` escalate, `J`/`K` to move)
- **Threshold explorer** — the precision/recall tradeoff, interactive
- **Live alerts** — a scored transaction every 6s over WebSocket; high-risk ones raise a
  toast anywhere in the app
- **Blockchain wallet analysis** — see below

## Blockchain wallet analysis

Pipeline: **wallet address → transaction history → transfer graph → risk analysis**.

| Weight | Signal |
| --- | --- |
| 35 | `flagged_interaction` — counterparty on a known-bad list |
| 20 | `fan_out` — funds sprayed to many fresh addresses (mixer-like) |
| 20 | `sudden_large_xfer` — a transfer far above the wallet's median |
| 15 | `burst` — many transfers inside a 15-minute window |
| 10 | `fan_in` — funds gathered from many addresses |

**Data honesty:** the response always carries `data_source`, and the UI shows a banner.
Without an API key it returns clearly-labelled `demo` data — deterministic per address,
never presented as real. With a key it returns live `etherscan` data.

To enable real on-chain data, get a free key at <https://etherscan.io/myapikey>:

```bash
echo "ETHERSCAN_API_KEY=your_key_here" > backend/.env
```

Then restart the backend. The amber **DEMO DATA** banner becomes a green **Live on-chain
data** banner.

## API reference

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/api/health` | liveness, seed + model status |
| GET | `/api/meta` | thresholds, blend weights, model info |
| GET | `/api/transactions` | filter / sort / paginate |
| GET | `/api/transactions/{id}` | one transaction + user profile |
| GET | `/api/transactions/{id}/risk` | full rule + ML breakdown |
| GET | `/api/users` · `/api/users/{id}` | summaries · profile + history |
| GET | `/api/alerts` | recent high-risk (live stream, DB fallback) |
| GET | `/api/stats` | dashboard summary + daily trend |
| GET | `/api/evaluation` | precision/recall at every threshold |
| GET | `/api/queue` · `/api/queue/stats` | analyst work queue · queue counters |
| POST | `/api/transactions/{id}/decision` | record a disposition |
| GET | `/api/transactions/{id}/decisions` | the audit trail |
| GET | `/api/graph` | money-flow nodes/edges |
| GET | `/api/wallet/{address}` | on-chain wallet risk |
| WS | `/ws/alerts` | live `transaction` / `alert` events |

Interactive docs at **http://localhost:8000/docs**.

## Notes on the data

All fiat transactions are **synthetic**, generated across 21 days for 60 users at an 8%
fraud rate. Each fraudulent transaction is built from one of five real-world patterns (odd
hour, new device + high amount, impossible travel, velocity burst, amount spike) and carries
a ground-truth label used **only** to evaluate the detectors — never as a model input.

This is deliberate, not a shortcut. Real card data is PCI-regulated and cannot be obtained
legally, and without labels you cannot measure whether a detector works at all. Building on
synthetic data first is standard practice before a fraud system touches production traffic.

Timestamps are stored and displayed in **UTC** throughout, because the scorers read the hour
off the stored timestamp; rendering browser-local time made a transaction scored as "19:00,
normal hours" display as "00:54" to a reader in IST.

## Tuning

Environment variables in `backend/.env` (see `.env.example`):

| Variable | Default | Effect |
| --- | --- | --- |
| `SENTINELPAY_N_TX` | 5000 | transactions generated |
| `SENTINELPAY_N_USERS` | 60 | distinct users |
| `SENTINELPAY_FRAUD_RATE` | 0.08 | share of fraudulent transactions |
| `SENTINELPAY_STREAM_INTERVAL` | 6.0 | seconds between live events |
| `SENTINELPAY_STREAM_FRAUD_RATE` | 0.30 | share of live events that are fraud |
| `ETHERSCAN_API_KEY` | *(unset)* | enables real on-chain data |

## Tech stack

**Backend** — Python, FastAPI, scikit-learn, SQLite, httpx, WebSockets, pytest
**Frontend** — React 18, Vite, Tailwind CSS v4, React Router, react-force-graph-2d, lucide-react
# SentinelPay
