import { describe, expect, it } from "vitest";
import { CreateKitchenStationSchema, SetKitchenStationSchema, UpdateKitchenStationSchema } from "./dto.js";
import { effectiveStation } from "./kitchen.service.js";

describe("effectiveStation", () => {
  const byPath = new Map([
    ["drinks", { kitchenStation: "bar" }],
    ["drinks/hot", { kitchenStation: null }],
    ["drinks/hot/coffee", { kitchenStation: "barista" }],
    ["mains", { kitchenStation: null }],
    ["mains/burgers", { kitchenStation: "grill" }],
  ]);

  it("uses the category's own station", () => {
    expect(effectiveStation("mains/burgers", byPath)).toBe("grill");
    expect(effectiveStation("drinks/hot/coffee", byPath)).toBe("barista");
  });

  it("inherits the nearest parent's", () => {
    expect(effectiveStation("drinks/hot", byPath)).toBe("bar");
  });

  it("is null when nothing up the path names one", () => {
    expect(effectiveStation("mains", byPath)).toBeNull();
    expect(effectiveStation("desserts", byPath)).toBeNull();
  });
});

describe("kitchen station input", () => {
  const branchId = "1d593922-b510-43cf-8e57-09e5fe2275fb";

  it("lowercases the code and defaults the rest", () => {
    expect(CreateKitchenStationSchema.parse({ branchId, code: "Grill", name: "Grill" })).toEqual({
      branchId,
      code: "grill",
      name: "Grill",
      printerAddress: null,
      paperWidth: 80,
      copies: 1,
      sortOrder: 0,
      isActive: true,
    });
  });

  it("takes a network printer or a device path, and an empty field as not set up", () => {
    expect(UpdateKitchenStationSchema.parse({ printerAddress: "tcp://192.168.1.50:9100" }).printerAddress).toBe("tcp://192.168.1.50:9100");
    expect(UpdateKitchenStationSchema.parse({ printerAddress: "/dev/usb/lp1" }).printerAddress).toBe("/dev/usb/lp1");
    expect(UpdateKitchenStationSchema.parse({ printerAddress: "" }).printerAddress).toBeNull();
  });

  it("refuses anything else as a printer address", () => {
    for (const bad of ["http://192.168.1.50", "192.168.1.50", "/etc/passwd", "/dev/usb/../../etc/passwd", "tcp://x:9100; rm -rf"]) {
      expect(UpdateKitchenStationSchema.safeParse({ printerAddress: bad }).success, bad).toBe(false);
    }
  });

  it("refuses a code with spaces or capitals after trimming, and paper other than 58/80", () => {
    expect(CreateKitchenStationSchema.safeParse({ branchId, code: "hot line", name: "x" }).success).toBe(false);
    expect(UpdateKitchenStationSchema.safeParse({ paperWidth: 76 }).success).toBe(false);
    expect(SetKitchenStationSchema.parse({ kitchenStation: null })).toEqual({ kitchenStation: null });
  });
});
