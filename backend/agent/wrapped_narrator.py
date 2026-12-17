"""AWS Strands Agents narrator with deterministic fallback when no LLM key is set."""

from __future__ import annotations

import json
import os
import re

from backend.models import StoryCopy, WrappedMetrics


def _fallback_story(metrics: WrappedMetrics) -> StoryCopy:
    peak_hr_fmt = f"{metrics.peak_spend_hour % 12 or 12} {'AM' if metrics.peak_spend_hour < 12 else 'PM'}"
    anom = metrics.anomaly
    anom_line = (
        f"Our IsolationForest spotted {anom.merchant} (₹{anom.amount:,.0f} on {anom.date_label} at {anom.time_label}) — {anom.reason}."
        if anom
        else "Surprisingly steady transactions — zero wild outliers detected."
    )
    if metrics.subscriptions:
        top_sub = metrics.subscriptions[0]
        sub_line = (
            f"{len(metrics.subscriptions)} recurring subscriptions detected (led by {top_sub.merchant}). "
            f"Trimming unused ones saves up to ₹{metrics.potential_annual_savings:,.0f} in 2027."
        )
    else:
        sub_line = "No sneaky recurring monthly subscription traps detected in this sample."

    winter_line = (
        f"December hit ₹{metrics.december_total:,.0f} — a {metrics.winter_surge_multiplier:.1f}x surge vs your ₹{metrics.monthly_baseline_avg:,.0f} monthly baseline."
        if metrics.winter_surge_multiplier >= 1.15
        else f"December stayed cool at ₹{metrics.december_total:,.0f}, keeping pace with your ₹{metrics.monthly_baseline_avg:,.0f} monthly average."
    )

    return StoryCopy(
        provider_used="deterministic-fallback",
        pulse_line=(
            f"₹{metrics.total_spent:,.0f} across {metrics.transaction_count} UPI moments — "
            f"and a {metrics.longest_zero_spend_streak_days}-day zero-spend streak!"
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
            f"Audit your {len(metrics.subscriptions)} recurring autopays before Jan 1 and protect your {metrics.longest_zero_spend_streak_days}-day streak."
        ),
    )


def _build_strands_agent():
    provider = os.getenv("LLM_PROVIDER", "fallback").strip().lower()
    if provider == "fallback":
        return None, "deterministic-fallback"

    from strands import Agent

    system_prompt = (
        "You are the witty Matiks-Wrapped / Spotify-Wrapped narrator for RupeeWrapped. "
        "You ONLY receive anonymized, PII-free aggregate numbers. Never invent numbers. "
        "Return strict JSON with keys: pulse_line, winter_line, obsession_line, "
        "anomaly_line, subscription_line, archetype_roast, action_tip. "
        "Keep every line punchy, under 22 words, and Indian-context friendly (₹)."
    )

    if provider == "gemini":
        api_key = os.getenv("GEMINI_API_KEY", "").strip()
        if not api_key:
            return None, "deterministic-fallback"
        from strands.models.gemini import GeminiModel

        model = GeminiModel(
            client_args={"api_key": api_key},
            model_id=os.getenv("GEMINI_MODEL_ID", "gemini-2.5-flash"),
            params={"temperature": 0.6, "max_output_tokens": 500},
        )
        return Agent(model=model, system_prompt=system_prompt), "strands-gemini"

    if provider == "openai":
        api_key = os.getenv("OPENAI_API_KEY", "").strip()
        if not api_key:
            return None, "deterministic-fallback"
        from strands.models.openai import OpenAIModel

        model = OpenAIModel(
            client_args={"api_key": api_key},
            model_id=os.getenv("OPENAI_MODEL_ID", "gpt-4o-mini"),
            params={"temperature": 0.6, "max_tokens": 500},
        )
        return Agent(model=model, system_prompt=system_prompt), "strands-openai"

    if provider == "bedrock":
        return Agent(system_prompt=system_prompt), "strands-bedrock"

    return None, "deterministic-fallback"


def generate_story_copy(metrics: WrappedMetrics) -> StoryCopy:
    """Generate story card lines using AWS Strands Agents or safe fallback."""
    agent, provider_label = _build_strands_agent()
    if agent is None:
        return _fallback_story(metrics)

    payload = {
        "total_spent_inr": metrics.total_spent,
        "transaction_count": metrics.transaction_count,
        "longest_zero_spend_streak_days": metrics.longest_zero_spend_streak_days,
        "top_merchant": metrics.top_merchant,
        "top_merchant_count": metrics.top_merchant_count,
        "top_merchant_total_inr": metrics.top_merchant_total,
        "december_total_inr": metrics.december_total,
        "winter_surge_multiplier": metrics.winter_surge_multiplier,
        "peak_spend_hour": metrics.peak_spend_hour,
        "anomaly": metrics.anomaly.model_dump() if metrics.anomaly else None,
        "subscriptions_count": len(metrics.subscriptions),
        "potential_annual_savings_inr": metrics.potential_annual_savings,
        "archetype_title": metrics.archetype_title,
    }

    try:
        raw = str(agent(f"Generate the JSON Wrapped lines for these verified stats:\n{json.dumps(payload)}"))
        match = re.search(r"\{.*\}", raw, re.DOTALL)
        if not match:
            return _fallback_story(metrics)
        parsed = json.loads(match.group(0))
        return StoryCopy(provider_used=provider_label, **parsed)
    except Exception:
        return _fallback_story(metrics)
