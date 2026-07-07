import { describe, expect, it } from "vitest";
import { quotaFor, remainingTasks } from "./usage";

describe("quotaFor", () => {
  it("returns free quota", () => expect(quotaFor("free")).toBe(20));
  it("returns pro quota", () => expect(quotaFor("pro")).toBe(500));
  it("falls back to free for unknown plan", () =>
    expect(quotaFor("enterprise")).toBe(20));
});

describe("remainingTasks", () => {
  it("subtracts used from quota", () =>
    expect(remainingTasks("free", 5)).toBe(15));
  it("never goes negative", () =>
    expect(remainingTasks("free", 25)).toBe(0));
});
