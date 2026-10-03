import { describe, expect, it } from "vitest";
import { memberRemovalBlock } from "@/server/auth/team";

/** Quitar del equipo: solo el propietario, y nunca al propietario. */

const owner = { userId: "usr_owner", organizationId: "org_1", role: "owner" };
const member = { userId: "usr_m1", organizationId: "org_1", role: "member" };

describe("quién puede quitar a quién", () => {
  it("el propietario quita a un miembro", () => {
    expect(memberRemovalBlock(owner, { userId: "usr_m2", role: "member" })).toBeNull();
  });

  it("un miembro no puede quitar a nadie", () => {
    expect(memberRemovalBlock(member, { userId: "usr_m2", role: "member" })?.status).toBe(403);
  });

  it("nadie quita al propietario, ni él mismo", () => {
    expect(memberRemovalBlock(owner, { userId: "usr_owner", role: "owner" })?.status).toBe(409);
    expect(memberRemovalBlock(owner, { userId: "usr_otro", role: "owner" })?.status).toBe(409);
  });
});
