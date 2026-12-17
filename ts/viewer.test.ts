import { expect, test } from "bun:test";
import { encode, decode } from "./n2";
import { Reader } from "../www/reader.js";

async function unpack(r: Reader, node: any): Promise<any> {
  const n = r.resolve(node);
  if (n.type === 3) return new Uint8Array(await r.blob.slice(n.start, n.header).arrayBuffer());
  if (n.type !== 4 && n.type !== 5) return n.value;
  const entries = [];
  let cursor;
  do {
    const page = await r.entries(n, cursor);
    for (const { key, child } of page.items) {
      const value = await unpack(r, child);
      entries.push(key ? [await unpack(r, key), value] : value);
    }
    cursor = page.next;
  } while (cursor);
  return n.type === 4 ? entries : Object.fromEntries(entries);
}

for (const sample of ["sky", "game", "weather"]) {
  test(sample + " matches reference decoder", async () => {
    const blob = Bun.file(new URL("../www/samples/" + sample + ".n2", import.meta.url));
    const r = new Reader(blob);
    const root = await r.node(blob.size);
    expect(await unpack(r, root)).toEqual(decode(new Uint8Array(await blob.arrayBuffer())));
    if (sample === "sky") expect(r.read).toBeLessThan(1024);
  });
}

test("primitive values and references", async () => {
  const value = [false, true, null, -14, 256, -65000, 1.25, 9007199254740993n, "🌒", "🌒"];
  const blob = new Blob([encode(value)]);
  const r = new Reader(blob);
  expect(await unpack(r, await r.node(blob.size))).toEqual(value);
});

test("bad lengths, constants and pointer chains are bounded", async () => {
  for (const data of [[], [95], [255], [227], [0, ...Array(100).fill(192)]]) {
    const r = new Reader(new Blob([Uint8Array.from(data)]));
    await expect(r.node(data.length)).rejects.toThrow();
  }
});
