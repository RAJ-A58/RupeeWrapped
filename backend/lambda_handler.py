"""AWS Lambda entrypoint via Mangum for SAM / API Gateway deployment."""

from mangum import Mangum

from backend.main import app

handler = Mangum(app)
