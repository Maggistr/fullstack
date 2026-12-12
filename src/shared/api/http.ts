import { ApiError } from "./ApiError";
import { tokenStorage } from "./tokenStorage";

export const API_URL: string = import.meta.env.VITE_API_URL ?? "http://localhost:8000";

interface AccessTokenDto {
  access_token: string;
}

interface RequestOptions {
  method?: "GET" | "POST" | "PATCH" | "DELETE";
  /** JSON-тело запроса. */
  json?: unknown;
  /** Тело в формате application/x-www-form-urlencoded (нужно для /auth/login). */
  form?: Record<string, string>;
  /** Публичный запрос: токен не добавляется и при 401 обновление не запускается. */
  public?: boolean;
}

let onSessionLost: () => void = () => {};

/** Приложение сообщает, что делать, когда сессию восстановить нельзя (refresh-cookie недействительна). */
export function setSessionLostHandler(handler: () => void) {
  onSessionLost = handler;
}

/** Названия полей API для сообщений пользователю. */
const FIELD_LABELS: Record<string, string> = {
  title: "Название",
  date: "Дата",
  summary: "Резюме",
  agenda: "Повестка",
  decisions: "Решения",
  assignee: "Ответственный",
  deadline: "Дедлайн",
  status: "Статус",
  meeting_id: "Собрание",
  email: "Email",
  name: "Имя",
  password: "Пароль",
};

function validationMessage(detail: unknown[]): string {
  const labels = new Set<string>();
  for (const item of detail) {
    const loc = (item as { loc?: unknown[] } | null)?.loc;
    const field = Array.isArray(loc) ? loc.find((part) => typeof part === "string" && part !== "body" && part !== "path" && part !== "query") : undefined;
    if (typeof field === "string") labels.add(FIELD_LABELS[field] ?? field);
  }
  return labels.size > 0 ? `Проверьте поля: ${[...labels].join(", ")}` : "Некорректные данные запроса";
}

function errorMessage(status: number, body: unknown): string {
  const detail = (body as { detail?: unknown } | null)?.detail;
  if (typeof detail === "string") return detail;
  if (status === 422) return Array.isArray(detail) ? validationMessage(detail) : "Некорректные данные запроса";
  if (status === 403) return "Нет доступа к этим данным";
  return `Ошибка сервера (${status})`;
}

async function send(path: string, options: RequestOptions, withToken: boolean): Promise<Response> {
  const headers: Record<string, string> = {};
  let body: BodyInit | undefined;
  if (options.json !== undefined) {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(options.json);
  } else if (options.form) {
    body = new URLSearchParams(options.form);
  }
  const access = tokenStorage.getAccess();
  if (withToken && access) headers.Authorization = `Bearer ${access}`;

  try {
    // credentials: "include" — браузер отправляет и принимает httpOnly-cookie с refresh token
    return await fetch(`${API_URL}${path}`, { method: options.method ?? "GET", headers, body, credentials: "include" });
  } catch {
    throw new ApiError("Не удалось связаться с сервером. Проверьте соединение и повторите попытку.", 0);
  }
}

// Одновременные запросы, получившие 401, ждут одно и то же обновление:
// refresh token одноразовый, второй параллельный запрос с ним был бы отклонён.
const RETRY_DELAY_MS = 300;

let refreshing: Promise<boolean> | null = null;

/** Обновление не должно идти одновременно в нескольких вкладках: у них общая cookie, а токен одноразовый. */
export async function withTabLock<T>(task: () => Promise<T>): Promise<T> {
  const locks = typeof navigator === "undefined" ? undefined : (navigator as Navigator & { locks?: LockManager }).locks;
  return locks ? await locks.request("meetings-refresh-token", task) : await task();
}

/** Получает новый access token по refresh-cookie. false — сессии больше нет. Сетевая ошибка — исключение. */
function refreshTokens(): Promise<boolean> {
  refreshing ??= withTabLock(async () => {
    const request = () => send("/auth/refresh", { method: "POST", public: true }, false);
    let response = await request();
    if (response.status === 401) {
      // Без Web Locks другая вкладка могла только что заменить cookie: повторяем один раз уже с новой
      await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
      response = await request();
    }
    if (response.status === 401) {
      tokenStorage.clear();
      return false;
    }
    if (!response.ok) {
      const body: unknown = await response.json().catch(() => null);
      throw new ApiError(errorMessage(response.status, body), response.status);
    }
    const tokens = (await response.json()) as AccessTokenDto;
    tokenStorage.set(tokens.access_token);
    return true;
  }).finally(() => {
    refreshing = null;
  });
  return refreshing;
}

async function parse<T>(response: Response): Promise<T> {
  if (response.status === 204) return undefined as T;
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) throw new ApiError(errorMessage(response.status, body), response.status);
  return body as T;
}

export async function apiRequest<T>(path: string, options: RequestOptions = {}): Promise<T> {
  let response = await send(path, options, !options.public);

  if (response.status === 401 && !options.public && tokenStorage.hasSession()) {
    // Access token истёк или его нет (после перезагрузки страницы): пробуем обновить по cookie и повторить запрос
    const restored = await refreshTokens();
    if (restored) response = await send(path, options, true);
  }

  if (response.status === 401 && !options.public) {
    tokenStorage.clear();
    onSessionLost();
    throw new ApiError("Сессия истекла. Войдите снова.", 401);
  }
  return parse<T>(response);
}
