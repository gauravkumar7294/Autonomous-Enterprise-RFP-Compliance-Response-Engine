import { readdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { MIGRATIONS } from "./migrate.js";

describe("migrations list", () => {
  it("lists every .sql file in db/migrations, in order", async () => {
    const dir = fileURLToPath(new URL("./migrations", import.meta.url));
    const files = (await readdir(dir)).filter((f) => f.endsWith(".sql")).sort();
    expect(MIGRATIONS.map((m) => m.name)).toEqual(files);
  });
});
