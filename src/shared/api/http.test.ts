import { beforeEach, describe, expect, it, vi } from "vitest";
import { mockFetch } from "@/test/fakeApi";
import { ApiError } from "./ApiError";
import { apiRequest, setSessionLostHandler } from "./http";
import { tokenStorage } from "./tokenStorage";

const access = (n: number) => ({ access_token: `access-${n}`, token_type: "bearer", expires_in: 900 });

beforeEach(() => {
  tokenStorage.clear();
  setSessionLostHandler(() => {});
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe("apiRequest: cookie и токены", () => {
  it("добавляет Bearer-токен и просит браузер отправлять cookie (credentials: include)", async () => {
    tokenStorage.set("access-1");
    const seen: { auth: string; credentials?: RequestCredentials }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: RequestInit) => {
        seen.push({ auth: (init.headers as Record<string, string>).Authorization, credentials: init.credentials });
        return new Response("[]", { status: 200 });
      }),
    );
    await apiRequest("/meetings");
    expect(seen).toEqual([{ auth: "Bearer access-1", credentials: "include" }]);
  });

  it("при 401 обновляет access token по cookie (запрос без тела) и повторяет запрос", async () => {
    tokenStorage.set("expired");
    let first = true;
    const calls = mockFetch((c) => {
      if (c.path === "/auth/refresh") return { body: access(2) };
      if (c.path === "/meetings") {
        if (first) {
          first = false;
          return { status: 401, body: { detail: "Срок действия токена истёк" } };
        }
        return { body: [] };
      }
    });

    await expect(apiRequest("/meetings")).resolves.toEqual([]);
    expect(calls.map((c) => c.path)).toEqual(["/meetings", "/auth/refresh", "/meetings"]);
    const refresh = calls[1];
    expect(refresh.method).toBe("POST");
    expect(refresh.body).toBeUndefined(); // refresh token уходит только в cookie, не в теле
    expect(refresh.credentials).toBe("include");
    expect(tokenStorage.getAccess()).toBe("access-2");
  });

  it("refresh token нигде не хранится в JavaScript: в localStorage только пометка о сессии", async () => {
    tokenStorage.set("expired");
    let first = true;
    mockFetch((c) => {
      if (c.path === "/auth/refresh") return { body: { ...access(2), refresh_token: "SECRET-REFRESH" } };
      if (first) {
        first = false;
        return { status: 401, body: { detail: "x" } };
      }
      return { body: [] };
    });
    await apiRequest("/meetings");
    const stored = Object.fromEntries(Object.keys(localStorage).map((k) => [k, localStorage.getItem(k)]));
    expect(stored).toEqual({ [tokenStorage.sessionKey]: "1" });
    expect(JSON.stringify(stored)).not.toContain("SECRET-REFRESH");
  });

  it("параллельные запросы с 401 делают одно обновление токена", async () => {
    tokenStorage.set("expired");
    let refreshCalls = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init: RequestInit) => {
        if (String(url).endsWith("/auth/refresh")) {
          refreshCalls++;
          await new Promise((r) => setTimeout(r, 20));
          return new Response(JSON.stringify(access(2)), { status: 200 });
        }
        const auth = (init.headers as Record<string, string>).Authorization;
        return auth === "Bearer access-2"
          ? new Response("[]", { status: 200 })
          : new Response(JSON.stringify({ detail: "x" }), { status: 401 });
      }),
    );

    await Promise.all([apiRequest("/meetings"), apiRequest("/tasks"), apiRequest("/auth/me")]);
    expect(refreshCalls).toBe(1);
  });

  it("если refresh-cookie недействительна: очищает сессию и сообщает о её потере", async () => {
    tokenStorage.set("expired");
    const lost = vi.fn();
    setSessionLostHandler(lost);
    mockFetch(() => ({ status: 401, body: { detail: "Refresh token отозван" } }));

    await expect(apiRequest("/meetings")).rejects.toMatchObject({ status: 401 });
    expect(lost).toHaveBeenCalledTimes(1);
    expect(tokenStorage.hasSession()).toBe(false);
    expect(tokenStorage.getAccess()).toBeNull();
  });

  it("после перезагрузки (есть пометка, access token нет) восстанавливает сессию по cookie", async () => {
    localStorage.setItem(tokenStorage.sessionKey, "1");
    const calls = mockFetch((c) => {
      if (c.path === "/auth/refresh") return { body: access(7) };
      if (c.path === "/auth/me") return { body: { id: 1 } };
    });
    // Первый запрос уходит без токена, получает 401 и запускает обновление
    let attempt = 0;
    const original = globalThis.fetch;
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      if (String(url).endsWith("/auth/me") && attempt++ === 0) return new Response(JSON.stringify({ detail: "Требуется авторизация" }), { status: 401 });
      return original(url, init);
    }));
    await expect(apiRequest("/auth/me")).resolves.toEqual({ id: 1 });
    expect(calls.some((c) => c.path === "/auth/refresh")).toBe(true);
  });

  it("без пометки о сессии обновление не запускается, но потеря сессии сообщается", async () => {
    const lost = vi.fn();
    setSessionLostHandler(lost);
    const calls = mockFetch(() => ({ status: 401, body: { detail: "Требуется авторизация" } }));
    await expect(apiRequest("/meetings")).rejects.toMatchObject({ status: 401 });
    expect(calls.map((c) => c.path)).toEqual(["/meetings"]);
    expect(lost).toHaveBeenCalledTimes(1);
  });

  it("если сервер отклонил обновление из-за Origin (403), сессия не сбрасывается", async () => {
    tokenStorage.set("expired");
    const lost = vi.fn();
    setSessionLostHandler(lost);
    mockFetch((c) =>
      c.path === "/auth/refresh"
        ? { status: 403, body: { detail: "Запрос с недопустимого источника (Origin)" } }
        : { status: 401, body: { detail: "x" } },
    );
    await expect(apiRequest("/meetings")).rejects.toMatchObject({ status: 403 });
    expect(lost).not.toHaveBeenCalled();
    expect(tokenStorage.hasSession()).toBe(true);
  });

  it("публичные запросы не запускают обновление токена", async () => {
    tokenStorage.set("a");
    const calls = mockFetch(() => ({ status: 401, body: { detail: "Неверный email или пароль" } }));
    await expect(apiRequest("/auth/login", { method: "POST", form: { username: "a", password: "b" }, public: true })).rejects.toThrow(
      "Неверный email или пароль",
    );
    expect(calls).toHaveLength(1);
    expect(tokenStorage.hasSession()).toBe(true);
  });
});

describe("apiRequest: две вкладки без Web Locks", () => {
  it("если cookie только что заменила другая вкладка, повторяет обновление и не разлогинивает", async () => {
    tokenStorage.set("expired");
    const lost = vi.fn();
    setSessionLostHandler(lost);
    let refreshes = 0;
    let meetings = 0;
    mockFetch((c) => {
      if (c.path === "/auth/refresh") {
        return ++refreshes === 1 ? { status: 401, body: { detail: "Refresh token уже использован" } } : { body: access(2) };
      }
      return ++meetings === 1 ? { status: 401, body: { detail: "x" } } : { body: [] };
    });
    await expect(apiRequest("/meetings")).resolves.toEqual([]);
    expect(refreshes).toBe(2);
    expect(lost).not.toHaveBeenCalled();
  });
});

describe("apiRequest: ошибки", () => {
  it("422 превращается в понятное сообщение с названиями полей", async () => {
    tokenStorage.set("a");
    mockFetch(() => ({
      status: 422,
      body: { detail: [{ loc: ["body", "title"], msg: "x" }, { loc: ["body", "deadline"], msg: "y" }] },
    }));
    await expect(apiRequest("/tasks", { method: "POST", json: {} })).rejects.toThrow("Проверьте поля: Название, Дедлайн");
  });

  it("403 и 404 сохраняют текст сервера и статус", async () => {
    tokenStorage.set("a");
    mockFetch((c) => (c.path === "/meetings/1" ? { status: 403, body: { detail: "Нет доступа к этому собранию" } } : undefined));
    const error = await apiRequest("/meetings/1").catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 403, message: "Нет доступа к этому собранию" });
  });

  it("сетевая ошибка даёт статус 0 и не разлогинивает", async () => {
    tokenStorage.set("a");
    const lost = vi.fn();
    setSessionLostHandler(lost);
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("Failed to fetch"); }));
    await expect(apiRequest("/meetings")).rejects.toMatchObject({ status: 0 });
    expect(lost).not.toHaveBeenCalled();
    expect(tokenStorage.hasSession()).toBe(true);
  });

  it("204 возвращает undefined", async () => {
    tokenStorage.set("a");
    mockFetch(() => ({ status: 204 }));
    await expect(apiRequest("/tasks/1", { method: "DELETE" })).resolves.toBeUndefined();
  });
});

describe("tokenStorage", () => {
  it("set отмечает сессию, clear снимает отметку и забывает access token", () => {
    expect(tokenStorage.hasSession()).toBe(false);
    tokenStorage.set("token");
    expect(tokenStorage.hasSession()).toBe(true);
    expect(tokenStorage.getAccess()).toBe("token");
    tokenStorage.clear();
    expect(tokenStorage.hasSession()).toBe(false);
    expect(tokenStorage.getAccess()).toBeNull();
  });

  it("при загрузке удаляет refresh token, оставшийся в localStorage от прежней версии", async () => {
    localStorage.setItem("meetings.refreshToken", "old-secret");
    vi.resetModules();
    await import("./tokenStorage");
    expect(localStorage.getItem("meetings.refreshToken")).toBeNull();
  });
});
