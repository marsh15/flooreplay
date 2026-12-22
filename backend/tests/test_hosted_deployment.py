"""Hosted browser access and response-cache boundaries."""
import uuid

import pytest
from fastapi import FastAPI, Request
from fastapi.testclient import TestClient
from pydantic import ValidationError

from flooreplay.api import create_app
from flooreplay.config import Settings, settings
from flooreplay.ratelimit import client_key
from flooreplay.schema_head import SCHEMA_HEAD


@pytest.mark.parametrize("origin", ["*", "https://*.vercel.app", "https://app.vercel.app/", "https://app.vercel.app/path", "http://app.vercel.app"])
def test_hosted_cors_rejects_broad_or_invalid_origins(origin):
    with pytest.raises(ValidationError):
        Settings(cors_origins=[origin])


def test_hosted_browser_preflight_and_cache_headers(monkeypatch):
    origin = "https://floorreplay.vercel.app"
    monkeypatch.setattr(settings, "cors_origins", [origin])
    client = TestClient(create_app("public"))
    response = client.options("/api/v1/auth/login", headers={"Origin": origin, "Access-Control-Request-Method": "POST", "Access-Control-Request-Headers": "authorization,content-type"})
    assert response.status_code == 200
    assert response.headers["access-control-allow-origin"] == origin
    denied = client.options("/api/v1/auth/login", headers={"Origin": "https://untrusted.invalid", "Access-Control-Request-Method": "POST"})
    assert denied.status_code == 400
    assert "access-control-allow-origin" not in denied.headers
    for path in ("/api/v1/health/live", "/api/v1/auth/me"):
        response = client.get(path)
        assert response.headers["cache-control"] == "private, no-store"
        assert response.headers["x-content-type-options"] == "nosniff"


def test_readiness_identifies_application_and_compatible_schema(monkeypatch):
    monkeypatch.setattr(settings, 'build_id', 'readiness-identity-test')
    response = TestClient(create_app()).get('/api/v1/health/ready')
    assert response.status_code == 200
    assert response.json() == {'status': 'ready', 'build_id': 'readiness-identity-test', 'schema_revision': SCHEMA_HEAD}
    assert response.headers['X-Request-ID']


@pytest.mark.parametrize(
    ("configured", "headers", "expected"),
    [
        ("", {"cf-connecting-ip": "203.0.113.7"}, "testclient"),
        ("CF-Connecting-IP", {"cf-connecting-ip": "203.0.113.7"}, "203.0.113.7"),
        ("CF-Connecting-IP", {"x-forwarded-for": "203.0.113.7"}, "testclient"),
        ("CF-Connecting-IP", {"cf-connecting-ip": "not-an-address"}, "testclient"),
        ("CF-Connecting-IP", {"cf-connecting-ip": "203.0.113.7, 198.51.100.1"}, "testclient"),
        ("CF-Connecting-IP", {"cf-connecting-ip": "::ffff:203.0.113.7"}, "203.0.113.7"),
        ("CF-Connecting-IP", {"cf-connecting-ip": "2001:db8:1:2:3:4:5:6"}, "2001:db8:1:2::/64"),
    ],
)
def test_client_identity_comes_only_from_the_configured_header(monkeypatch, configured, headers, expected):
    monkeypatch.setattr(settings, "client_ip_header", configured)
    app = FastAPI()

    @app.get("/")
    def identity(request: Request) -> str:
        return client_key(request)

    assert TestClient(app).get("/", headers=headers).json() == expected


def test_one_visitor_cannot_use_up_every_visitors_sign_ins(monkeypatch):
    monkeypatch.setattr(settings, "client_ip_header", "CF-Connecting-IP")
    client = TestClient(create_app("public"))
    body = {"username": "nobody-" + uuid.uuid4().hex, "password": "wrong-password-value"}
    noisy, quiet = (f"2001:db8:{uuid.uuid4().hex[:4]}:{uuid.uuid4().hex[:4]}::1" for _ in range(2))
    statuses = [client.post("/api/v1/auth/login", json=body, headers={"CF-Connecting-IP": noisy}).status_code for _ in range(11)]
    assert statuses == [401] * 10 + [429]
    assert client.post("/api/v1/auth/login", json=body, headers={"CF-Connecting-IP": quiet}).status_code == 401
