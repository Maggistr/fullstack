from fastapi import Depends, HTTPException, Request, status
from fastapi.security import OAuth2PasswordBearer
from sqlalchemy.orm import Session

from . import crud, models, security
from .config import settings
from .database import get_db

# tokenUrl нужен для кнопки Authorize в Swagger UI
# auto_error=False: ответ 401 на русском формируем сами
oauth2_scheme = OAuth2PasswordBearer(tokenUrl="/auth/login", auto_error=False)


def unauthorized(detail: str, headers: dict[str, str] | None = None) -> HTTPException:
    return HTTPException(
        status.HTTP_401_UNAUTHORIZED,
        detail,
        headers={"WWW-Authenticate": "Bearer", **(headers or {})},
    )


def check_origin(request: Request) -> None:
    """Защита от CSRF для маршрутов, которые работают по cookie (обновление токена, выход).

    Браузер всегда добавляет заголовок Origin к таким запросам. Если он есть, источник должен быть
    адресом нашего frontend (CORS_ORIGINS) или самого API (например, Swagger UI). Запросы без Origin
    (curl, тесты) не из браузера и под CSRF не попадают. Вторая линия защиты — SameSite у cookie.
    """
    origin = request.headers.get("origin")
    if origin is None:
        return
    allowed = {*settings.cors_origins_list, str(request.base_url).rstrip("/")}
    if origin not in allowed:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Запрос с недопустимого источника (Origin)")


def get_current_session(
    token: str | None = Depends(oauth2_scheme), db: Session = Depends(get_db)
) -> models.RefreshToken:
    """Сессия, для которой выдан access token. Отозванная или истёкшая сессия не даёт доступа,
    даже если срок самого токена ещё не вышел."""
    if not token:
        raise unauthorized("Требуется авторизация")
    try:
        claims = security.decode_access_claims(token)
    except security.TokenError as e:
        raise unauthorized(e.message) from None
    session = db.get(models.RefreshToken, claims.session_id)
    if session is None or session.user_id != claims.user_id or not crud.is_session_active(session):
        raise unauthorized("Сессия завершена")
    return session


def get_current_session_id(session: models.RefreshToken = Depends(get_current_session)) -> int:
    return session.id


def get_current_user(
    session: models.RefreshToken = Depends(get_current_session), db: Session = Depends(get_db)
) -> models.User:
    user = crud.get_user(db, session.user_id)
    if user is None:
        raise unauthorized("Пользователь не найден")
    return user
