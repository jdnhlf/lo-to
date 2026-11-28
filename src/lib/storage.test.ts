import { beforeEach, describe, expect, it, vi } from "vitest";

describe("storage", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.restoreAllMocks();
  });

  it("returns the fallback for a missing key", async () => {
    await import("fake-indexeddb/auto");
    const { storage } = await import("./storage");

    await expect(storage.load("absent", 7)).resolves.toBe(7);
  });

  it("round-trips a value through IndexedDB", async () => {
    await import("fake-indexeddb/auto");
    const { storage } = await import("./storage");

    await storage.save("counter", { value: 3 });

    await expect(storage.load("counter", { value: 0 })).resolves.toEqual({
      value: 3,
    });
  });

  it("uses the memory fallback when IndexedDB is unavailable", async () => {
    vi.stubGlobal("indexedDB", undefined);
    const { storage } = await import("./storage");

    await storage.save("counter", 5);

    await expect(storage.mode()).resolves.toBe("memory");
    await expect(storage.load("counter", 0)).resolves.toBe(5);
  });
});
