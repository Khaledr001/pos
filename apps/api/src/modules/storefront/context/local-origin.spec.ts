import { describe, expect, it } from "vitest";
import { reachableOrigin } from "./local-origin.js";

describe("reachableOrigin", () => {
  it("sends a local shop with no port to the storefront dev server", () => {
    expect(reachableOrigin("http://cholti.localhost")).toBe("http://cholti.localhost:3002");
    expect(reachableOrigin("https://localhost/")).toBe("http://localhost:3002");
  });

  it("leaves a local address with a port, and every public address, as they are", () => {
    expect(reachableOrigin("http://localhost:3002")).toBe("http://localhost:3002");
    expect(reachableOrigin("https://shop.example.ae/")).toBe("https://shop.example.ae");
    expect(reachableOrigin("https://cholti.devsfleet.com")).toBe("https://cholti.devsfleet.com");
  });
});
