import { describe, expect, it } from "vitest";
import { canPlayHiNeighbor } from "./game.util";
import type { Member } from "./types";

const member = (id: number, homeCircleId: string | null) => ({ id, homeCircleId }) as Member;

describe("canPlayHiNeighbor", () => {
  const me = member(1, "a");

  it("needs three neighbors besides you", () => {
    const two = [me, member(2, "a"), member(3, "a"), member(4, "b")];
    expect(canPlayHiNeighbor(two, "a", 1)).toBe(false);
    expect(canPlayHiNeighbor([...two, member(5, "a")], "a", 1)).toBe(true);
  });

  it("isn't playable without a neighborhood", () => {
    const homeless = [1, 2, 3, 4].map((id) => member(id, null));
    expect(canPlayHiNeighbor(homeless, null, 1)).toBe(false);
  });
});
