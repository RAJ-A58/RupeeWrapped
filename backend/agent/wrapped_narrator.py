"""AWS Strands Agents narrator & tool-grounded Q&A assistant with safe fallback."""

from __future__ import annotations

import json
import os
import re
from typing import Any

from strands import Agent, tool

from backend.models import StoryCopy, WrappedMetrics


def _fallback_story(metrics: WrappedMetrics) -> StoryCopy:
    peak_hr_fmt = f"{metrics.peak_spend_hour % 12 or 12} {'AM' if metrics.peak_spend_hour < 12 else 'PM'}"
    anom = metrics.anomaly
    anom_line = (
        f"IsolationForest caught {anom.merchant} (₹{anom.amount:,.0f} on {anom.date_label} at {anom.time_label}) — {anom.reason}."
        if anom
        else "Surprisingly steady transactions — zero wild outliers detected."
    )
    if metrics.subscriptions:
        top_sub = metrics.subscriptions[0]
        sub_line = (
            f"{len(metrics.subscriptions)} recurring autopays found (led by {top_sub.merchant}). "
            f"Cancelling unused ones saves up to ₹{metrics.potential_annual_savings:,.0f} in 2027."
        )
    else:
        sub_line = "No sneaky monthly subscription traps detected in this statement."

    winter_line = (
        f"December hit ₹{metrics.december_total:,.0f} — a {metrics.winter_surge_multiplier:.1f}x surge vs your ₹{metrics.monthly_baseline_avg:,.0f} monthly baseline."
        if metrics.winter_surge_multiplier >= 1.15
        else f"December stayed cool at ₹{metrics.december_total:,.0f}, pacing your ₹{metrics.monthly_baseline_avg:,.0f} monthly baseline."
    )

    return StoryCopy(
        provider_used="deterministic-fallback",
        pulse_line=(
            f"₹{metrics.total_spent:,.0f} across {metrics.transaction_count} UPI moments — "
            f"anchored by a {metrics.longest_zero_spend_streak_days}-day zero-spend streak!"
        ),
        winter_line=winter_line,
        obsession_line=(
            f"{metrics.top_merchant} saw you {metrics.top_merchant_count} times "
            f"(₹{metrics.top_merchant_total:,.0f}), peaking around {peak_hr_fmt}."
        ),
        anomaly_line=anom_line,
        subscription_line=sub_line,
        archetype_roast=f"{metrics.archetype_title}: {metrics.archetype_subtitle}",
        action_tip=(
            f"Audit your {len(metrics.subscriptions)} recurring autopays before Jan 1 and defend your {metrics.longest_zero_spend_streak_days}-day streak."
        ),
    )


def _create_strands_model():
    provider = os.getenv("LLM_PROVIDER", "fallback").strip().lower()
    if provider == "fallback":
        return None, "deterministic-fallback"

    if provider == "gemini":
        api_key = os.getenv("GEMINI_API_KEY", "").strip()
        if not api_key:
            return None, "deterministic-fallback"
        from strands.models.gemini import GeminiModel

        return (
            GeminiModel(
                client_args={"api_key": api_key},
                model_id=os.getenv("GEMINI_MODEL_ID", "gemini-3.5-flash-lite"),
                params={"temperature": 0.6, "max_output_tokens": 800},
            ),
            "strands-gemini",
        )

    if provider == "openai":
        api_key = os.getenv("OPENAI_API_KEY", "").strip()
        if not api_key:
            return None, "deterministic-fallback"
        from strands.models.openai import OpenAIModel

        return (
            OpenAIModel(
                client_args={"api_key": api_key},
                model_id=os.getenv("OPENAI_MODEL_ID", "gpt-4o-mini"),
                params={"temperature": 0.6, "max_tokens": 600},
            ),
            "strands-openai",
        )

    if provider == "bedrock":
        # Default Strands provider uses Amazon Bedrock with active AWS credentials
        return None, "strands-bedrock"

    return None, "deterministic-fallback"


def generate_story_copy(metrics: WrappedMetrics) -> StoryCopy:
    """Generate story card lines using AWS Strands Agents or safe fallback."""
    model, provider_label = _create_strands_model()
    if provider_label == "deterministic-fallback":
        return _fallback_story(metrics)

    system_prompt = (
        "You are the witty Matiks-Wrapped / Spotify-Wrapped narrator for RupeeWrapped. "
        "You ONLY receive anonymized, PII-free aggregate numbers. Never invent numbers. "
        "Return strict JSON with keys: pulse_line, winter_line, obsession_line, "
        "anomaly_line, subscription_line, archetype_roast, action_tip. "
        "Keep every line punchy, under 22 words, and Indian-context friendly (₹)."
    )

    payload = {
        "total_spent_inr": metrics.total_spent,
        "transaction_count": metrics.transaction_count,
        "longest_zero_spend_streak_days": metrics.longest_zero_spend_streak_days,
        "top_merchant": metrics.top_merchant,
        "top_merchant_count": metrics.top_merchant_count,
        "top_merchant_total_inr": metrics.top_merchant_total,
        "december_total_inr": metrics.december_total,
        "monthly_baseline_avg_inr": metrics.monthly_baseline_avg,
        "winter_surge_multiplier": metrics.winter_surge_multiplier,
        "peak_spend_hour": metrics.peak_spend_hour,
        "anomaly": metrics.anomaly.model_dump() if metrics.anomaly else None,
        "subscriptions_count": len(metrics.subscriptions),
        "potential_annual_savings_inr": metrics.potential_annual_savings,
        "archetype_title": metrics.archetype_title,
    }

    fallback = _fallback_story(metrics)
    try:
        agent_kwargs: dict[str, Any] = {"system_prompt": system_prompt, "callback_handler": None}
        if model is not None:
            agent_kwargs["model"] = model
        agent = Agent(**agent_kwargs)
        raw = str(agent(f"Generate the JSON Wrapped lines for these verified stats:\n{json.dumps(payload)}"))
        match = re.search(r"\{.*\}", raw, re.DOTALL)
        if not match:
            return fallback
        parsed = json.loads(match.group(0))
        merged = fallback.model_dump()
        for key in (
            "pulse_line",
            "winter_line",
            "obsession_line",
            "anomaly_line",
            "subscription_line",
            "archetype_roast",
            "action_tip",
        ):
            val = parsed.get(key)
            if isinstance(val, str) and val.strip():
                merged[key] = val.strip()
        merged["provider_used"] = provider_label
        return StoryCopy(**merged)
    except Exception:
        return fallback


def _fallback_answer(metrics: WrappedMetrics, question: str) -> str:
    q = question.lower()
    if any(k in q for k in ("december", "winter", "cold", "surge", "spike")):
        return (
            f"Your December spend was ₹{metrics.december_total:,.0f} compared to a ₹{metrics.monthly_baseline_avg:,.0f} "
            f"monthly baseline ({metrics.winter_surge_multiplier:.1f}x). Late-night orders (10 PM–4 AM) accounted for "
            f"₹{metrics.late_night_spend_total:,.0f} across the dataset."
        )
    if any(k in q for k in ("sub", "autopay", "save", "cancel", "trap", "jan")):
        if not metrics.subscriptions:
            return "Good news: no recurring monthly autopay traps were flagged in this statement."
        names = ", ".join(f"{s.merchant} (₹{s.monthly_amount:,.0f}/mo)" for s in metrics.subscriptions)
        return (
            f"You have {len(metrics.subscriptions)} recurring monthly charges: {names}. "
            f"Cancelling unused ones before Jan 1 saves up to ₹{metrics.potential_annual_savings:,.0f}/year."
        )
    if any(k in q for k in ("streak", "zero", "no spend")):
        return f"Your longest zero-spend streak was {metrics.longest_zero_spend_streak_days} consecutive days."
    if any(k in q for k in ("anomaly", "weird", "unusual", "outlier", "night")):
        if not metrics.anomaly:
            return "No extreme outliers were flagged."
        a = metrics.anomaly
        return (
            f"Our IsolationForest model flagged {a.merchant} for ₹{a.amount:,.0f} on {a.date_label} at {a.time_label} "
            f"({a.reason})."
        )
    if any(k in q for k in ("merchant", "top", "most", "category", "where")):
        top_cats = ", ".join(f"{k}: ₹{v:,.0f}" for k, v in list(metrics.category_breakdown.items())[:3])
        return (
            f"Your #1 merchant is {metrics.top_merchant} ({metrics.top_merchant_count} transactions, "
            f"₹{metrics.top_merchant_total:,.0f}). Top categories: {top_cats}."
        )
    return (
        f"Across {metrics.transaction_count} transactions, you spent ₹{metrics.total_spent:,.0f} "
        f"(avg ₹{metrics.average_tx:,.0f}/tx). Top category: {metrics.top_category}; "
        f"potential annual subscription savings: ₹{metrics.potential_annual_savings:,.0f}."
    )


def answer_wrapped_question(metrics: WrappedMetrics, question: str) -> tuple[str, str]:
    """Answer follow-up user questions using Strands @tool calling over verified metrics."""
    model, provider_label = _create_strands_model()
    if provider_label == "deterministic-fallback":
        return _fallback_answer(metrics, question), provider_label

    @tool
    def get_spending_summary() -> dict[str, Any]:
        """Return verified overall 2026 spend, transaction count, streak, and daily average."""
        return {
            "total_spent_inr": metrics.total_spent,
            "transaction_count": metrics.transaction_count,
            "average_tx_inr": metrics.average_tx,
            "daily_average_inr": metrics.daily_average,
            "longest_zero_spend_streak_days": metrics.longest_zero_spend_streak_days,
            "weekend_spend_share_pct": metrics.weekend_spend_share,
        }

    @tool
    def get_winter_and_time_stats() -> dict[str, Any]:
        """Return December surge multiplier, monthly baseline, and time-of-day buckets."""
        return {
            "december_total_inr": metrics.december_total,
            "monthly_baseline_avg_inr": metrics.monthly_baseline_avg,
            "winter_surge_multiplier": metrics.winter_surge_multiplier,
            "peak_spend_hour": metrics.peak_spend_hour,
            "late_night_spend_total_inr": metrics.late_night_spend_total,
            "time_buckets": [b.model_dump() for b in metrics.time_buckets],
        }

    @tool
    def get_top_merchants_and_categories() -> dict[str, Any]:
        """Return top 3 merchants and category spend breakdown."""
        return {
            "top_merchants": [m.model_dump() for m in metrics.top_merchants],
            "category_breakdown_inr": metrics.category_breakdown,
        }

    @tool
    def get_subscriptions_and_anomalies() -> dict[str, Any]:
        """Return recurring monthly subscriptions and ML-detected spending anomalies."""
        return {
            "subscriptions": [s.model_dump() for s in metrics.subscriptions],
            "potential_annual_savings_inr": metrics.potential_annual_savings,
            "hygiene_score": metrics.subscription_hygiene_score,
            "top_anomaly": metrics.anomaly.model_dump() if metrics.anomaly else None,
        }

    try:
        agent_kwargs: dict[str, Any] = {
            "tools": [
                get_spending_summary,
                get_winter_and_time_stats,
                get_top_merchants_and_categories,
                get_subscriptions_and_anomalies,
            ],
            "system_prompt": (
                "You are RupeeWrapped's financial coach. Always call tools to fetch verified ₹ numbers — "
                "never invent figures. Answer concisely in 2–3 sentences."
            ),
            "callback_handler": None,
        }
        if model is not None:
            agent_kwargs["model"] = model
        agent = Agent(**agent_kwargs)
        reply = str(agent(question)).strip()
        if reply:
            return reply, provider_label
    except Exception:
        pass

    return _fallback_answer(metrics, question), "deterministic-fallback"
