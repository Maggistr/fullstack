from datetime import date, datetime, timedelta, timezone

from app import crud, models, security

from .conftest import COOKIE, MEETING, PASSWORD, login, login_tokens, make_task, post_logout, post_refresh, register

NEW_PASSWORD = "brand-new-pass-2"


def sign_in(client, email, password=PASSWORD):
    """Регистрирует (если нужно) и входит; возвращает (заголовки, refresh token)."""
    register(client, email)
    tokens = login_tokens(client, email, password)
    return {"Authorization": f"Bearer {tokens['access_token']}"}, tokens["refresh_token"]


def refresh(client, refresh_token):
    return post_refresh(client, refresh_token)


# ---------- доступ ----------
def test_profile_endpoints_require_auth(anon):
    for method, url in [
        ("get", "/users/me"),
        ("patch", "/users/me"),
        ("post", "/users/me/password"),
        ("get", "/users/me/stats"),
        ("get", "/users/me/sessions"),
        ("delete", "/users/me/sessions"),
        ("delete", "/users/me/sessions/1"),
    ]:
        assert getattr(anon, method)(url).status_code == 401, (method, url)


# ---------- профиль ----------
def test_read_profile(client):
    body = client.get("/users/me").json()
    assert body["email"] == "alice@example.com"
    assert body["name"] == "Тестовый Пользователь"
    assert body["created_at"]
    assert "password" not in body and "password_hash" not in body


def test_auth_me_also_returns_registration_date(client):
    assert client.get("/auth/me").json()["created_at"]


def test_update_name(client):
    response = client.patch("/users/me", json={"name": "  Анна Иванова  "})
    assert response.status_code == 200
    assert response.json()["name"] == "Анна Иванова"
    assert client.get("/auth/me").json()["name"] == "Анна Иванова"


def test_update_profile_validation(client):
    assert client.patch("/users/me", json={"name": "А"}).status_code == 422
    assert client.patch("/users/me", json={"name": None}).status_code == 422
    assert client.patch("/users/me", json={"email": "not-an-email"}).status_code == 422
    assert client.patch("/users/me", json={}).status_code == 422


def test_change_email_requires_current_password(anon):
    headers, _ = sign_in(anon, "a@example.com")

    no_password = anon.patch("/users/me", json={"email": "New@Example.com"}, headers=headers)
    wrong = anon.patch("/users/me", json={"email": "new@example.com", "current_password": "wrong-pass-1"}, headers=headers)
    # 400, а не 401: иначе клиент решил бы, что сессия недействительна
    assert no_password.status_code == wrong.status_code == 400
    assert anon.get("/users/me", headers=headers).json()["email"] == "a@example.com"

    ok = anon.patch("/users/me", json={"email": "New@Example.com", "current_password": PASSWORD}, headers=headers)
    assert ok.status_code == 200
    assert ok.json()["email"] == "new@example.com"
    assert login(anon, "new@example.com").status_code == 200
    assert login(anon, "a@example.com").status_code == 401


def test_change_email_to_taken_is_409(anon):
    sign_in(anon, "taken@example.com")
    headers, _ = sign_in(anon, "a@example.com")
    response = anon.patch("/users/me", json={"email": "taken@example.com", "current_password": PASSWORD}, headers=headers)
    assert response.status_code == 409
    assert "уже существует" in response.json()["detail"]


def test_same_email_is_not_a_change(anon):
    headers, _ = sign_in(anon, "a@example.com")
    # email не меняется, значит пароль не нужен
    response = anon.patch("/users/me", json={"email": "A@example.com", "name": "Новое Имя"}, headers=headers)
    assert response.status_code == 200
    assert response.json()["email"] == "a@example.com"
    assert response.json()["name"] == "Новое Имя"


# ---------- смена пароля ----------
def test_change_password_success(anon):
    headers, _ = sign_in(anon, "a@example.com")
    response = anon.post(
        "/users/me/password", json={"current_password": PASSWORD, "new_password": NEW_PASSWORD}, headers=headers
    )
    assert response.status_code == 204
    assert login(anon, "a@example.com", PASSWORD).status_code == 401
    assert login(anon, "a@example.com", NEW_PASSWORD).status_code == 200


def test_change_password_rejects_bad_input(anon):
    headers, _ = sign_in(anon, "a@example.com")
    url = "/users/me/password"
    wrong = anon.post(url, json={"current_password": "wrong-pass-1", "new_password": NEW_PASSWORD}, headers=headers)
    same = anon.post(url, json={"current_password": PASSWORD, "new_password": PASSWORD}, headers=headers)
    short = anon.post(url, json={"current_password": PASSWORD, "new_password": "short"}, headers=headers)
    assert wrong.status_code == 400 and "Неверный текущий пароль" in wrong.json()["detail"]
    assert same.status_code == 400
    assert short.status_code == 422
    assert login(anon, "a@example.com", PASSWORD).status_code == 200  # пароль не изменился


def test_change_password_ends_other_sessions_but_keeps_current(anon):
    register(anon, "a@example.com")
    here = login_tokens(anon, "a@example.com")
    elsewhere = login_tokens(anon, "a@example.com")
    headers = {"Authorization": f"Bearer {here['access_token']}"}

    anon.post("/users/me/password", json={"current_password": PASSWORD, "new_password": NEW_PASSWORD}, headers=headers)

    assert refresh(anon, elsewhere["refresh_token"]).status_code == 401  # другое устройство разлогинено
    assert refresh(anon, here["refresh_token"]).status_code == 200  # текущая сессия работает


def test_password_hash_is_updated_in_db(anon, session_factory):
    headers, _ = sign_in(anon, "a@example.com")
    with session_factory() as db:
        before = db.query(models.User).one().password_hash
    anon.post("/users/me/password", json={"current_password": PASSWORD, "new_password": NEW_PASSWORD}, headers=headers)
    with session_factory() as db:
        after = db.query(models.User).one().password_hash
    assert after != before and after.startswith("$argon2id$") and NEW_PASSWORD not in after


# ---------- сессии ----------
def test_sessions_list_marks_current(anon):
    register(anon, "a@example.com")
    first = login_tokens(anon, "a@example.com")
    second = login_tokens(anon, "a@example.com")
    headers = {"Authorization": f"Bearer {second['access_token']}"}

    sessions = anon.get("/users/me/sessions", headers=headers).json()
    assert len(sessions) == 2
    assert [s["current"] for s in sessions].count(True) == 1
    assert sessions[0]["current"] is True  # самая новая сессия — вторая, и она текущая
    assert all(s["expires_at"] and s["created_at"] for s in sessions)
    assert first["refresh_token"] not in str(sessions)  # токены в ответ не попадают


def test_refresh_rotation_keeps_one_row_per_session(anon):
    register(anon, "a@example.com")
    tokens = login_tokens(anon, "a@example.com")
    rotated = refresh(anon, tokens["refresh_token"]).json()
    headers = {"Authorization": f"Bearer {rotated['access_token']}"}

    sessions = anon.get("/users/me/sessions", headers=headers).json()
    assert len(sessions) == 1 and sessions[0]["current"] is True


def test_revoke_one_session(anon):
    register(anon, "a@example.com")
    here = login_tokens(anon, "a@example.com")
    elsewhere = login_tokens(anon, "a@example.com")
    headers = {"Authorization": f"Bearer {here['access_token']}"}

    other = next(s for s in anon.get("/users/me/sessions", headers=headers).json() if not s["current"])
    assert anon.delete(f"/users/me/sessions/{other['id']}", headers=headers).status_code == 204

    assert refresh(anon, elsewhere["refresh_token"]).status_code == 401
    assert [s["current"] for s in anon.get("/users/me/sessions", headers=headers).json()] == [True]


def test_revoke_unknown_or_foreign_session_is_404(anon):
    headers_a, _ = sign_in(anon, "a@example.com")
    headers_b, refresh_b = sign_in(anon, "b@example.com")
    foreign = anon.get("/users/me/sessions", headers=headers_b).json()[0]["id"]

    assert anon.delete("/users/me/sessions/99999", headers=headers_a).status_code == 404
    assert anon.delete(f"/users/me/sessions/{foreign}", headers=headers_a).status_code == 404
    assert refresh(anon, refresh_b).status_code == 200  # сессия b осталась


def test_revoke_other_sessions_keeps_current(anon):
    register(anon, "a@example.com")
    here = login_tokens(anon, "a@example.com")
    others = [login_tokens(anon, "a@example.com") for _ in range(2)]
    headers = {"Authorization": f"Bearer {here['access_token']}"}

    assert anon.delete("/users/me/sessions", headers=headers).status_code == 204

    assert all(refresh(anon, t["refresh_token"]).status_code == 401 for t in others)
    assert refresh(anon, here["refresh_token"]).status_code == 200
    # у разных пользователей сессии независимы
    headers_b, refresh_b = sign_in(anon, "b@example.com")
    anon.delete("/users/me/sessions", headers=headers)
    assert refresh(anon, refresh_b).status_code == 200


def test_expired_sessions_are_not_listed(anon, session_factory):
    expired_headers, _ = sign_in(anon, "a@example.com")
    headers, _ = sign_in(anon, "a@example.com")
    with session_factory() as db:
        row = db.query(models.RefreshToken).order_by(models.RefreshToken.id).first()
        row.expires_at = datetime.now(timezone.utc) - timedelta(minutes=1)
        db.commit()
    sessions = anon.get("/users/me/sessions", headers=headers).json()
    assert len(sessions) == 1
    assert sessions[0]["current"] is True
    # access token просроченной сессии больше не даёт доступа
    assert anon.get("/auth/me", headers=expired_headers).status_code == 401


# ---------- статистика ----------
def test_stats_for_new_user_are_zero(client):
    assert client.get("/users/me/stats").json() == {
        "meetings": 0,
        "tasks_total": 0,
        "tasks_by_status": {"in_progress": 0, "done": 0, "postponed": 0},
        "tasks_overdue": 0,
        "next_deadline": None,
    }


def test_stats_count_tasks_and_overdue(client):
    today = date.today()
    m1 = client.post("/meetings", json=MEETING).json()
    m2 = client.post("/meetings", json={**MEETING, "title": "Второе"}).json()
    make_task(client, m1["id"], deadline=str(today - timedelta(days=3)))  # просрочена
    make_task(client, m1["id"], deadline=str(today - timedelta(days=1)), status="done")  # готова, не просрочена
    make_task(client, m2["id"], deadline=str(today + timedelta(days=7)), status="postponed")
    make_task(client, m2["id"], deadline=str(today + timedelta(days=2)))

    stats = client.get("/users/me/stats").json()
    assert stats["meetings"] == 2
    assert stats["tasks_total"] == 4
    assert stats["tasks_by_status"] == {"in_progress": 2, "done": 1, "postponed": 1}
    assert stats["tasks_overdue"] == 1
    assert stats["next_deadline"] == str(today + timedelta(days=2))


def test_stats_ignore_other_users_data(client, other_client):
    meeting = other_client.post("/meetings", json=MEETING).json()
    make_task(other_client, meeting["id"], deadline="2020-01-01")
    stats = client.get("/users/me/stats").json()
    assert stats["meetings"] == 0 and stats["tasks_total"] == 0 and stats["tasks_overdue"] == 0
    assert other_client.get("/users/me/stats").json()["tasks_overdue"] == 1


# ---------- отзыв сессии действует сразу ----------
def _two_sessions(anon):
    register(anon, "s@example.com")
    first = login_tokens(anon, "s@example.com")
    second = login_tokens(anon, "s@example.com")
    return first, second


def _auth(tokens):
    return {"Authorization": f"Bearer {tokens['access_token']}"}


def _other_id(anon, tokens):
    sessions = anon.get("/users/me/sessions", headers=_auth(tokens)).json()
    return next(s["id"] for s in sessions if not s["current"])


def test_revoked_session_access_token_is_rejected(anon):
    first, second = _two_sessions(anon)
    anon.delete(f"/users/me/sessions/{_other_id(anon, first)}", headers=_auth(first))
    assert anon.get("/auth/me", headers=_auth(second)).status_code == 401
    assert anon.get("/auth/me", headers=_auth(first)).status_code == 200


def test_access_token_is_rejected_after_logout(anon):
    first, _ = _two_sessions(anon)
    post_logout(anon, first["refresh_token"])
    assert anon.get("/meetings", headers=_auth(first)).status_code == 401


def test_revoke_by_id_still_works_after_target_refreshed(anon):
    first, second = _two_sessions(anon)
    target = _other_id(anon, first)
    rotated = post_refresh(anon, second["refresh_token"]).cookies.get(COOKIE)
    assert anon.delete(f"/users/me/sessions/{target}", headers=_auth(first)).status_code == 204
    assert post_refresh(anon, rotated).status_code == 401


def test_password_change_from_stale_tab_keeps_own_session(anon):
    register(anon, "s@example.com")
    tab_a = login_tokens(anon, "s@example.com")
    cookie = post_refresh(anon, tab_a["refresh_token"]).cookies.get(COOKIE)  # другая вкладка обновила cookie
    changed = anon.post(
        "/users/me/password",
        headers=_auth(tab_a),
        json={"current_password": PASSWORD, "new_password": PASSWORD + "-new"},
    )
    assert changed.status_code == 204
    assert post_refresh(anon, cookie).status_code == 200


def test_reused_token_does_not_clear_cookie(anon):
    register(anon, "s@example.com")
    token = login_tokens(anon, "s@example.com")["refresh_token"]
    post_refresh(anon, token)
    again = post_refresh(anon, token)
    assert again.status_code == 401
    assert "set-cookie" not in again.headers


def test_rotation_succeeds_only_once(session_factory, anon):
    register(anon, "s@example.com")
    token = login_tokens(anon, "s@example.com")["refresh_token"]
    with session_factory() as db:
        old = security.hash_refresh_token(token)
        row = crud.get_refresh_token(db, old)
        session_id, expires = row.id, security.refresh_token_expiry()
        assert crud.rotate_refresh_token(db, session_id, old, "a" * 64, expires)
        assert not crud.rotate_refresh_token(db, session_id, old, "b" * 64, expires)
