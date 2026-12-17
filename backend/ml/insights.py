"""Deterministic financial metrics + scikit-learn ML anomaly & subscription engine."""

from __future__ import annotations

from collections import defaultdict
from datetime import datetime

import numpy as np
from sklearn.ensemble import IsolationForest

from backend.models import (
    AnomalyHighlight,
    MerchantRank,
    MonthlyPoint,
    SubscriptionTrap,
    TimeBucket,
    Transaction,
    WrappedMetrics,
)

_CATEGORY_KEYWORDS = {
    "Food & Chai": (
        "zomato",
        "swiggy",
        "chai",
        "starbucks",
        "cafe",
        "blinkit",
        "zepto",
        "instamart",
        "domino",
        "mcd",
        "biryani",
        "momo",
    ),
    "Travel & Cabs": (
        "uber",
        "ola",
        "rapido",
        "metro",
        "irctc",
        "makemytrip",
        "redbus",
        "indigo",
        "fuel",
        "petrol",
        "cab",
    ),
    "Subscriptions": (
        "netflix",
        "spotify",
        "youtube",
        "chatgpt",
        "prime",
        "apple",
        "icloud",
        "hotstar",
        "jio",
        "airtel",
        "autopay",
    ),
    "Shopping": ("amazon", "flipkart", "myntra", "uniqlo", "zara", "ajio", "decathlon", "nykaa"),
    "Utilities & Bills": ("electricity", "bescom", "tata power", "water", "gas", "broadband", "wifi"),
}

_MONTH_ABBR = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]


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


def _format_anomaly(tx: Transaction, score: float, median_amt: float, std_amt: float) -> AnomalyHighlight:
    z = (tx.amount - median_amt) / std_amt if std_amt > 1 else 0.0
    reasons = []
    if tx.amount > median_amt * 3:
        reasons.append(f"{tx.amount / max(median_amt, 1):.1f}x above your median spend")
    if tx.timestamp.hour >= 22 or tx.timestamp.hour <= 4:
        reasons.append("late-night spike")
    if tx.timestamp.month == 12:
        reasons.append("December outlier")
    if not reasons:
        reasons.append("statistically unusual spend pattern")

    return AnomalyHighlight(
        merchant=tx.merchant,
        amount=round(tx.amount, 2),
        date_label=tx.timestamp.strftime("%d %b %Y"),
        time_label=tx.timestamp.strftime("%I:%M %p"),
        category=tx.category,
        reason=" + ".join(reasons).capitalize(),
        anomaly_score=round(score, 3),
        z_score=round(z, 2),
    )


def _detect_anomalies(txs: list[Transaction]) -> tuple[AnomalyHighlight | None, AnomalyHighlight | None]:
    if not txs:
        return None, None
    amounts = [t.amount for t in txs]
    median_amt = float(np.median(amounts))
    std_amt = float(np.std(amounts))

    if len(txs) < 5:
        ordered = sorted(txs, key=lambda t: t.amount, reverse=True)
        top = _format_anomaly(ordered[0], 1.0, median_amt, std_amt)
        runner = _format_anomaly(ordered[1], 0.75, median_amt, std_amt) if len(ordered) > 1 else None
        return top, runner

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
    scores = -model.decision_function(features)
    ranked_indices = np.argsort(scores)[::-1]

    top = _format_anomaly(txs[int(ranked_indices[0])], float(scores[ranked_indices[0]]), median_amt, std_amt)
    runner = None
    for idx in ranked_indices[1:]:
        candidate = txs[int(idx)]
        if candidate.merchant != top.merchant or candidate.amount != top.amount:
            runner = _format_anomaly(candidate, float(scores[idx]), median_amt, std_amt)
            break

    return top, runner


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

        consistent_amt = all(abs(a - avg_amt) / avg_amt <= 0.15 for a in amounts)
        gaps = [
            (items_sorted[i].timestamp - items_sorted[i - 1].timestamp).days
            for i in range(1, len(items_sorted))
        ]
        monthly_cadence = any(20 <= g <= 42 for g in gaps)
        if consistent_amt and monthly_cadence:
            monthly = round(avg_amt, 2)
            last_dt = items_sorted[-1].timestamp
            next_month = 1 if last_dt.month == 12 else last_dt.month + 1
            next_year = last_dt.year + 1 if last_dt.month == 12 else last_dt.year
            traps.append(
                SubscriptionTrap(
                    merchant=merchant,
                    monthly_amount=monthly,
                    annual_cost=round(monthly * 12, 2),
                    occurrences=len(items_sorted),
                    last_charged=last_dt.strftime("%d %b %Y"),
                    next_expected=f"{_MONTH_ABBR[next_month - 1]} {next_year}",
                )
            )

    return sorted(traps, key=lambda s: s.annual_cost, reverse=True)


def _build_time_buckets(txs: list[Transaction], total_spent: float) -> list[TimeBucket]:
    defs = [
        ("Morning", "5 AM – 12 PM", lambda h: 5 <= h < 12),
        ("Afternoon", "12 PM – 5 PM", lambda h: 12 <= h < 17),
        ("Evening", "5 PM – 10 PM", lambda h: 17 <= h < 22),
        ("Late-Night", "10 PM – 5 AM", lambda h: h >= 22 or h < 5),
    ]
    buckets: list[TimeBucket] = []
    for label, window, pred in defs:
        matched = [t for t in txs if pred(t.timestamp.hour)]
        amt = round(sum(t.amount for t in matched), 2)
        pct = round((amt / total_spent) * 100, 1) if total_spent > 0 else 0.0
        buckets.append(
            TimeBucket(
                label=label,
                window=window,
                total_amount=amt,
                tx_count=len(matched),
                share_pct=pct,
            )
        )
    return buckets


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

    min_dt = min(t.timestamp for t in categorized)
    max_dt = max(t.timestamp for t in categorized)
    span_days = max(1, (max_dt.date() - min_dt.date()).days + 1)
    daily_average = round(total_spent / span_days, 2)

    merchant_totals: dict[str, float] = defaultdict(float)
    merchant_counts: dict[str, int] = defaultdict(int)
    cat_totals: dict[str, float] = defaultdict(float)
    month_totals: dict[tuple[int, int], float] = defaultdict(float)
    month_counts: dict[int, int] = defaultdict(int)
    month_sums: dict[int, float] = defaultdict(float)
    hour_totals: dict[int, float] = defaultdict(float)
    late_night_total = 0.0
    weekend_total = 0.0

    for t in categorized:
        merchant_totals[t.merchant] += t.amount
        merchant_counts[t.merchant] += 1
        cat_totals[t.category] += t.amount
        month_totals[(t.timestamp.year, t.timestamp.month)] += t.amount
        month_sums[t.timestamp.month] += t.amount
        month_counts[t.timestamp.month] += 1
        hour_totals[t.timestamp.hour] += t.amount
        if t.timestamp.hour >= 22 or t.timestamp.hour <= 4:
            late_night_total += t.amount
        if t.timestamp.weekday() >= 5:
            weekend_total += t.amount

    ranked_merchants = sorted(
        merchant_counts.keys(),
        key=lambda m: (merchant_counts[m], merchant_totals[m]),
        reverse=True,
    )
    top_merchant = ranked_merchants[0]
    top_merchants = [
        MerchantRank(
            merchant=m,
            count=merchant_counts[m],
            total_amount=round(merchant_totals[m], 2),
            share_pct=round((merchant_totals[m] / total_spent) * 100, 1) if total_spent > 0 else 0.0,
        )
        for m in ranked_merchants[:3]
    ]

    top_category = max(cat_totals, key=lambda c: cat_totals[c])
    peak_hour = max(hour_totals, key=lambda h: hour_totals[h])

    dec_total = round(sum(v for (_, m), v in month_totals.items() if m == 12), 2)
    non_dec = [v for (_, m), v in month_totals.items() if m != 12]
    baseline_avg = round(sum(non_dec) / len(non_dec), 2) if non_dec else dec_total
    winter_mult = round(dec_total / baseline_avg, 2) if baseline_avg > 0 else 1.0

    streak_days = _longest_zero_spend_streak([t.timestamp for t in categorized])
    anomaly, runner_up = _detect_anomalies(categorized)
    subscriptions = _detect_subscriptions(categorized)
    annual_savings = round(sum(s.annual_cost for s in subscriptions), 2)

    sub_bleed_ratio = annual_savings / total_spent if total_spent > 0 else 0.0
    hygiene_score = int(max(15, min(100, round(100 - len(subscriptions) * 10 - sub_bleed_ratio * 40))))

    late_ratio = late_night_total / total_spent if total_spent > 0 else 0.0
    weekend_share = round((weekend_total / total_spent) * 100, 1) if total_spent > 0 else 0.0
    archetype_title, archetype_sub = _pick_archetype(winter_mult, late_ratio, top_category, streak_days)

    sorted_cats = {
        k: round(v, 2)
        for k, v in sorted(cat_totals.items(), key=lambda item: item[1], reverse=True)
    }

    monthly_series = [
        MonthlyPoint(
            month=_MONTH_ABBR[m - 1],
            month_num=m,
            total_amount=round(month_sums[m], 2),
            tx_count=month_counts[m],
            is_december=(m == 12),
        )
        for m in range(1, 13)
    ]

    return WrappedMetrics(
        total_spent=total_spent,
        transaction_count=tx_count,
        average_tx=avg_tx,
        daily_average=daily_average,
        longest_zero_spend_streak_days=streak_days,
        top_merchant=top_merchant,
        top_merchant_count=merchant_counts[top_merchant],
        top_merchant_total=round(merchant_totals[top_merchant], 2),
        top_merchants=top_merchants,
        top_category=top_category,
        top_category_total=round(cat_totals[top_category], 2),
        december_total=dec_total,
        monthly_baseline_avg=baseline_avg,
        winter_surge_multiplier=winter_mult,
        peak_spend_hour=peak_hour,
        late_night_spend_total=round(late_night_total, 2),
        weekend_spend_share=weekend_share,
        subscription_hygiene_score=hygiene_score,
        archetype_title=archetype_title,
        archetype_subtitle=archetype_sub,
        anomaly=anomaly,
        runner_up_anomaly=runner_up,
        subscriptions=subscriptions,
        potential_annual_savings=annual_savings,
        category_breakdown=sorted_cats,
        monthly_series=monthly_series,
        time_buckets=_build_time_buckets(categorized, total_spent),
    )
