import datetime as dt
from enum import Enum
from typing import Annotated

from pydantic import BaseModel, ConfigDict, EmailStr, Field, StringConstraints, field_validator

Text = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=500)]
Title = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]


class TaskStatus(str, Enum):
    in_progress = "in_progress"  # «В работе»
    done = "done"  # «Готово»
    postponed = "postponed"  # «Отложена»


# ---------- Пользователи и токены ----------
class UserCreate(BaseModel):
    email: EmailStr
    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=2, max_length=100)]
    password: Annotated[str, StringConstraints(min_length=8, max_length=128)]

    @field_validator("email")
    @classmethod
    def lower_email(cls, value: str) -> str:
        return value.lower()


class UserOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    email: str
    name: str
    created_at: dt.datetime


class ProfileUpdate(BaseModel):
    """Изменение профиля: передаются только изменяемые поля."""

    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=2, max_length=100)] | None = None
    email: EmailStr | None = None
    # Нужен только при смене email
    current_password: Annotated[str, StringConstraints(max_length=128)] | None = None

    @field_validator("name", "email", mode="before")
    @classmethod
    def not_null(cls, value):
        if value is None:
            raise ValueError("значение не может быть null")
        return value

    @field_validator("email")
    @classmethod
    def lower_email(cls, value: str) -> str:
        return value.lower()


class PasswordChange(BaseModel):
    current_password: Annotated[str, StringConstraints(min_length=1, max_length=128)]
    new_password: Annotated[str, StringConstraints(min_length=8, max_length=128)]


class SessionOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    # Когда выдана текущая пара токенов (вход или последнее обновление)
    created_at: dt.datetime
    expires_at: dt.datetime
    current: bool = False


class TaskStats(BaseModel):
    in_progress: int = 0
    done: int = 0
    postponed: int = 0


class UserStats(BaseModel):
    meetings: int
    tasks_total: int
    tasks_by_status: TaskStats
    # Не выполненные задачи с прошедшим дедлайном
    tasks_overdue: int
    # Ближайший дедлайн среди невыполненных задач (сегодня или позже)
    next_deadline: dt.date | None = None


class AccessToken(BaseModel):
    """Ответ входа и обновления. Refresh token в тело не попадает: он выдаётся в httpOnly-cookie."""

    access_token: str
    token_type: str = "bearer"
    # Срок действия access token в секундах
    expires_in: int


# ---------- Задачи ----------
class TaskBase(BaseModel):
    title: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=300)]
    assignee: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)]
    deadline: dt.date
    status: TaskStatus = TaskStatus.in_progress


class TaskCreate(TaskBase):
    meeting_id: int


class TaskUpdate(BaseModel):
    """Частичное обновление: передаются только изменяемые поля."""

    title: Annotated[
        str | None, StringConstraints(strip_whitespace=True, min_length=1, max_length=300)
    ] = None
    assignee: Annotated[
        str | None, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)
    ] = None
    deadline: dt.date | None = None
    status: TaskStatus | None = None

    @field_validator("title", "assignee", "deadline", "status", mode="before")
    @classmethod
    def not_null(cls, value):
        # Поле можно не передавать, но нельзя явно передать null
        if value is None:
            raise ValueError("значение не может быть null")
        return value


class TaskOut(TaskBase):
    model_config = ConfigDict(from_attributes=True)

    id: int
    meeting_id: int


# ---------- Собрания ----------
class MeetingBase(BaseModel):
    title: Title
    date: dt.date
    summary: str = ""
    audio_path: str | None = Field(default=None, max_length=500)


class MeetingCreate(MeetingBase):
    agenda: list[Text] = []
    decisions: list[Text] = []


class MeetingUpdate(BaseModel):
    """Частичное обновление. Если передан agenda/decisions, список заменяется целиком."""

    title: Title | None = None
    date: dt.date | None = None
    summary: str | None = None
    audio_path: str | None = Field(default=None, max_length=500)
    agenda: list[Text] | None = None
    decisions: list[Text] | None = None

    @field_validator("title", "date", "summary", "agenda", "decisions", mode="before")
    @classmethod
    def not_null(cls, value):
        if value is None:
            raise ValueError("значение не может быть null")
        return value


class MeetingOut(MeetingBase):
    model_config = ConfigDict(from_attributes=True)

    id: int
    agenda: list[str] = Field(default=[], validation_alias="agenda_items")
    decisions: list[str] = []
    tasks: list[TaskOut] = []

    @field_validator("agenda", "decisions", mode="before")
    @classmethod
    def rows_to_text(cls, value):
        return [getattr(item, "text", item) for item in value]


class MeetingShort(BaseModel):
    """Краткая запись для списка собраний."""

    model_config = ConfigDict(from_attributes=True)

    id: int
    title: str
    date: dt.date
    audio_path: str | None = None
    agenda_count: int = 0
    decisions_count: int = 0
