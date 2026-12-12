import { beforeEach, describe, expect, it, vi } from "vitest";
import { tokenStorage } from "@/shared/api/tokenStorage";
import { mockFetch } from "@/test/fakeApi";
import { logoutUser, retryPendingLogout } from "./userApi";

beforeEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
  tokenStorage.clear();
});

describe("выход при недоступном сервере", () => {
  it("выходит локально и повторяет запрос позже", async () => {
    tokenStorage.set("a");
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("Failed to fetch"); }));
    await logoutUser();
    expect(tokenStorage.hasSession()).toBe(false);
    expect(tokenStorage.isLogoutPending()).toBe(true);

    const calls = mockFetch(() => ({ status: 204 }));
    await retryPendingLogout();
    expect(calls.map((c) => c.path)).toEqual(["/auth/logout"]);
    expect(tokenStorage.isLogoutPending()).toBe(false);
  });

  it("новый вход отменяет отложенный выход", async () => {
    tokenStorage.setLogoutPending(true);
    tokenStorage.set("new");
    const calls = mockFetch(() => ({ status: 204 }));
    await retryPendingLogout();
    expect(calls).toHaveLength(0);
  });
});
