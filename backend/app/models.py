"""Pydantic response schemas for the API surface."""
from __future__ import annotations

from typing import Any, Dict, List, Optional

from pydantic import BaseModel


class Transaction(BaseModel):
    transaction_id: str
    user_id: str
    amount: float
    location: str
    device_id: str
    is_new_device: bool
    timestamp: str
    merchant: str
    rule_score: Optional[float] = None
    ml_score: Optional[float] = None
    risk_score: Optional[float] = None
    risk_level: Optional[str] = None
    flags: List[str] = []
    is_fraud: bool = False
    source: str = "seed"


class TransactionPage(BaseModel):
    total: int
    limit: int
    offset: int
    items: List[Transaction]


class RuleSignal(BaseModel):
    signal: str
    weight: float
    intensity: float
    contribution: float
    detail: str


class RiskBreakdown(BaseModel):
    transaction_id: str
    rule_score: float
    ml_score: float
    risk_score: float
    risk_level: str
    flags: List[str]
    rule_breakdown: List[RuleSignal]
    ml_detail: Dict[str, Any]
    blend: Dict[str, float]


class UserProfile(BaseModel):
    user_id: str
    n_transactions: int
    amount_mean: float
    amount_std: float
    amount_median: float
    amount_p95: float
    amount_max: float
    home_city: Optional[str]
    known_cities: List[str]
    city_counts: Dict[str, int]
    devices: List[str]
    hour_hist: List[int]
    typical_hours: List[int]
    median_gap_minutes: Optional[float]
    first_seen: Optional[str]
    last_seen: Optional[str]


class UserDetail(BaseModel):
    profile: UserProfile
    transactions: List[Transaction]
    flagged: List[Transaction]


class Alert(BaseModel):
    transaction: Transaction
    reason: List[str]
    created_at: str


class GraphNode(BaseModel):
    id: str
    label: str
    kind: str
    value: float = 0.0
    suspicious: bool = False
    meta: Dict[str, Any] = {}


class GraphEdge(BaseModel):
    source: str
    target: str
    value: float = 0.0
    count: int = 1
    suspicious: bool = False
    meta: Dict[str, Any] = {}


class GraphPayload(BaseModel):
    nodes: List[GraphNode]
    edges: List[GraphEdge]
    generated_at: str
    note: Optional[str] = None
