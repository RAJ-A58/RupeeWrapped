"""AWS DynamoDB + S3 storage adapter (supports LocalStack locally or real AWS)."""

from __future__ import annotations

import json
import logging
import os
from decimal import Decimal
from typing import Any

import boto3
from botocore.config import Config
from botocore.exceptions import BotoCoreError, ClientError

from backend.models import WrappedResponse

_MEMORY_STORE: dict[str, dict[str, Any]] = {}


def _to_dynamo(value: Any) -> Any:
    if isinstance(value, float):
        return Decimal(str(round(value, 4)))
    if isinstance(value, dict):
        return {k: _to_dynamo(v) for k, v in value.items()}
    if isinstance(value, list):
        return [_to_dynamo(v) for v in value]
    return value


def _from_dynamo(value: Any) -> Any:
    if isinstance(value, Decimal):
        return int(value) if value % 1 == 0 else float(value)
    if isinstance(value, dict):
        return {k: _from_dynamo(v) for k, v in value.items()}
    if isinstance(value, list):
        return [_from_dynamo(v) for v in value]
    return value


def _aws_enabled() -> bool:
    return os.getenv("USE_AWS_STORAGE", "false").strip().lower() == "true"


def _boto_kwargs() -> dict[str, Any]:
    kwargs: dict[str, Any] = {
        "region_name": os.getenv("AWS_REGION", "ap-south-1"),
        "config": Config(connect_timeout=2, read_timeout=5, retries={"max_attempts": 1}),
    }
    endpoint = os.getenv("AWS_ENDPOINT_URL", "").strip()
    if endpoint:
        kwargs["endpoint_url"] = endpoint
    return kwargs


def save_wrapped_session(response: WrappedResponse) -> bool:
    """Persist Wrapped result to DynamoDB & S3 (with memory fallback)."""
    payload = response.model_dump()
    _MEMORY_STORE[response.session_id] = payload

    if not _aws_enabled():
        return False

    table_name = os.getenv("DYNAMODB_TABLE", "rupee_wrapped_sessions")
    region = os.getenv("AWS_REGION", "ap-south-1")
    try:
        dynamo = boto3.resource("dynamodb", **_boto_kwargs())
        existing = [t.name for t in dynamo.tables.all()]
        if table_name not in existing:
            dynamo.meta.client.create_table(
                TableName=table_name,
                KeySchema=[{"AttributeName": "session_id", "KeyType": "HASH"}],
                AttributeDefinitions=[{"AttributeName": "session_id", "AttributeType": "S"}],
                BillingMode="PAY_PER_REQUEST",
            )
            dynamo.meta.client.get_waiter("table_exists").wait(TableName=table_name)
        table = dynamo.Table(table_name)

        table.put_item(Item=_to_dynamo(payload))

        bucket = os.getenv("S3_BUCKET", "rupee-wrapped-uploads")
        s3 = boto3.client("s3", **_boto_kwargs())
        buckets = [b["Name"] for b in s3.list_buckets().get("Buckets", [])]
        if bucket not in buckets:
            if region == "us-east-1":
                s3.create_bucket(Bucket=bucket)
            else:
                s3.create_bucket(
                    Bucket=bucket,
                    CreateBucketConfiguration={"LocationConstraint": region},
                )
        s3.put_object(
            Bucket=bucket,
            Key=f"sessions/{response.session_id}.json",
            Body=json.dumps(payload, default=str).encode("utf-8"),
            ContentType="application/json",
        )
        return True
    except (BotoCoreError, ClientError, Exception) as exc:
        logging.getLogger(__name__).warning("AWS storage save failed: %s", exc)
        return False


def get_wrapped_session(session_id: str) -> dict[str, Any] | None:
    """Fetch a previously computed Wrapped session from memory or DynamoDB."""
    if session_id in _MEMORY_STORE:
        return _MEMORY_STORE[session_id]

    if not _aws_enabled():
        return None

    table_name = os.getenv("DYNAMODB_TABLE", "rupee_wrapped_sessions")
    try:
        dynamo = boto3.resource("dynamodb", **_boto_kwargs())
        table = dynamo.Table(table_name)
        resp = table.get_item(Key={"session_id": session_id})
        item = resp.get("Item")
        if item:
            parsed = _from_dynamo(item)
            _MEMORY_STORE[session_id] = parsed
            return parsed
    except (BotoCoreError, ClientError, Exception):
        return None
    return None
