from datetime import datetime, timedelta, timezone

import jwt
import pytest
from pydantic import ValidationError

from app import models, security
from app.config import Settings, settings

from .conftest import (
    COOKIE,
    MEETING,
    PASSWORD,
    login,
    login_tokens,
    make_task,
    post_logout,
    post_refresh,
    register,
)

ALLOWED_ORIGIN = "http://localhost:5173"


def set_cookie_headers(response):
    return response.headers.get_list("set-cookie")


def refresh_cookie_line(response):
    lines = [h for h in set_cookie_headers(response) if h.startswith(f"{COOKIE}=")]
    assert len(lines) == 1, set_cookie_headers(response)
    return lines[0]


# ---------- регистрация ----------
def test_register_returns_user_without_password(anon):
    response = register(anon, "New@Example.com")
    assert response.status_code == 201
    body = response.json()
    assert body["email"] == "new@example.com"  # email приводится к нижнему регистру
    assert "password" not in body and "password_hash" not in body


def test_register_duplicate_email_is_409(anon):
    assert register(anon, "a@example.com").status_code == 201
    response = register(anon, "A@example.com")
    assert response.status_code == 409
    assert "уже существует" in response.json()["detail"]


def test_register_invalid_data_is_422(anon):
    assert register(anon, "not-an-email").status_code == 422
    assert register(anon, "a@example.com", password="short").status_code == 422
    assert register(anon, "a@example.com", name=" ").status_code == 422


def test_password_is_stored_as_argon2_hash(anon, session_factory):
    register(anon, "a@example.com")
    with session_factory() as db:
        user = db.query(models.User).one()
    assert user.password_hash != PASSWORD
    assert user.password_hash.startswith("$argon2id$")
    assert PASSWORD not in user.password_hash


# ---------- вход и cookie ----------
def test_login_returns_access_token_in_body_and_refresh_token_in_cookie(anon):
    register(anon, "a@example.com")
    response = login(anon, "a@example.com")
    assert response.status_code == 200
    body = response.json()
    assert set(body) == {"access_token", "token_type", "expires_in"}  # refresh token в теле нет
    assert body["token_type"] == "bearer"
    assert body["expires_in"] == settings.access_token_expire_minutes * 60
    cookie = response.cookies.get(COOKIE)
    assert cookie and cookie != body["access_token"]
    assert cookie not in response.text


def test_refresh_cookie_has_safe_attributes(anon):
    register(anon, "a@example.com")
    line = refresh_cookie_line(login(anon, "a@example.com"))
    assert "HttpOnly" in line  # недоступна из JavaScript
    assert "SameSite=lax" in line
    assert "Path=/auth" in line  # уходит только на /auth/*
    assert f"Max-Age={settings.refresh_token_expire_days * 24 * 3600}" in line
    assert "Secure" not in line  # в разработке по http; в production включается COOKIE_SECURE


def test_cookie_is_marked_secure_when_configured(anon, monkeypatch):
    monkeypatch.setattr(settings, "cookie_secure", True)
    monkeypatch.setattr(settings, "cookie_samesite", "strict")
    register(anon, "a@example.com")
    line = refresh_cookie_line(login(anon, "a@example.com"))
    assert "Secure" in line and "SameSite=strict" in line and "HttpOnly" in line


def test_samesite_none_requires_secure():
    base = dict(postgres_user="u", postgres_password="p", postgres_db="d", jwt_secret_key="k" * 32)
    with pytest.raises(ValidationError):
        Settings(**base, cookie_samesite="none", cookie_secure=False)
    assert Settings(**base, cookie_samesite="none", cookie_secure=True).cookie_samesite == "none"


def test_production_requires_secure_cookie():
    """Опасная конфигурация не должна запускаться: в production cookie обязана быть Secure."""
    base = dict(postgres_user="u", postgres_password="p", postgres_db="d", jwt_secret_key="k" * 32)
    with pytest.raises(ValidationError, match="COOKIE_SECURE"):
        Settings(**base, app_env="production", cookie_secure=False)
    assert Settings(**base, app_env="production", cookie_secure=True).app_env == "production"
    # в разработке по http Secure включать не обязательно
    dev = Settings(**base)
    assert dev.app_env == "development" and dev.cookie_secure is False


def test_unknown_app_env_is_rejected():
    base = dict(postgres_user="u", postgres_password="p", postgres_db="d", jwt_secret_key="k" * 32)
    with pytest.raises(ValidationError):
        Settings(**base, app_env="prod")  # опечатка не должна молча отключать проверки


def test_access_token_is_jwt_with_expiry(anon):
    register(anon, "a@example.com")
    token = login_tokens(anon, "a@example.com")["access_token"]
    payload = jwt.decode(token, settings.jwt_secret_key, algorithms=["HS256"])
    assert payload["type"] == "access"
    assert 0 < payload["exp"] - payload["iat"] <= settings.access_token_expire_minutes * 60


def test_login_wrong_credentials_is_401_and_sets_no_cookie(anon):
    register(anon, "a@example.com")
    wrong_password = login(anon, "a@example.com", "wrong-password-1")
    unknown_user = login(anon, "nobody@example.com")
    assert wrong_password.status_code == unknown_user.status_code == 401
    # Сообщения одинаковы: по ним нельзя узнать, зарегистрирован ли email
    assert wrong_password.json() == unknown_user.json()
    assert not set_cookie_headers(wrong_password) and not set_cookie_headers(unknown_user)


# ---------- защита маршрутов ----------
def test_health_and_auth_endpoints_are_public(anon):
    assert anon.get("/health").status_code == 200
    assert register(anon, "a@example.com").status_code == 201


def test_private_endpoints_require_token(anon):
    for method, url in [
        ("get", "/meetings"),
        ("post", "/meetings"),
        ("get", "/meetings/1"),
        ("get", "/tasks"),
        ("post", "/tasks"),
        ("patch", "/tasks/1"),
        ("delete", "/tasks/1"),
        ("get", "/auth/me"),
    ]:
        response = getattr(anon, method)(url)
        assert response.status_code == 401, (method, url)
        assert response.headers["www-authenticate"] == "Bearer"


def test_me_returns_current_user(client):
    response = client.get("/auth/me")
    assert response.status_code == 200
    assert response.json()["email"] == "alice@example.com"


def test_refresh_cookie_alone_does_not_authorize_api_requests(anon):
    register(anon, "a@example.com")
    token = login_tokens(anon, "a@example.com")["refresh_token"]
    # Cookie уходит только на /auth/*, а API ждёт заголовок Authorization
    assert anon.get("/auth/me", headers={"Cookie": f"{COOKIE}={token}"}).status_code == 401


def test_garbage_token_is_401(anon):
    response = anon.get("/auth/me", headers={"Authorization": "Bearer not.a.jwt"})
    assert response.status_code == 401


def test_expired_access_token_is_401(anon):
    register(anon, "a@example.com")
    now = datetime.now(timezone.utc)
    token = jwt.encode(
        {"sub": "1", "type": "access", "iat": now - timedelta(hours=1), "exp": now - timedelta(minutes=1), "sid": 1},
        settings.jwt_secret_key,
        algorithm="HS256",
    )
    response = anon.get("/auth/me", headers={"Authorization": f"Bearer {token}"})
    assert response.status_code == 401
    assert "истёк" in response.json()["detail"]


def test_token_signed_with_other_key_is_401(anon):
    register(anon, "a@example.com")
    now = datetime.now(timezone.utc)
    token = jwt.encode({"sub": "1", "type": "access", "exp": now + timedelta(minutes=5)}, "x" * 40, algorithm="HS256")
    assert anon.get("/auth/me", headers={"Authorization": f"Bearer {token}"}).status_code == 401


def test_unsigned_alg_none_token_is_401(anon):
    register(anon, "a@example.com")
    now = datetime.now(timezone.utc)
    token = jwt.encode({"sub": "1", "type": "access", "exp": now + timedelta(minutes=5)}, None, algorithm="none")
    assert anon.get("/auth/me", headers={"Authorization": f"Bearer {token}"}).status_code == 401


def test_refresh_token_cannot_be_used_as_access_token(anon):
    register(anon, "a@example.com")
    refresh_token = login_tokens(anon, "a@example.com")["refresh_token"]
    response = anon.get("/auth/me", headers={"Authorization": f"Bearer {refresh_token}"})
    assert response.status_code == 401


def test_other_token_type_is_rejected(anon):
    register(anon, "a@example.com")
    now = datetime.now(timezone.utc)
    token = jwt.encode(
        {"sub": "1", "type": "refresh", "exp": now + timedelta(minutes=5)}, settings.jwt_secret_key, algorithm="HS256"
    )
    assert anon.get("/auth/me", headers={"Authorization": f"Bearer {token}"}).status_code == 401


# ---------- обновление токена (refresh из cookie) ----------
def test_refresh_issues_new_access_token_and_rotates_cookie(anon):
    register(anon, "a@example.com")
    first = login_tokens(anon, "a@example.com")

    response = post_refresh(anon, first["refresh_token"])
    assert response.status_code == 200
    assert set(response.json()) == {"access_token", "token_type", "expires_in"}
    new_cookie = response.cookies.get(COOKIE)
    assert new_cookie and new_cookie != first["refresh_token"]
    assert "HttpOnly" in refresh_cookie_line(response)

    me = anon.get("/auth/me", headers={"Authorization": f"Bearer {response.json()['access_token']}"})
    assert me.status_code == 200

    # Использованный refresh token отозван
    again = post_refresh(anon, first["refresh_token"])
    assert again.status_code == 401
    assert "Некорректный" in again.json()["detail"]
    # а новый работает
    assert post_refresh(anon, new_cookie).status_code == 200


def test_refresh_without_cookie_is_401(anon):
    response = anon.post("/auth/refresh")
    assert response.status_code == 401
    assert "требуется вход" in response.json()["detail"]


def test_refresh_ignores_token_sent_in_body(anon):
    register(anon, "a@example.com")
    token = login_tokens(anon, "a@example.com")["refresh_token"]
    fresh = anon.__class__(anon.app)  # клиент без cookie
    assert fresh.post("/auth/refresh", json={"refresh_token": token}).status_code == 401
    assert post_refresh(fresh, token).status_code == 200


def test_failed_refresh_asks_browser_to_delete_cookie(anon):
    register(anon, "a@example.com")
    token = login_tokens(anon, "a@example.com")["refresh_token"]
    post_logout(anon, token)
    response = post_refresh(anon, token)
    assert response.status_code == 401
    line = refresh_cookie_line(response)
    assert "Max-Age=0" in line and "Path=/auth" in line


def test_refresh_with_unknown_token_is_401(anon):
    assert post_refresh(anon, "unknown").status_code == 401


def test_refresh_with_access_token_is_401(anon):
    register(anon, "a@example.com")
    tokens = login_tokens(anon, "a@example.com")
    assert post_refresh(anon, tokens["access_token"]).status_code == 401


def test_refresh_with_expired_token_is_401(anon, session_factory):
    register(anon, "a@example.com")
    token = login_tokens(anon, "a@example.com")["refresh_token"]
    with session_factory() as db:
        row = db.query(models.RefreshToken).one()
        row.expires_at = datetime.now(timezone.utc) - timedelta(seconds=1)
        db.commit()
    response = post_refresh(anon, token)
    assert response.status_code == 401
    assert "истёк" in response.json()["detail"]


def test_refresh_tokens_are_stored_hashed(anon, session_factory):
    register(anon, "a@example.com")
    token = login_tokens(anon, "a@example.com")["refresh_token"]
    with session_factory() as db:
        row = db.query(models.RefreshToken).one()
    assert row.token_hash == security.hash_refresh_token(token)
    assert token not in row.token_hash


# ---------- защита от CSRF: проверка Origin ----------
def test_refresh_from_foreign_origin_is_rejected_and_token_survives(anon):
    register(anon, "a@example.com")
    token = login_tokens(anon, "a@example.com")["refresh_token"]

    evil = post_refresh(anon, token, Origin="https://evil.example.com")
    assert evil.status_code == 403
    assert "Origin" in evil.json()["detail"]
    assert not set_cookie_headers(evil)  # cookie не трогаем
    assert post_refresh(anon, token).status_code == 200  # токен не израсходован


def test_refresh_allowed_from_frontend_and_from_api_origin(anon):
    register(anon, "a@example.com")
    first = login_tokens(anon, "a@example.com")["refresh_token"]
    second = post_refresh(anon, first, Origin=ALLOWED_ORIGIN)
    assert second.status_code == 200  # адрес frontend из CORS_ORIGINS
    # Тот же источник, что у API (например, Swagger UI на /docs)
    assert post_refresh(anon, second.cookies.get(COOKIE), Origin="http://testserver").status_code == 200


def test_logout_from_foreign_origin_is_rejected_and_session_survives(anon):
    register(anon, "a@example.com")
    token = login_tokens(anon, "a@example.com")["refresh_token"]
    assert post_logout(anon, token, Origin="https://evil.example.com").status_code == 403
    assert post_refresh(anon, token).status_code == 200


def test_cors_allows_credentials_only_for_configured_origins(anon):
    allowed = anon.options(
        "/auth/refresh",
        headers={"Origin": ALLOWED_ORIGIN, "Access-Control-Request-Method": "POST"},
    )
    assert allowed.headers["access-control-allow-origin"] == ALLOWED_ORIGIN
    assert allowed.headers["access-control-allow-credentials"] == "true"

    foreign = anon.options(
        "/auth/refresh",
        headers={"Origin": "https://evil.example.com", "Access-Control-Request-Method": "POST"},
    )
    assert "access-control-allow-origin" not in foreign.headers


# ---------- выход ----------
def test_logout_revokes_only_current_session_and_clears_cookie(anon):
    register(anon, "a@example.com")
    session_1 = login_tokens(anon, "a@example.com")
    session_2 = login_tokens(anon, "a@example.com")

    response = post_logout(anon, session_1["refresh_token"])
    assert response.status_code == 204
    line = refresh_cookie_line(response)
    assert "Max-Age=0" in line and "Path=/auth" in line

    assert post_refresh(anon, session_1["refresh_token"]).status_code == 401
    # другая сессия (например, другое устройство) продолжает работать
    assert post_refresh(anon, session_2["refresh_token"]).status_code == 200


def test_logout_is_idempotent(anon):
    register(anon, "a@example.com")
    token = login_tokens(anon, "a@example.com")["refresh_token"]
    assert post_logout(anon, token).status_code == 204
    assert post_logout(anon, token).status_code == 204
    assert post_logout(anon, "unknown").status_code == 204
    assert anon.__class__(anon.app).post("/auth/logout").status_code == 204  # даже без cookie


# ---------- авторизация: чужие данные ----------
def test_meeting_is_owned_by_creator(client, other_client):
    created = client.post("/meetings", json=MEETING).json()
    url = f"/meetings/{created['id']}"

    assert other_client.get(url).status_code == 403
    assert other_client.patch(url, json={"title": "Взлом"}).status_code == 403
    assert other_client.delete(url).status_code == 403
    # данные не изменились
    assert client.get(url).json()["title"] == MEETING["title"]


def test_meeting_list_contains_only_own(client, other_client):
    client.post("/meetings", json=MEETING)
    other_client.post("/meetings", json={**MEETING, "title": "Чужое"})

    own = client.get("/meetings").json()
    assert [m["title"] for m in own] == [MEETING["title"]]
    assert own[0]["agenda_count"] == 3 and own[0]["decisions_count"] == 1
    assert [m["title"] for m in other_client.get("/meetings").json()] == ["Чужое"]


def test_cannot_create_task_in_foreign_meeting(client, other_client):
    meeting = client.post("/meetings", json=MEETING).json()
    response = make_task(other_client, meeting["id"])
    assert response.status_code == 403
    assert client.get("/tasks").json() == []


def test_tasks_of_other_users_are_hidden_and_protected(client, other_client):
    meeting = client.post("/meetings", json=MEETING).json()
    task = make_task(client, meeting["id"]).json()
    url = f"/tasks/{task['id']}"

    assert other_client.get("/tasks").json() == []
    assert other_client.get("/tasks", params={"meeting_id": meeting["id"]}).json() == []
    assert other_client.get(url).status_code == 403
    assert other_client.patch(url, json={"status": "done"}).status_code == 403
    assert other_client.delete(url).status_code == 403
    assert client.get(url).json()["status"] == "in_progress"


def test_missing_resources_are_still_404_for_authorized_user(client):
    assert client.get("/meetings/9999").status_code == 404
    assert client.get("/tasks/9999").status_code == 404
