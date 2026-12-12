import { apiRequest } from "@/shared/api/http";
import type { PasswordChange, ProfilePatch, User, UserSession, UserStats } from "../model/types";
import { UserDto, toUser } from "./userApi";

interface StatsDto {
  meetings: number;
  tasks_total: number;
  tasks_by_status: { in_progress: number; done: number; postponed: number };
  tasks_overdue: number;
  next_deadline: string | null;
}

interface SessionDto {
  id: number;
  created_at: string;
  expires_at: string;
  current: boolean;
}

export async function updateProfile(patch: ProfilePatch): Promise<User> {
  const dto = await apiRequest<UserDto>("/users/me", {
    method: "PATCH",
    json: { name: patch.name, email: patch.email, current_password: patch.currentPassword },
  });
  return toUser(dto);
}

export const changePassword = ({ currentPassword, newPassword }: PasswordChange): Promise<void> =>
  apiRequest<void>("/users/me/password", {
    method: "POST",
    json: { current_password: currentPassword, new_password: newPassword },
  });

export async function getStats(): Promise<UserStats> {
  const dto = await apiRequest<StatsDto>("/users/me/stats");
  return {
    meetings: dto.meetings,
    tasksTotal: dto.tasks_total,
    tasksByStatus: {
      inProgress: dto.tasks_by_status.in_progress,
      done: dto.tasks_by_status.done,
      postponed: dto.tasks_by_status.postponed,
    },
    tasksOverdue: dto.tasks_overdue,
    nextDeadline: dto.next_deadline,
  };
}

export async function listSessions(): Promise<UserSession[]> {
  const items = await apiRequest<SessionDto[]>("/users/me/sessions");
  return items.map((s) => ({ id: s.id, createdAt: s.created_at, expiresAt: s.expires_at, current: s.current }));
}

export const revokeSession = (id: number): Promise<void> =>
  apiRequest<void>(`/users/me/sessions/${id}`, { method: "DELETE" });

/** «Выйти на всех других устройствах»: текущая сессия остаётся. */
export const revokeOtherSessions = (): Promise<void> => apiRequest<void>("/users/me/sessions", { method: "DELETE" });
