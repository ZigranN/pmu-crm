import { beforeEach, describe, expect, it, vi } from "vitest";
import { PgDialect } from "drizzle-orm/pg-core";
import { PERMISSIONS } from "@/lib/permissions";

const mocks = vi.hoisted(() => ({ permission: vi.fn(), select: vi.fn(), read: vi.fn(), write: vi.fn(), clear: vi.fn(), takeover: vi.fn(), enabled: vi.fn() }));
vi.mock("@/db", () => ({ db: { select: mocks.select } }));
vi.mock("@/server/auth/context", () => ({ requireBrowserStudioPermission: mocks.permission }));
vi.mock("@/features/ai/server/qa-service", () => ({ assertQaEnabled: mocks.enabled, readQaPreview: mocks.read, writeQaMessage: mocks.write, clearQaPreview: mocks.clear, updateQaTakeover: mocks.takeover }));

import { getQaPreview, resetQaPreview, sendQaMessage, setQaTakeover } from "@/features/ai/server/qa-actions";

describe("QA actions authorization", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.permission.mockResolvedValue({ studioId: "studio", userId: "user", membershipId: "member" });
  });

  it.each([getQaPreview, () => sendQaMessage("test"), resetQaPreview, () => setQaTakeover(true)])("denies every action for non-explicit roles", async (action) => {
    mocks.select.mockReturnValue({ from: () => ({ innerJoin: () => ({ where: () => ({ limit: async () => [{ role: "ASSISTANT" }] }) }) }) });
    await expect(action()).rejects.toThrow("QA access denied");
    expect(mocks.permission).toHaveBeenCalled();
    expect(mocks.read).not.toHaveBeenCalled();
    expect(mocks.write).not.toHaveBeenCalled();
    expect(mocks.clear).not.toHaveBeenCalled();
    expect(mocks.takeover).not.toHaveBeenCalled();
  });

  it.each(["OWNER", "ADMIN"])("passes authenticated scope for %s and scopes membership to the active studio", async (role) => {
    let condition: unknown;
    mocks.select.mockReturnValue({ from: () => ({ innerJoin: () => ({ where: (value: unknown) => { condition = value; return { limit: async () => [{ role }] }; } }) }) });
    await sendQaMessage("test");
    expect(mocks.permission).toHaveBeenCalledWith(PERMISSIONS.AI_USE);
    expect(mocks.enabled).toHaveBeenCalledWith(process.env);
    const query = new PgDialect().sqlToQuery(condition as Parameters<PgDialect["sqlToQuery"]>[0]);
    expect(query.params).toEqual(["member", "studio", "user", true]);
    expect(mocks.write).toHaveBeenCalledWith({ studioId: "studio", userId: "user" }, "test");
  });

  it.each([getQaPreview, () => sendQaMessage("test"), resetQaPreview, () => setQaTakeover(true)])("denies every action when authentication or AI_USE fails", async (action) => {
    mocks.permission.mockRejectedValueOnce(new Error("denied"));
    await expect(action()).rejects.toThrow("denied");
    expect(mocks.permission).toHaveBeenCalledWith(PERMISSIONS.AI_USE);
    expect(mocks.select).not.toHaveBeenCalled();
    expect(mocks.read).not.toHaveBeenCalled();
    expect(mocks.write).not.toHaveBeenCalled();
    expect(mocks.clear).not.toHaveBeenCalled();
    expect(mocks.takeover).not.toHaveBeenCalled();
  });

  it.each([getQaPreview, () => sendQaMessage("test"), resetQaPreview, () => setQaTakeover(true)])("denies every action when the feature gate fails", async (action) => {
    mocks.enabled.mockImplementationOnce(() => { throw new Error("disabled"); });
    await expect(action()).rejects.toThrow("disabled");
    expect(mocks.permission).not.toHaveBeenCalled();
    expect(mocks.write).not.toHaveBeenCalled();
  });

  it("denies a membership not found in the active studio", async () => {
    mocks.select.mockReturnValue({ from: () => ({ innerJoin: () => ({ where: () => ({ limit: async () => [] }) }) }) });
    await expect(getQaPreview()).rejects.toThrow("QA access denied");
    expect(mocks.read).not.toHaveBeenCalled();
  });
});