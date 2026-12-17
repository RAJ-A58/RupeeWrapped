"""AWS DynamoDB + S3 storage adapter (supports LocalStack locally or real AWS)."""

from __future__ import annotations

import json
import os
from decimal import Decimal
from typing import Any

import boto3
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


def _aws_enabled() -> bool:
    return os.getenv("USE_AWS_STORAGE", "false").strip().lower() == "true"


def _boto_kwargs() -> dict[str, Any]:
    kwargs: dict[str, Any] = {"region_name": os.getenv("AWS_REGION", "ap-south-1")}
    endpoint = os.getenv("AWS_ENDPOINT_URL", "").strip()
    if endpoint:
        kwargs["endpoint_url"] = endpoint
    return kwargs


def save_wrapped_session(response: WrappedResponse) -> bool:
    """Persist Wrapped result to DynamoDB (or memory fallback)."""
    payload = response.model_dump()
    _MEMORY_STORE[response.session_id] = payload

    if not _aws_enabled():
        return False

    table_name = os.getenv("DYNAMODB_TABLE", "rupee_wrapped_sessions")
    try:
        dynamo = boto3.resource("dynamodb", **_boto_kwargs())
        existing = [t.name for t in dynamo.tables.all()]
        if table_name not in existing:
            table = dynamo.create_table(
                TableName=table_name,
                KeySchema=[{"AttributeName": "session_id", "KeyType": "HASH"}],
                AttributeDefinitions=[{"AttributeName": "session_id", "AttributeType": "S"}],
                BillingMode="PAY_PER_REQUEST",
            )
            table.wait_until_exists()
        else:
            table = dynamo.Table(table_name)

        table.put_item(Item=_to_dynamo(payload))

        bucket = os.getenv("S3_BUCKET", "rupee-wrapped-uploads")
        s3 = boto3.client("s3", **_boto_kwargs())
        buckets = [b["Name"] for b in s3.list_buckets().get("Buckets", [])]
        if bucket not in buckets:
            s3.create_bucket(
                Bucket=bucket,
                CreateBucketConfiguration={"LocationConstraint": os.getenv("AWS_REGION", "ap-south-1")},
            )
        s3.put_object(
            Bucket=bucket,
            Key=f"sessions/{response.session_id}.json",
            Body=json.dumps(payload, default=str).encode("utf-8"),
            ContentType="application/json",
        )
        return True
    except (BotoCoreError, ClientError, Exception):
        return False


def get_wrapped_session(session_id: str) -> dict[str, Any] | None:
    """Fetch a previously computed Wrapped session."""
    return _MEMORY_STORE.get(session_id)
