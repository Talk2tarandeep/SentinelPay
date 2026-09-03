#!/usr/bin/env python3
"""CLI entry point for (re)seeding the SentinelPay database.

Usage:
    python -m scripts.seed            # from backend/ , with venv active
    python scripts/seed.py            # also works
    python scripts/seed.py --no-reset # keep existing rows, append
"""
import argparse
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from app.seed import run_seed  # noqa: E402

if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Seed the SentinelPay database.")
    parser.add_argument("--no-reset", action="store_true", help="do not wipe existing data first")
    args = parser.parse_args()
    stats = run_seed(reset=not args.no_reset)
    print("[seed] done:", stats)
