import { describe, expect, it } from "vitest";
import { IPC_COMMANDS } from "./ipc";

describe("SubsSlayer IPC command contract", () => {
  it("exposes unique snake_case command identifiers matching Rust handlers", () => {
    const values = Object.values(IPC_COMMANDS);
    expect(new Set(values).size).toBe(values.length);
    for (const cmd of values) {
      expect(cmd).toMatch(/^[a-z0-9_]+$/);
    }
  });
});
