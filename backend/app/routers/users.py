from fastapi import APIRouter, Depends, HTTPException, Response, status
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from .. import crud, models, schemas, security
from ..database import get_db
from ..dependencies import get_current_session_id, get_current_user

# Личный кабинет: все маршруты приватные и работают только с данными текущего пользователя
router = APIRouter(prefix="/users/me", tags=["profile"])

EMAIL_TAKEN = "Пользователь с таким email уже существует"


@router.get("", response_model=schemas.UserOut)
def read_profile(user: models.User = Depends(get_current_user)):
    return user


@router.patch("", response_model=schemas.UserOut)
def update_profile(
    data: schemas.ProfileUpdate,
    user: models.User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    if data.name is None and data.email is None:
        raise HTTPException(422, "Укажите, что изменить: name или email")

    email = data.email if data.email is not None and data.email != user.email else None
    if email is not None:
        # Смена email — чувствительная операция: подтверждаем паролем.
        # Неверный пароль даёт 400, а не 401: 401 означает «сессия недействительна» и разлогинил бы клиента.
        if not data.current_password or not security.verify_password(data.current_password, user.password_hash):
            raise HTTPException(status.HTTP_400_BAD_REQUEST, "Для смены email введите верный текущий пароль")
        existing = crud.get_user_by_email(db, email)
        if existing is not None and existing.id != user.id:
            raise HTTPException(status.HTTP_409_CONFLICT, EMAIL_TAKEN)
    try:
        return crud.update_user(db, user, data.name, email)
    except IntegrityError:  # два одновременных запроса с одним email
        db.rollback()
        raise HTTPException(status.HTTP_409_CONFLICT, EMAIL_TAKEN) from None


@router.post("/password", status_code=status.HTTP_204_NO_CONTENT)
def change_password(
    data: schemas.PasswordChange,
    user: models.User = Depends(get_current_user),
    session_id: int | None = Depends(get_current_session_id),
    db: Session = Depends(get_db),
):
    """Смена пароля. Остальные сессии завершаются, текущая продолжает работать."""
    if not security.verify_password(data.current_password, user.password_hash):
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Неверный текущий пароль")
    if data.new_password == data.current_password:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Новый пароль должен отличаться от текущего")
    crud.set_password_hash(db, user, security.hash_password(data.new_password))
    crud.revoke_other_sessions(db, user.id, session_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get("/stats", response_model=schemas.UserStats)
def read_stats(user: models.User = Depends(get_current_user), db: Session = Depends(get_db)):
    return crud.user_stats(db, user.id)


@router.get("/sessions", response_model=list[schemas.SessionOut])
def list_sessions(
    user: models.User = Depends(get_current_user),
    session_id: int | None = Depends(get_current_session_id),
    db: Session = Depends(get_db),
):
    sessions = crud.list_active_sessions(db, user.id)
    return [
        schemas.SessionOut(
            id=s.id, created_at=s.created_at, expires_at=s.expires_at, current=s.id == session_id
        )
        for s in sessions
    ]


@router.delete("/sessions", status_code=status.HTTP_204_NO_CONTENT)
def revoke_other_sessions(
    user: models.User = Depends(get_current_user),
    session_id: int | None = Depends(get_current_session_id),
    db: Session = Depends(get_db),
):
    """«Выйти на всех других устройствах»: текущая сессия остаётся."""
    crud.revoke_other_sessions(db, user.id, session_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.delete("/sessions/{target_id}", status_code=status.HTTP_204_NO_CONTENT)
def revoke_session(
    target_id: int,
    user: models.User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    # Чужую сессию не раскрываем: для неё тот же ответ, что и для несуществующей
    session = crud.get_user_session(db, user.id, target_id)
    if session is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, f"Сессия с id={target_id} не найдена")
    crud.revoke_refresh_token(db, session)
    return Response(status_code=status.HTTP_204_NO_CONTENT)
