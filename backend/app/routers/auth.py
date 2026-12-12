from fastapi import APIRouter, Cookie, Depends, HTTPException, Response, status
from fastapi.security import OAuth2PasswordRequestForm
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from .. import crud, models, schemas, security
from ..config import settings
from ..database import get_db
from ..dependencies import check_origin, get_current_user, unauthorized

router = APIRouter(prefix="/auth", tags=["auth"])


def _set_refresh_cookie(response: Response, token: str) -> None:
    response.set_cookie(
        key=settings.cookie_name,
        value=token,
        max_age=settings.refresh_token_expire_days * 24 * 3600,
        path=settings.cookie_path,
        httponly=True,  # недоступна из JavaScript
        secure=settings.cookie_secure,
        samesite=settings.cookie_samesite,
    )


def _clear_refresh_cookie(response: Response) -> None:
    response.delete_cookie(
        key=settings.cookie_name,
        path=settings.cookie_path,
        httponly=True,
        secure=settings.cookie_secure,
        samesite=settings.cookie_samesite,
    )


def _refresh_failure(detail: str) -> HTTPException:
    """401 при обновлении: заодно просим браузер удалить негодную cookie."""
    cleared = Response()
    _clear_refresh_cookie(cleared)
    return unauthorized(detail, headers={"set-cookie": cleared.headers["set-cookie"]})


def _issue_tokens(db: Session, user: models.User, response: Response) -> schemas.AccessToken:
    refresh_token = security.generate_refresh_token()
    session = crud.create_refresh_token(
        db,
        user.id,
        security.hash_refresh_token(refresh_token),
        security.refresh_token_expiry(),
    )
    return _token_response(response, user.id, session.id, refresh_token)


def _token_response(response: Response, user_id: int, session_id: int, refresh_token: str) -> schemas.AccessToken:
    _set_refresh_cookie(response, refresh_token)
    return schemas.AccessToken(
        access_token=security.create_access_token(user_id, session_id),
        expires_in=settings.access_token_expire_minutes * 60,
    )


@router.post("/register", response_model=schemas.UserOut, status_code=status.HTTP_201_CREATED)
def register(data: schemas.UserCreate, db: Session = Depends(get_db)):
    if crud.get_user_by_email(db, data.email) is not None:
        raise HTTPException(status.HTTP_409_CONFLICT, "Пользователь с таким email уже существует")
    try:
        return crud.create_user(db, data.email, data.name, security.hash_password(data.password))
    except IntegrityError:  # два одновременных запроса с одним email
        db.rollback()
        raise HTTPException(
            status.HTTP_409_CONFLICT, "Пользователь с таким email уже существует"
        ) from None


@router.post("/login", response_model=schemas.AccessToken)
def login(response: Response, form: OAuth2PasswordRequestForm = Depends(), db: Session = Depends(get_db)):
    """Вход по email и паролю. Поле формы `username` — это email (так требует OAuth2 и Swagger UI).

    Access token возвращается в теле ответа, refresh token — в httpOnly-cookie."""
    user = crud.get_user_by_email(db, form.username)
    if not security.verify_password(form.password, user.password_hash if user else None):
        raise unauthorized("Неверный email или пароль")
    crud.delete_expired_refresh_tokens(db, user.id)
    return _issue_tokens(db, user, response)


@router.post("/refresh", response_model=schemas.AccessToken, dependencies=[Depends(check_origin)])
def refresh(
    response: Response,
    db: Session = Depends(get_db),
    refresh_token: str | None = Cookie(default=None, alias=settings.cookie_name),
):
    """Новый access token по refresh token из cookie. Токен одноразовый: в той же сессии он заменяется
    новым (ротация), а id сессии не меняется."""
    if not refresh_token:
        raise _refresh_failure("Нет refresh token: требуется вход")
    old_hash = security.hash_refresh_token(refresh_token)
    stored = crud.get_refresh_token(db, old_hash)
    if stored is None:
        # Cookie не удаляем: возможно, этот токен только что заменил параллельный запрос,
        # и команда удаления стёрла бы уже выданную новую cookie
        raise unauthorized("Некорректный refresh token")
    if stored.revoked_at is not None:
        raise _refresh_failure("Refresh token отозван")
    if not crud.is_session_active(stored):
        raise _refresh_failure("Срок действия refresh token истёк")

    user = crud.get_user(db, stored.user_id)
    if user is None:
        raise _refresh_failure("Пользователь не найден")
    user_id, session_id = user.id, stored.id
    new_token = security.generate_refresh_token()
    if not crud.rotate_refresh_token(
        db, session_id, old_hash, security.hash_refresh_token(new_token), security.refresh_token_expiry()
    ):
        raise unauthorized("Refresh token уже использован")
    return _token_response(response, user_id, session_id, new_token)


@router.post("/logout", status_code=status.HTTP_204_NO_CONTENT, dependencies=[Depends(check_origin)])
def logout(
    db: Session = Depends(get_db),
    refresh_token: str | None = Cookie(default=None, alias=settings.cookie_name),
):
    """Завершает текущую сессию: её refresh token отзывается, cookie удаляется.
    Запрос идемпотентен: без cookie, с неизвестным или уже отозванным токеном тоже даёт 204."""
    if refresh_token:
        stored = crud.get_refresh_token(db, security.hash_refresh_token(refresh_token))
        if stored is not None:
            crud.revoke_refresh_token(db, stored)
    response = Response(status_code=status.HTTP_204_NO_CONTENT)
    _clear_refresh_cookie(response)
    return response


@router.get("/me", response_model=schemas.UserOut)
def me(user: models.User = Depends(get_current_user)):
    return user
