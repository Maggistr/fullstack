import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AuthProvider } from "@/entities/user";
import { tokenStorage } from "@/shared/api/tokenStorage";
import { mockFetch } from "@/test/fakeApi";
import AppRoutes from "./AppRoutes";

const renderApp = (path: string) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <AuthProvider>
        <AppRoutes />
      </AuthProvider>
    </MemoryRouter>,
  );

beforeEach(() => {
  vi.unstubAllGlobals();
  tokenStorage.clear();
});

describe("Маршруты личного кабинета", () => {
  it("без входа /profile ведёт на страницу входа", async () => {
    mockFetch(() => undefined);
    renderApp("/profile");
    expect(await screen.findByRole("heading", { name: "Вход" })).toBeInTheDocument();
  });

  it("после входа имя в шапке открывает личный кабинет", async () => {
    tokenStorage.set("access");
    mockFetch((c) => {
      if (c.path === "/auth/me") return { body: { id: 1, email: "anna@example.com", name: "Анна Иванова", created_at: "2026-11-01T09:30:00Z" } };
      if (c.path === "/users/me/stats") return { body: { meetings: 0, tasks_total: 0, tasks_by_status: { in_progress: 0, done: 0, postponed: 0 }, tasks_overdue: 0, next_deadline: null } };
      if (c.path === "/users/me/sessions") return { body: [] };
      if (c.path === "/meetings") return { body: [] };
    });
    const user = userEvent.setup();
    renderApp("/");

    await user.click(await screen.findByTestId("current-user"));
    expect(await screen.findByRole("heading", { name: "Личный кабинет" })).toBeInTheDocument();
  });
});
