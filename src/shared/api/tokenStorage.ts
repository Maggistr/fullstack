/**
 * Хранение сессии на клиенте.
 * - access token живёт только в памяти: при перезагрузке страницы пропадает и заново получается через /auth/refresh;
 * - refresh token хранится в httpOnly-cookie, которую выдаёт сервер: JavaScript страницы её не видит и прочитать
 *   не может, поэтому украсть токен через XSS нельзя;
 * - в localStorage лежит только пометка «сессия есть» (это не секрет). По ней при загрузке страницы решаем,
 *   стоит ли восстанавливать сессию, и узнаём о выходе в другой вкладке.
 */
const SESSION_KEY = "meetings.hasSession";
// В прежней версии refresh token лежал в localStorage. Если он остался в браузере, удаляем его.
const LEGACY_REFRESH_KEY = "meetings.refreshToken";

// Выход не дошёл до сервера: cookie ещё действует, запрос нужно повторить
const LOGOUT_PENDING_KEY = "meetings.logoutPending";

let accessToken: string | null = null;

function storage(): Storage | null {
  try {
    return localStorage;
  } catch {
    return null; // хранилище недоступно (например, режим приватности)
  }
}

storage()?.removeItem(LEGACY_REFRESH_KEY);

export const tokenStorage = {
  getAccess: () => accessToken,
  /** Есть ли признаки сессии (cookie с refresh token проверяет только сервер). */
  hasSession(): boolean {
    return accessToken !== null || storage()?.getItem(SESSION_KEY) === "1";
  },
  set(access: string) {
    accessToken = access;
    storage()?.setItem(SESSION_KEY, "1");
    storage()?.removeItem(LOGOUT_PENDING_KEY);
  },
  clear() {
    accessToken = null;
    storage()?.removeItem(SESSION_KEY);
  },
  isLogoutPending: () => storage()?.getItem(LOGOUT_PENDING_KEY) === "1",
  setLogoutPending(pending: boolean) {
    if (pending) storage()?.setItem(LOGOUT_PENDING_KEY, "1");
    else storage()?.removeItem(LOGOUT_PENDING_KEY);
  },
  sessionKey: SESSION_KEY,
};
