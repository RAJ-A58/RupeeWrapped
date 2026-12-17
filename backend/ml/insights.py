"""Deterministic financial metrics + scikit-learn ML anomaly & subscription engine."""

from __future__ import annotations

from collections import defaultdict
from datetime import datetime

import numpy as np
from sklearn.ensemble import IsolationForest

from backend.models import AnomalyHighlight, SubscriptionTrap, Transaction, WrappedMetrics

_CATEGORY_KEYWORDS = {
    "Food & Chai": ("zomato", "swiggy", "chai", "starbucks", "cafe", "blinkit", "zepto", "instamart", "domino", "mcd"),
    "Travel & Cabs": ("uber", "ola", "rapido", "metro", "irctc", "makemytrip", "redbus", "indigo", "fuel", "petrol"),
    "Subscriptions": ("netflix", "spotify", "youtube", "chatgpt", "prime", "apple", "icloud", "hotstar", "jio", "airtel"),
    "Shopping": ("amazon", "flipkart", "myntra", "uniqlo", "zara", "ajio", "decathlon", "nykaa"),
    "Utilities & Bills": ("electricity", "bescom", "tata power", "water", "gas", "broadband", "wifi"),
}


def categorize_transaction(tx: Transaction) -> str:
    text = f"{tx.merchant} {tx.raw_note}".lower()
    for category, keywords in _CATEGORY_KEYWORDS.items():
        if any(kw in text for kw in keywords):
            return category
    return "Transfers & Misc"


def _longest_zero_spend_streak(dates: list[datetime]) -> int:
    if len(dates) < 2:
        return 0
    unique_days = sorted({d.date() for d in dates})
    max_gap = 0
    for i in range(1, len(unique_days)):
        gap = (unique_days[i] - unique_days[i - 1]).days - 1
        if gap > max_gap:
            max_gap = gap
    return max(0, max_gap)


def _detect_anomaly(txs: list[Transaction]) -> AnomalyHighlight | None:
    if len(txs) < 5:
        biggest = max(txs, key=lambda t: t.amount, default=None)
        if not biggest:
            return None
        return AnomalyHighlight(
            merchant=biggest.merchant,
            amount=biggest.amount,
            date_label=biggest.timestamp.strftime("%d %b %Y"),
            time_label=biggest.timestamp.strftime("%I:%M %p"),
            category=biggest.category,
            reason="Highest single debit in your dataset",
            anomaly_score=1.0,
        )

    features = np.array(
        [
            [
                np.log1p(t.amount),
                float(t.timestamp.hour),
                1.0 if (t.timestamp.hour >= 22 or t.timestamp.hour <= 4) else 0.0,
                1.0 if t.timestamp.month == 12 else 0.0,
            ]
            for t in txs
        ],
        dtype=float,
    )

    model = IsolationForest(contamination=0.06, random_state=42)
    model.fit(features)
    # Lower decision_function score = more anomalous
    scores = -model.decision_function(features)
    best_idx = int(np.argmax(scores))
    chosen = txs[best_idx]

    reasons = []
    median_amt = float(np.median([t.amount for t in txs]))
    if chosen.amount > median_amt * 3:
        reasons.append(f"{chosen.amount / max(median_amt, 1):.1f}x above your median spend")
    if chosen.timestamp.hour >= 22 or chosen.timestamp.hour <= 4:
        reasons.append("late-night spike")
    if chosen.timestamp.month == 12:
        reasons.append("December outlier")
    if not reasons:
        reasons.append("statistically unusual spend pattern")

    return AnomalyHighlight(
        merchant=chosen.merchant,
        amount=round(chosen.amount, 2),
        date_label=chosen.timestamp.strftime("%d %b %Y"),
        time_label=chosen.timestamp.strftime("%I:%M %p"),
        category=chosen.category,
        reason=" + ".join(reasons).capitalize(),
        anomaly_score=round(float(scores[best_idx]), 3),
    )


def _detect_subscriptions(txs: list[Transaction]) -> list[SubscriptionTrap]:
    grouped: dict[str, list[Transaction]] = defaultdict(list)
    for tx in txs:
        grouped[tx.merchant].append(tx)

    traps: list[SubscriptionTrap] = []
    for merchant, items in grouped.items():
        if len(items) < 2:
            continue
        items_sorted = sorted(items, key=lambda t: t.timestamp)
        amounts = [t.amount for t in items_sorted]
        avg_amt = sum(amounts) / len(amounts)
        if avg_amt <= 0:
            continue

        # Check amount consistency & monthly-ish cadence (20 to 40 days apart)
        consistent_amt = all(abs(a - avg_amt) / avg_amt <= 0.15 for a in amounts)
        gaps = [
            (items_sorted[i].timestamp - items_sorted[i - 1].timestamp).days
            for i in range(1, len(items_sorted))
        ]
        monthly_cadence = any(20 <= g <= 40 for g in gaps)
        if consistent_amt and monthly_cadence:
            monthly = round(avg_amt, 2)
            traps.append(
                SubscriptionTrap(
                    merchant=merchant,
                    monthly_amount=monthly,
                    annual_cost=round(monthly * 12, 2),
                    occurrences=len(items_sorted),
                    last_charged=items_sorted[-1].timestamp.strftime("%d %b %Y"),
                )
            )

    return sorted(traps, key=lambda s: s.annual_cost, reverse=True)


def _pick_archetype(
    winter_mult: float,
    late_night_ratio: float,
    top_cat: str,
    streak_days: int,
) -> tuple[str, str]:
    if late_night_ratio >= 0.22:
        return (
            "The Midnight Chai Strategist",
            "Your wallet wakes up right when everyone else goes to sleep.",
        )
    if winter_mult >= 1.5:
        return (
            "The December Coziness Baron",
            "Cold weather hit and your UPI app went straight into winter comfort mode.",
        )
    if streak_days >= 7:
        return (
            "The Monk-Mode Sprinter",
            f"Pulled off a {streak_days}-day zero-spend streak before treating yourself.",
        )
    if "Food" in top_cat:
        return (
            "The Chief Cravings Officer",
            "Food & quick commerce carried your entire 2026 calendar.",
        )
    return (
        "The Balanced UPI Tactician",
        "Steady transactions, sharp priorities, and minimal chaos.",
    )


def compute_wrapped_metrics(transactions: list[Transaction]) -> WrappedMetrics:
    """Compute verified financial metrics, ML anomalies, and subscription traps."""
    if not transactions:
        raise ValueError("No valid debit transactions found to analyze.")

    categorized = [
        tx.model_copy(update={"category": categorize_transaction(tx)})
        for tx in transactions
    ]

    total_spent = round(sum(t.amount for t in categorized), 2)
    tx_count = len(categorized)
    avg_tx = round(total_spent / tx_count, 2)

    merchant_totals: dict[str, float] = defaultdict(float)
    merchant_counts: dict[str, int] = defaultdict(int)
    cat_totals: dict[str, float] = defaultdict(float)
    month_totals: dict[tuple[int, int], float] = defaultdict(float)
    hour_totals: dict[int, float] = defaultdict(float)
    late_night_total = 0.0

    for t in categorized:
        merchant_totals[t.merchant] += t.amount
        merchant_counts[t.merchant] += 1
        cat_totals[t.category] += t.amount
        month_totals[(t.timestamp.year, t.timestamp.month)] += t.amount
        hour_totals[t.timestamp.hour] += t.amount
        if t.timestamp.hour >= 22 or t.timestamp.hour <= 4:
            late_night_total += t.amount

    top_merchant = max(merchant_counts, key=lambda m: (merchant_counts[m], merchant_totals[m]))
    top_category = max(cat_totals, key=lambda c: cat_totals[c])
    peak_hour = max(hour_totals, key=lambda h: hour_totals[h])

    dec_total = round(sum(v for (_, m), v in month_totals.items() if m == 12), 2)
    non_dec = [v for (_, m), v in month_totals.items() if m != 12]
    baseline_avg = round(sum(non_dec) / len(non_dec), 2) if non_dec else dec_total
    winter_mult = round(dec_total / baseline_avg, 2) if baseline_avg > 0 else 1.0

    streak_days = _longest_zero_spend_streak([t.timestamp for t in categorized])
    anomaly = _detect_anomaly(categorized)
    subscriptions = _detect_subscriptions(categorized)
    annual_savings = round(sum(s.annual_cost for s in subscriptions), 2)

    late_ratio = late_night_total / total_spent if total_spent > 0 else 0.0
    archetype_title, archetype_sub = _pick_archetype(winter_mult, late_ratio, top_category, streak_days)

    sorted_cats = {
        k: round(v, 2)
        for k, v in sorted(cat_totals.items(), key=lambda item: item[1], reverse=True)
    }

    return WrappedMetrics(
        total_spent=total_spent,
        transaction_count=tx_count,
        average_tx=avg_tx,
        longest_zero_spend_streak_days=streak_days,
        top_merchant=top_merchant,
        top_merchant_count=merchant_counts[top_merchant],
        top_merchant_total=round(merchant_totals[top_merchant], 2),
        top_category=top_category,
        top_category_total=round(cat_totals[top_category], 2),
        december_total=dec_total,
        monthly_baseline_avg=baseline_avg,
        winter_surge_multiplier=winter_mult,
        peak_spend_hour=peak_hour,
        late_night_spend_total=round(late_night_total, 2),
        archetype_title=archetype_title,
        archetype_subtitle=archetype_sub,
        anomaly=anomaly,
        subscriptions=subscriptions,
        potential_annual_savings=annual_savings,
        category_breakdown=sorted_cats,
    )
