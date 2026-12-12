export interface User {
  id: number;
  email: string;
  name: string;
  /** Дата-время регистрации (ISO). */
  createdAt: string;
}

export interface Credentials {
  email: string;
  password: string;
}

export interface RegistrationData extends Credentials {
  name: string;
}

/** Изменяемые поля профиля. Пароль нужен только при смене email. */
export interface ProfilePatch {
  name?: string;
  email?: string;
  currentPassword?: string;
}

export interface PasswordChange {
  currentPassword: string;
  newPassword: string;
}

export interface UserStats {
  meetings: number;
  tasksTotal: number;
  tasksByStatus: { inProgress: number; done: number; postponed: number };
  tasksOverdue: number;
  /** Ближайший дедлайн среди невыполненных задач (YYYY-MM-DD) или null. */
  nextDeadline: string | null;
}

export interface UserSession {
  id: number;
  createdAt: string;
  expiresAt: string;
  /** Сессия, в которой открыт этот экран. */
  current: boolean;
}
