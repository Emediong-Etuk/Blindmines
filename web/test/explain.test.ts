import { describe, expect, it } from "vitest";
import { BaseError } from "viem";
import { ERROR_TEXT, UserFacingError, explain, isZeroHandle } from "@/lib/game";

describe("explain", () => {
  it("passes user-facing messages through", () => {
    expect(explain(new UserFacingError("Wrong network"))).toBe("Wrong network");
  });
  it("maps wallet rejections, missing gas and timeouts to plain words", () => {
    expect(explain(new BaseError("User rejected the request."))).toMatch(/rejected the signature/);
    expect(explain(new BaseError("insufficient funds for gas * price + value"))).toMatch(/Sepolia ETH/);
    expect(explain(new Error("request timed out"))).toMatch(/nothing was lost/);
  });
  it("has a message for every encrypted error code the contract can set", () => {
    for (const c of [1, 2, 3]) expect(ERROR_TEXT[c]).toMatch(/\S/);
    expect(ERROR_TEXT[2]).toMatch(/refunded/);
    expect(ERROR_TEXT[3]).toMatch(/refunded/);
  });
  it("recognises the zero handle", () => {
    expect(isZeroHandle(("0x" + "0".repeat(64)) as `0x${string}`)).toBe(true);
    expect(isZeroHandle(("0x" + "0".repeat(63) + "1") as `0x${string}`)).toBe(false);
  });
});
