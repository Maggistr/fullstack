from datetime import date, datetime, timezone

from sqlalchemy import delete, func, select, update
from sqlalchemy.orm import Session, selectinload

from . import models, schemas


# ---------- Пользователи и сессии ----------
def get_user(db: Session, user_id: int) -> models.User | None:
    return db.get(models.User, user_id)


def get_user_by_email(db: Session, email: str) -> models.User | None:
    return db.scalars(select(models.User).where(models.User.email == email.lower())).first()


def create_user(db: Session, email: str, name: str, password_hash: str) -> models.User:
    user = models.User(email=email.lower(), name=name, password_hash=password_hash)
    db.add(user)
    db.commit()
    db.refresh(user)
    return user


def create_refresh_token(
    db: Session, user_id: int, token_hash: str, expires_at: datetime
) -> models.RefreshToken:
    token = models.RefreshToken(user_id=user_id, token_hash=token_hash, expires_at=expires_at)
    db.add(token)
    db.commit()
    return token


def get_refresh_token(db: Session, token_hash: str) -> models.RefreshToken | None:
    return db.scalars(
        select(models.RefreshToken).where(models.RefreshToken.token_hash == token_hash)
    ).first()


def revoke_refresh_token(db: Session, token: models.RefreshToken) -> None:
    if token.revoked_at is None:
        token.revoked_at = datetime.now(timezone.utc)
        db.commit()


def is_session_active(session: models.RefreshToken) -> bool:
    expires_at = session.expires_at
    if expires_at.tzinfo is None:  # SQLite возвращает время без пояса, PostgreSQL — с поясом
        expires_at = expires_at.replace(tzinfo=timezone.utc)
    return session.revoked_at is None and expires_at > datetime.now(timezone.utc)


def rotate_refresh_token(
    db: Session, session_id: int, old_hash: str, new_hash: str, expires_at: datetime
) -> bool:
    """Заменяет токен сессии одним атомарным UPDATE. False — старый токен уже использован или отозван:
    из нескольких одновременных запросов с одним токеном проходит только один."""
    result = db.execute(
        update(models.RefreshToken)
        .where(
            models.RefreshToken.id == session_id,
            models.RefreshToken.token_hash == old_hash,
            models.RefreshToken.revoked_at.is_(None),
        )
        .values(token_hash=new_hash, expires_at=expires_at)
    )
    db.commit()
    return result.rowcount == 1


def update_user(db: Session, user: models.User, name: str | None, email: str | None) -> models.User:
    if name is not None:
        user.name = name
    if email is not None:
        user.email = email.lower()
    db.commit()
    db.refresh(user)
    return user


def set_password_hash(db: Session, user: models.User, password_hash: str) -> None:
    user.password_hash = password_hash
    db.commit()


def list_active_sessions(db: Session, user_id: int) -> list[models.RefreshToken]:
    return list(
        db.scalars(
            select(models.RefreshToken)
            .where(
                models.RefreshToken.user_id == user_id,
                models.RefreshToken.revoked_at.is_(None),
                models.RefreshToken.expires_at > datetime.now(timezone.utc),
            )
            .order_by(models.RefreshToken.created_at.desc(), models.RefreshToken.id.desc())
        )
    )


def get_user_session(db: Session, user_id: int, session_id: int) -> models.RefreshToken | None:
    session = db.get(models.RefreshToken, session_id)
    return session if session is not None and session.user_id == user_id else None


def revoke_other_sessions(db: Session, user_id: int, keep_session_id: int | None) -> int:
    """Отзывает все активные сессии пользователя, кроме указанной. Возвращает число отозванных."""
    query = select(models.RefreshToken).where(
        models.RefreshToken.user_id == user_id, models.RefreshToken.revoked_at.is_(None)
    )
    if keep_session_id is not None:
        query = query.where(models.RefreshToken.id != keep_session_id)
    sessions = list(db.scalars(query))
    now = datetime.now(timezone.utc)
    for session in sessions:
        session.revoked_at = now
    db.commit()
    return len(sessions)


def user_stats(db: Session, user_id: int) -> schemas.UserStats:
    meetings = db.scalar(
        select(func.count()).select_from(models.Meeting).where(models.Meeting.owner_id == user_id)
    )
    own_tasks = (
        select(models.Task)
        .join(models.Meeting, models.Task.meeting_id == models.Meeting.id)
        .where(models.Meeting.owner_id == user_id)
    )
    by_status = dict(
        db.execute(
            select(models.Task.status, func.count())
            .join(models.Meeting, models.Task.meeting_id == models.Meeting.id)
            .where(models.Meeting.owner_id == user_id)
            .group_by(models.Task.status)
        ).all()
    )
    today = date.today()
    not_done = own_tasks.where(models.Task.status != schemas.TaskStatus.done.value).subquery()
    overdue = db.scalar(select(func.count()).select_from(not_done).where(not_done.c.deadline < today))
    next_deadline = db.scalar(
        select(func.min(not_done.c.deadline)).where(not_done.c.deadline >= today)
    )
    return schemas.UserStats(
        meetings=meetings or 0,
        tasks_total=sum(by_status.values()),
        tasks_by_status=schemas.TaskStats(**{k: v for k, v in by_status.items() if k in schemas.TaskStats.model_fields}),
        tasks_overdue=overdue or 0,
        next_deadline=next_deadline,
    )


def delete_expired_refresh_tokens(db: Session, user_id: int) -> None:
    """Чистит старые записи сессий пользователя, чтобы таблица не росла."""
    db.execute(
        delete(models.RefreshToken).where(
            models.RefreshToken.user_id == user_id,
            models.RefreshToken.expires_at < datetime.now(timezone.utc),
        )
    )
    db.commit()


# ---------- Собрания ----------
def _meeting_query():
    return select(models.Meeting).options(
        selectinload(models.Meeting.agenda_items),
        selectinload(models.Meeting.decisions),
        selectinload(models.Meeting.tasks),
    )


def list_meetings(
    db: Session, owner_id: int, skip: int = 0, limit: int = 100
) -> list[models.Meeting]:
    query = (
        select(models.Meeting)
        .options(
            selectinload(models.Meeting.agenda_items), selectinload(models.Meeting.decisions)
        )
        .where(models.Meeting.owner_id == owner_id)
        .order_by(models.Meeting.date.desc(), models.Meeting.id.desc())
    )
    return list(db.scalars(query.offset(skip).limit(limit)))


def get_meeting(db: Session, meeting_id: int) -> models.Meeting | None:
    return db.scalars(_meeting_query().where(models.Meeting.id == meeting_id)).first()


def create_meeting(db: Session, data: schemas.MeetingCreate, owner_id: int) -> models.Meeting:
    meeting = models.Meeting(
        **data.model_dump(exclude={"agenda", "decisions"}), owner_id=owner_id
    )
    meeting.agenda_items = [
        models.AgendaItem(position=i, text=text) for i, text in enumerate(data.agenda, start=1)
    ]
    meeting.decisions = [models.Decision(text=text) for text in data.decisions]
    db.add(meeting)
    db.commit()
    return get_meeting(db, meeting.id)


def update_meeting(
    db: Session, meeting: models.Meeting, data: schemas.MeetingUpdate
) -> models.Meeting:
    changes = data.model_dump(exclude_unset=True)
    agenda = changes.pop("agenda", None)
    decisions = changes.pop("decisions", None)

    for field, value in changes.items():
        setattr(meeting, field, value)
    if agenda is not None:
        meeting.agenda_items = [
            models.AgendaItem(position=i, text=text) for i, text in enumerate(agenda, start=1)
        ]
    if decisions is not None:
        meeting.decisions = [models.Decision(text=text) for text in decisions]

    db.commit()
    return get_meeting(db, meeting.id)


def delete_meeting(db: Session, meeting: models.Meeting) -> None:
    # Повестка, решения и задачи удаляются каскадом
    db.delete(meeting)
    db.commit()


# ---------- Задачи ----------
def list_tasks(
    db: Session,
    owner_id: int,
    meeting_id: int | None = None,
    status: schemas.TaskStatus | None = None,
    skip: int = 0,
    limit: int = 100,
) -> list[models.Task]:
    # Только задачи собраний, которыми владеет пользователь
    query = (
        select(models.Task)
        .join(models.Meeting, models.Task.meeting_id == models.Meeting.id)
        .where(models.Meeting.owner_id == owner_id)
        .order_by(models.Task.deadline, models.Task.id)
    )
    if meeting_id is not None:
        query = query.where(models.Task.meeting_id == meeting_id)
    if status is not None:
        query = query.where(models.Task.status == status.value)
    return list(db.scalars(query.offset(skip).limit(limit)))


def get_task(db: Session, task_id: int) -> models.Task | None:
    return db.get(models.Task, task_id)


def create_task(db: Session, data: schemas.TaskCreate) -> models.Task:
    task = models.Task(**data.model_dump(mode="python"))
    task.status = data.status.value
    db.add(task)
    db.commit()
    db.refresh(task)
    return task


def update_task(db: Session, task: models.Task, data: schemas.TaskUpdate) -> models.Task:
    for field, value in data.model_dump(exclude_unset=True).items():
        setattr(task, field, value.value if field == "status" else value)
    db.commit()
    db.refresh(task)
    return task


def delete_task(db: Session, task: models.Task) -> None:
    db.delete(task)
    db.commit()
