import { render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { tokenStorage } from "@/shared/api/tokenStorage";
import { mockFetch } from "@/test/fakeApi";
import { AuthProvider, useAuth } from "./AuthContext";

function Status() {
  const { status, user } = useAuth();
  return <p>{status}:{user?.name ?? "-"}</p>;
}

const renderProvider = () =>
  render(
    <MemoryRouter>
      <AuthProvider>
        <Status />
      </AuthProvider>
    </MemoryRouter>,
  );

beforeEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
  tokenStorage.clear();
});

describe("AuthProvider при запуске приложения", () => {
  it("без сессии доводит до конца выход, который не дошёл до сервера", async () => {
    tokenStorage.setLogoutPending(true);
    const calls = mockFetch((c) => (c.path === "/auth/logout" ? { status: 204 } : undefined));

    renderProvider();

    expect(await screen.findByText("anonymous:-")).toBeInTheDocument();
    await waitFor(() => expect(calls.filter((c) => c.path === "/auth/logout" && c.method === "POST")).toHaveLength(1));
    await waitFor(() => expect(tokenStorage.isLogoutPending()).toBe(false));
  });

  it("без отложенного выхода лишних запросов не делает", async () => {
    const calls = mockFetch(() => undefined);
    renderProvider();
    expect(await screen.findByText("anonymous:-")).toBeInTheDocument();
    expect(calls).toHaveLength(0);
  });

  it("при действующей сессии восстанавливает пользователя", async () => {
    tokenStorage.set("access");
    mockFetch((c) =>
      c.path === "/auth/me" ? { body: { id: 1, email: "a@example.com", name: "Анна", created_at: "2026-11-01T09:30:00Z" } } : undefined,
    );
    renderProvider();
    expect(await screen.findByText("authenticated:Анна")).toBeInTheDocument();
  });
});
