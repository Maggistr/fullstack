import { apiRequest, withTabLock } from "@/shared/api/http";
import { tokenStorage } from "@/shared/api/tokenStorage";
import type { Credentials, RegistrationData, User } from "../model/types";

interface AccessTokenDto {
  access_token: string;
}

export interface UserDto {
  id: number;
  email: string;
  name: string;
  created_at: string;
}

export const toUser = (dto: UserDto): User => ({
  id: dto.id,
  email: dto.email,
  name: dto.name,
  createdAt: dto.created_at,
});

export const registerUser = async (data: RegistrationData): Promise<User> =>
  toUser(await apiRequest<UserDto>("/auth/register", { method: "POST", json: data, public: true }));

/** Вход: сохраняет пару токенов и возвращает текущего пользователя. */
export async function loginUser({ email, password }: Credentials): Promise<User> {
  // Refresh token приходит в httpOnly-cookie и в JavaScript не попадает; в теле ответа только access token
  const tokens = await apiRequest<AccessTokenDto>("/auth/login", {
    method: "POST",
    form: { username: email, password },
    public: true,
  });
  tokenStorage.set(tokens.access_token);
  return fetchCurrentUser();
}

export const fetchCurrentUser = async (): Promise<User> => toUser(await apiRequest<UserDto>("/auth/me"));

const sendLogout = () => apiRequest<void>("/auth/logout", { method: "POST", public: true });

/** Выход: сервер отзывает сессию и удаляет cookie. Если он недоступен, локально всё равно выходим,
 * а запрос повторяем при следующей загрузке приложения. */
export async function logoutUser(): Promise<void> {
  // Под той же блокировкой, что и обновление, чтобы выход не разминулся с заменой cookie
  await withTabLock(async () => {
    try {
      await sendLogout();
      tokenStorage.setLogoutPending(false);
    } catch {
      tokenStorage.setLogoutPending(true);
    } finally {
      tokenStorage.clear();
    }
  });
}

export async function retryPendingLogout(): Promise<void> {
  await withTabLock(async () => {
    if (!tokenStorage.isLogoutPending()) return;
    try {
      await sendLogout();
      tokenStorage.setLogoutPending(false);
    } catch {
      // сервер всё ещё недоступен: попробуем в следующий раз
    }
  });
}
