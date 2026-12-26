import { describe, expect, it } from "vitest";
import { hashOf, matchRoute } from "../src/lib/router";

describe("router", () => {
  it("strips hash fragments before matching routes", () => {
    expect(matchRoute("/help")).toEqual({ name: "help" });
    expect(matchRoute("/help#mcp")).toEqual({ name: "help" });
    expect(matchRoute("/help/#filters")).toEqual({ name: "help" });
    expect(matchRoute("/recipes/red-lentil-dal?servings=6#steps")).toEqual({ name: "recipe", id: "red-lentil-dal" });
    expect(matchRoute("/recipes/new?import=tok123#top")).toEqual({ name: "new", importToken: "tok123" });
    expect(matchRoute("/shopping#dairy")).toEqual({ name: "shopping" });
    expect(matchRoute("/nope#mcp")).toEqual({ name: "notFound" });
  });

  it("extracts decoded hash anchors", () => {
    expect(hashOf("/help#mcp")).toBe("mcp");
    expect(hashOf("/help?a=1#my%20section")).toBe("my section");
    expect(hashOf("/help#")).toBeNull();
    expect(hashOf("/help")).toBeNull();
  });
});
