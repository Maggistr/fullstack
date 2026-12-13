import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Две «вкладки» — два независимых экземпляра модулей (у каждой свои переменные в памяти),
 * но общие cookie и localStorage, как в браузере. Сервер выдаёт refresh token одноразово:
 * отклоняет любой токен, кроме текущего.
 */
interface Tab {
  apiRequest: <T>(path: string) => Promise<T>;
  lost: ReturnType<typeof vi.fn>;
  hasSession: () => boolean;
}

function startServer() {
  let serverToken = "r0";
  let jar = "r0"; // cookie в браузере
  let issued = 0;
  const validAccess = new Set<string>();
  const log: string[] = [];

  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit) => {
      const path = String(url).replace(/^https?:\/\/[^/]+/, "");
      if (path === "/auth/refresh") {
        const sent = jar; // cookie читается в момент отправки запроса
        await new Promise((r) => setTimeout(r, 5)); // задержка сети: параллельные запросы успевают уйти
        if (sent !== serverToken) {
          log.push(`refresh:401(${sent})`);
          return new Response(JSON.stringify({ detail: "Некорректный refresh token" }), { status: 401 });
        }
        issued += 1;
        serverToken = `r${issued}`;
        jar = serverToken; // браузер применяет Set-Cookie, когда получает ответ
        const access = `a${issued}`;
        validAccess.add(access);
        log.push(`refresh:200(${sent}->${serverToken})`);
        return new Response(JSON.stringify({ access_token: access, token_type: "bearer", expires_in: 900 }), { status: 200 });
      }
      const auth = (init.headers as Record<string, string>).Authorization ?? "";
      return validAccess.has(auth.replace("Bearer ", ""))
        ? new Response("[]", { status: 200 })
        : new Response(JSON.stringify({ detail: "Срок действия токена истёк" }), { status: 401 });
    }),
  );
  return { log, cookie: () => jar };
}

async function openTab(): Promise<Tab> {
  vi.resetModules();
  const http = await import("./http");
  const { tokenStorage } = await import("./tokenStorage");
  const lost = vi.fn();
  http.setSessionLostHandler(lost);
  tokenStorage.set("expired"); // access token у вкладки уже истёк
  return { apiRequest: http.apiRequest, lost, hasSession: () => tokenStorage.hasSession() };
}

beforeEach(() => {
  localStorage.clear();
  vi.unstubAllGlobals();
});

afterEach(() => {
  Reflect.deleteProperty(navigator, "locks");
});

describe("две вкладки обновляют токен одновременно", () => {
  it("без Web Locks: проигравшая вкладка повторяет обновление с новой cookie и не разлогинивается", async () => {
    const server = startServer();
    const [a, b] = [await openTab(), await openTab()];

    await expect(Promise.all([a.apiRequest("/meetings"), b.apiRequest("/meetings")])).resolves.toEqual([[], []]);

    // Первое обновление прошло, второе получило 401 со старой cookie и после паузы прошло со свежей
    expect(server.log.filter((l) => l.startsWith("refresh:200"))).toHaveLength(2);
    expect(server.log.filter((l) => l.startsWith("refresh:401"))).toHaveLength(1);
    expect(a.lost).not.toHaveBeenCalled();
    expect(b.lost).not.toHaveBeenCalled();
    expect(a.hasSession() && b.hasSession()).toBe(true);
  });

  it("с Web Locks: обновления идут по очереди, отказов нет, вторая вкладка берёт уже заменённую cookie", async () => {
    let queue: Promise<unknown> = Promise.resolve();
    Object.defineProperty(navigator, "locks", {
      configurable: true,
      value: { request: (_name: string, task: () => Promise<unknown>) => (queue = queue.then(task, task)) },
    });
    const server = startServer();
    const [a, b] = [await openTab(), await openTab()];

    await expect(Promise.all([a.apiRequest("/meetings"), b.apiRequest("/meetings")])).resolves.toEqual([[], []]);

    expect(server.log).toEqual(["refresh:200(r0->r1)", "refresh:200(r1->r2)"]); // ни одного 401
    expect(a.lost).not.toHaveBeenCalled();
    expect(b.lost).not.toHaveBeenCalled();
  });

  it("если cookie действительно недействительна, обе вкладки узнают об этом и теряют сессию", async () => {
    const server = startServer();
    const [a, b] = [await openTab(), await openTab()];
    // Сессию завершили на сервере (например, сменили пароль на другом устройстве): токен r0 больше не принимается
    const fetchMock = globalThis.fetch;
    vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) =>
      String(url).endsWith("/auth/refresh")
        ? new Response(JSON.stringify({ detail: "Refresh token отозван" }), { status: 401 })
        : fetchMock(url, init)));

    const results = await Promise.allSettled([a.apiRequest("/meetings"), b.apiRequest("/meetings")]);

    expect(results.every((r) => r.status === "rejected")).toBe(true);
    expect(a.lost).toHaveBeenCalled();
    expect(b.lost).toHaveBeenCalled();
    expect(server.cookie()).toBe("r0");
  });
});
