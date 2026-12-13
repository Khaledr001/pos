import { describe, expect, it } from "vitest";
import { parseReply, renewsLabel } from "./assistant";

describe("parseReply", () => {
  it("reads paragraphs, bold and code", () => {
    expect(parseReply("**52 items** are low.\n\nSee `SKU-1`.")).toEqual([
      { kind: "p", parts: [{ kind: "bold", text: "52 items" }, { kind: "text", text: " are low." }] },
      { kind: "p", parts: [{ kind: "text", text: "See " }, { kind: "code", text: "SKU-1" }, { kind: "text", text: "." }] },
    ]);
  });

  it("reads bullet and numbered lists, and a lead-in line before one", () => {
    const blocks = parseReply("Top three:\n1. Burger\n2. Cola\n3. Fries");
    expect(blocks[0]).toEqual({ kind: "p", parts: [{ kind: "text", text: "Top three:" }] });
    expect(blocks[1]).toMatchObject({ kind: "ol", items: [[{ text: "Burger" }], [{ text: "Cola" }], [{ text: "Fries" }]] });
    expect(parseReply("- a\n- b")[0]).toMatchObject({ kind: "ul" });
  });

  it("keeps markup and links as plain text", () => {
    const blocks = parseReply('<img src="https://evil.example/x?d=1"> [click](https://evil.example)');
    expect(blocks).toEqual([{ kind: "p", parts: [{ kind: "text", text: '<img src="https://evil.example/x?d=1"> [click](https://evil.example)' }] }]);
  });
});

describe("renewsLabel", () => {
  it("names the renewal day", () => {
    expect(renewsLabel("2027-01-01")).toBe("1 Jan");
  });
});
