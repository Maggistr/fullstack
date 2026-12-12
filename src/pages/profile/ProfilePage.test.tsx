import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AuthProvider } from "@/entities/user";
import { tokenStorage } from "@/shared/api/tokenStorage";
import { Call, mockFetch } from "@/test/fakeApi";
import ProfilePage from "./ProfilePage";

const userDto = () => ({ id: 1, email: "anna@example.com", name: "Анна Иванова", created_at: "2026-11-01T09:30:00Z" });

const statsDto = (over: object = {}) => ({
  meetings: 3,
  tasks_total: 7,
  tasks_by_status: { in_progress: 4, done: 2, postponed: 1 },
  tasks_overdue: 2,
  next_deadline: "2030-01-15",
  ...over,
});

const sessionsDto = () => [
  { id: 3, created_at: "2026-12-05T10:00:00Z", expires_at: "2026-12-12T10:00:00Z", current: true },
  { id: 2, created_at: "2026-12-01T08:00:00Z", expires_at: "2026-12-08T08:00:00Z", current: false },
];

/** «Сервер» для теста: хранит пользователя и сессии и отвечает как backend. */
function server(overrides?: (c: Call) => ReturnType<Parameters<typeof mockFetch>[0]>) {
  const state = { user: userDto(), sessions: sessionsDto(), stats: statsDto() };
  const calls = mockFetch((c) => {
    const custom = overrides?.(c);
    if (custom) return custom;
    if (c.method === "GET" && c.path === "/auth/me") return { body: state.user };
    if (c.method === "GET" && c.path === "/users/me/stats") return { body: state.stats };
    if (c.method === "GET" && c.path === "/users/me/sessions") return { body: state.sessions };
    if (c.method === "PATCH" && c.path === "/users/me") {
      const body = c.body as { name?: string; email?: string; current_password?: string };
      if (body.email && body.email !== state.user.email) {
        if (body.current_password !== "my-password-1") {
          return { status: 400, body: { detail: "Для смены email введите верный текущий пароль" } };
        }
        if (body.email === "taken@example.com") {
          return { status: 409, body: { detail: "Пользователь с таким email уже существует" } };
        }
      }
      state.user = { ...state.user, ...(body.name ? { name: body.name } : {}), ...(body.email ? { email: body.email } : {}) };
      return { body: state.user };
    }
    if (c.method === "POST" && c.path === "/users/me/password") {
      const body = c.body as { current_password: string };
      if (body.current_password !== "my-password-1") return { status: 400, body: { detail: "Неверный текущий пароль" } };
      return { status: 204 };
    }
    if (c.method === "DELETE" && c.path === "/users/me/sessions") {
      state.sessions = state.sessions.filter((s) => s.current);
      return { status: 204 };
    }
    const one = c.path.match(/^\/users\/me\/sessions\/(\d+)$/);
    if (one && c.method === "DELETE") {
      state.sessions = state.sessions.filter((s) => s.id !== Number(one[1]));
      return { status: 204 };
    }
  });
  return { state, calls };
}

function renderPage() {
  return render(
    <MemoryRouter>
      <AuthProvider>
        <ProfilePage />
      </AuthProvider>
    </MemoryRouter>,
  );
}

const form = (name: string) => within(screen.getByRole("form", { name }));

beforeEach(() => {
  vi.unstubAllGlobals();
  tokenStorage.set("access");
});

describe("ProfilePage: данные", () => {
  it("показывает профиль, статистику и сессии", async () => {
    server();
    renderPage();

    expect(await screen.findByRole("heading", { name: "Личный кабинет" })).toBeInTheDocument();
    expect(await screen.findByTestId("profile-name")).toHaveTextContent("Анна Иванова");
    expect(screen.getByTestId("profile-email")).toHaveTextContent("anna@example.com");
    expect(screen.getByText(/В системе с 1 ноября 2026/)).toBeInTheDocument();

    expect(await screen.findByTestId("stat-Собрания")).toHaveTextContent("3");
    expect(screen.getByTestId("stat-Задач всего")).toHaveTextContent("7");
    expect(screen.getByTestId("stat-В работе")).toHaveTextContent("4");
    expect(screen.getByTestId("stat-Просрочено")).toHaveTextContent("2");
    expect(screen.getByTestId("stat-Ближайший дедлайн")).toHaveTextContent("15 января 2030");

    expect(await screen.findByText("Эта сессия")).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: /Завершить сессию/ })).toHaveLength(1);
  });

  it("при ошибке сервера статистики предлагает «Повторить», остальные блоки работают", async () => {
    server((c) => (c.path === "/users/me/stats" ? { status: 500, body: { detail: "Внутренняя ошибка" } } : undefined));
    renderPage();
    expect(await screen.findByRole("button", { name: "Повторить" })).toBeInTheDocument();
    expect(await screen.findByText("Эта сессия")).toBeInTheDocument();
  });

  it("у пользователя без задач показывает нули и «нет» вместо дедлайна", async () => {
    const { state } = server();
    state.stats = statsDto({ meetings: 0, tasks_total: 0, tasks_overdue: 0, next_deadline: null, tasks_by_status: { in_progress: 0, done: 0, postponed: 0 } });
    renderPage();
    expect(await screen.findByTestId("stat-Ближайший дедлайн")).toHaveTextContent("нет");
    expect(screen.getByTestId("stat-Просрочено")).toHaveTextContent("0");
  });
});

describe("ProfilePage: личные данные", () => {
  it("кнопка «Сохранить» недоступна, пока ничего не изменено", async () => {
    server();
    renderPage();
    await screen.findByTestId("profile-name");
    expect(form("Личные данные").getByRole("button", { name: "Сохранить" })).toBeDisabled();
  });

  it("меняет имя: отправляет только name и сразу обновляет экран", async () => {
    const { calls } = server();
    const user = userEvent.setup();
    renderPage();
    await screen.findByTestId("profile-name");

    expect(screen.queryByText("Изменения сохранены")).not.toBeInTheDocument();
    const name = form("Личные данные").getByLabelText("Имя");
    await user.clear(name);
    await user.type(name, "  Анна Петрова ");
    await user.click(form("Личные данные").getByRole("button", { name: "Сохранить" }));

    expect(await screen.findByText("Изменения сохранены")).toBeInTheDocument();
    expect(calls.find((c) => c.method === "PATCH")?.body).toEqual({ name: "Анна Петрова" });
    expect(screen.getByTestId("profile-name")).toHaveTextContent("Анна Петрова");
  });

  it("проверяет имя и email на клиенте", async () => {
    const { calls } = server();
    const user = userEvent.setup();
    renderPage();
    await screen.findByTestId("profile-name");
    const f = form("Личные данные");

    await user.clear(f.getByLabelText("Имя"));
    await user.clear(f.getByLabelText("Email"));
    await user.type(f.getByLabelText("Email"), "нет-собаки");
    await user.click(f.getByRole("button", { name: "Сохранить" }));

    expect(await f.findByText("Введите имя")).toBeInTheDocument();
    expect(f.getByText(/Введите корректный email/)).toBeInTheDocument();
    expect(calls.some((c) => c.method === "PATCH")).toBe(false);
  });

  it("для смены email требует пароль и не отправляет запрос без него", async () => {
    const { calls } = server();
    const user = userEvent.setup();
    renderPage();
    await screen.findByTestId("profile-name");
    const f = form("Личные данные");

    await user.clear(f.getByLabelText("Email"));
    await user.type(f.getByLabelText("Email"), "new@example.com");
    await user.click(f.getByRole("button", { name: "Сохранить" }));

    expect(await f.findByText("Введите текущий пароль, чтобы сменить email")).toBeInTheDocument();
    expect(calls.some((c) => c.method === "PATCH")).toBe(false);
  });

  it("меняет email с паролем и обновляет данные на экране", async () => {
    const { calls } = server();
    const user = userEvent.setup();
    renderPage();
    await screen.findByTestId("profile-name");
    const f = form("Личные данные");

    await user.clear(f.getByLabelText("Email"));
    await user.type(f.getByLabelText("Email"), "new@example.com");
    await user.type(f.getByLabelText("Текущий пароль"), "my-password-1");
    await user.click(f.getByRole("button", { name: "Сохранить" }));

    expect(await screen.findByText("Изменения сохранены")).toBeInTheDocument();
    expect(calls.find((c) => c.method === "PATCH")?.body).toEqual({ email: "new@example.com", current_password: "my-password-1" });
    expect(screen.getByTestId("profile-email")).toHaveTextContent("new@example.com");
  });

  it("показывает ошибку при неверном пароле и не меняет данные", async () => {
    server();
    const user = userEvent.setup();
    renderPage();
    await screen.findByTestId("profile-name");
    const f = form("Личные данные");

    await user.clear(f.getByLabelText("Email"));
    await user.type(f.getByLabelText("Email"), "new@example.com");
    await user.type(f.getByLabelText("Текущий пароль"), "wrong");
    await user.click(f.getByRole("button", { name: "Сохранить" }));

    expect(await f.findByText("Для смены email введите верный текущий пароль")).toBeInTheDocument();
    expect(screen.getByTestId("profile-email")).toHaveTextContent("anna@example.com");
  });

  it("показывает под полем email ошибку «уже существует» (409)", async () => {
    server();
    const user = userEvent.setup();
    renderPage();
    await screen.findByTestId("profile-name");
    const f = form("Личные данные");

    await user.clear(f.getByLabelText("Email"));
    await user.type(f.getByLabelText("Email"), "taken@example.com");
    await user.type(f.getByLabelText("Текущий пароль"), "my-password-1");
    await user.click(f.getByRole("button", { name: "Сохранить" }));

    expect(await f.findByText("Пользователь с таким email уже существует")).toBeInTheDocument();
    expect(screen.getByTestId("profile-email")).toHaveTextContent("anna@example.com");
  });
});

describe("ProfilePage: смена пароля", () => {
  it("проверяет форму на клиенте", async () => {
    const { calls } = server();
    const user = userEvent.setup();
    renderPage();
    await screen.findByTestId("profile-name");
    const f = form("Смена пароля");

    await user.type(f.getByLabelText("Текущий пароль"), "my-password-1");
    await user.type(f.getByLabelText("Новый пароль"), "short");
    await user.type(f.getByLabelText("Повторите новый пароль"), "other");
    await user.click(f.getByRole("button", { name: "Сменить пароль" }));

    expect(await f.findByText("Пароль должен содержать минимум 8 символов")).toBeInTheDocument();
    expect(f.getByText("Пароли не совпадают")).toBeInTheDocument();
    expect(calls.some((c) => c.path === "/users/me/password")).toBe(false);
  });

  it("не принимает новый пароль, совпадающий с текущим", async () => {
    const { calls } = server();
    const user = userEvent.setup();
    renderPage();
    await screen.findByTestId("profile-name");
    const f = form("Смена пароля");

    await user.type(f.getByLabelText("Текущий пароль"), "my-password-1");
    await user.type(f.getByLabelText("Новый пароль"), "my-password-1");
    await user.type(f.getByLabelText("Повторите новый пароль"), "my-password-1");
    await user.click(f.getByRole("button", { name: "Сменить пароль" }));

    expect(await f.findByText("Новый пароль должен отличаться от текущего")).toBeInTheDocument();
    expect(calls.some((c) => c.path === "/users/me/password")).toBe(false);
  });

  it("меняет пароль, показывает подтверждение и очищает поля", async () => {
    const { calls } = server();
    const user = userEvent.setup();
    renderPage();
    await screen.findByTestId("profile-name");
    const f = form("Смена пароля");

    expect(screen.queryByText(/Пароль изменён/)).not.toBeInTheDocument();
    await user.type(f.getByLabelText("Текущий пароль"), "my-password-1");
    await user.type(f.getByLabelText("Новый пароль"), "brand-new-pass-2");
    await user.type(f.getByLabelText("Повторите новый пароль"), "brand-new-pass-2");
    await user.click(f.getByRole("button", { name: "Сменить пароль" }));

    expect(await screen.findByText(/Пароль изменён/)).toBeInTheDocument();
    expect(calls.find((c) => c.path === "/users/me/password")?.body).toEqual({
      current_password: "my-password-1",
      new_password: "brand-new-pass-2",
    });
    expect(f.getByLabelText("Текущий пароль")).toHaveValue("");
    expect(f.getByLabelText("Новый пароль")).toHaveValue("");
  });

  it("показывает ошибку под полем при неверном текущем пароле", async () => {
    server();
    const user = userEvent.setup();
    renderPage();
    await screen.findByTestId("profile-name");
    const f = form("Смена пароля");

    await user.type(f.getByLabelText("Текущий пароль"), "wrong-pass-1");
    await user.type(f.getByLabelText("Новый пароль"), "brand-new-pass-2");
    await user.type(f.getByLabelText("Повторите новый пароль"), "brand-new-pass-2");
    await user.click(f.getByRole("button", { name: "Сменить пароль" }));

    expect(await f.findByText("Неверный текущий пароль")).toBeInTheDocument();
    expect(screen.queryByText(/Пароль изменён/)).not.toBeInTheDocument();
  });
});

describe("ProfilePage: сессии", () => {
  it("завершает выбранную сессию и обновляет список", async () => {
    const { calls } = server();
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole("button", { name: /Завершить сессию/ }));

    await waitFor(() => expect(screen.queryByRole("button", { name: /Завершить сессию/ })).not.toBeInTheDocument());
    expect(calls.some((c) => c.method === "DELETE" && c.path === "/users/me/sessions/2")).toBe(true);
    expect(screen.getByText("Эта сессия")).toBeInTheDocument();
  });

  it("«Выйти на всех других устройствах» спрашивает подтверждение", async () => {
    const { calls } = server();
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole("button", { name: "Выйти на всех других устройствах" }));
    const dialog = await screen.findByRole("dialog", { name: "Выйти на других устройствах?" });
    expect(within(dialog).getByText(/Будет завершено сессий: 1/)).toBeInTheDocument();
    expect(calls.some((c) => c.method === "DELETE")).toBe(false);

    await user.click(within(dialog).getByRole("button", { name: "Выйти" }));
    await waitFor(() => expect(calls.some((c) => c.method === "DELETE" && c.path === "/users/me/sessions")).toBe(true));
    await waitFor(() => expect(screen.queryByRole("button", { name: /Завершить сессию/ })).not.toBeInTheDocument());
  });

  it("если других сессий нет, кнопка «Выйти на всех…» недоступна", async () => {
    const { state } = server();
    state.sessions = state.sessions.filter((s) => s.current);
    renderPage();
    expect(await screen.findByRole("button", { name: "Выйти на всех других устройствах" })).toBeDisabled();
  });

  it("показывает ошибку, если завершить сессию не удалось", async () => {
    server((c) => (c.method === "DELETE" ? { status: 404, body: { detail: "Сессия с id=2 не найдена" } } : undefined));
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole("button", { name: /Завершить сессию/ }));
    expect(await screen.findByText("Сессия с id=2 не найдена")).toBeInTheDocument();
  });
});
