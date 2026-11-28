import { describe, expect, it } from "vitest";
import { dictionaries, translate } from "./i18n";

describe("dictionaries", () => {
  it("have exactly the same keys", () => {
    expect(Object.keys(dictionaries.vi).sort()).toEqual(
      Object.keys(dictionaries.en).sort(),
    );
  });

  it("interpolates params in English", () => {
    expect(translate("en", "joinedCount", { count: 12 })).toBe("12 joined");
    expect(translate("en", "ticketsOne", { count: 1 })).toBe("1 ticket");
  });

  it("interpolates params in Vietnamese", () => {
    expect(translate("vi", "joinedCount", { count: 12 })).toBe(
      "12 người đã vào",
    );
    expect(translate("vi", "ticketsOther", { count: 2 })).toBe("2 vé");
  });
});
