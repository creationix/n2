// Run from this repository with bun ts/samples.ts to refresh the sample files.
import { encode, decode } from "./n2";
import { deepStrictEqual } from "node:assert";

const sky = {
  station: "North Ridge",
  exposure: 2.5,
  target: { name: "Mira", constellation: "Cetus", visible: true },
  // Simulated image in the middle of the record. Opening the root skips most of it.
  pixels: Uint8Array.from({ length: 512 * 512 }, (_, i) => ((i * 16807) % 7919) % 251),
  filters: ["Red", "Green", "Blue"],
  observer: "North Ridge",
};
const game = {
  player: "Juniper",
  level: 12,
  score: 5240,
  inventory: [
    { item: "Compass", count: 1 },
    { item: "Key", count: 3 },
    { item: "Bread", count: 7 },
  ],
  checkpoint: { room: "The quiet chamber beyond the northern stair", unlocked: true },
};
const weather = {
  site: "Willow Creek",
  units: ["°C", "hPa"],
  readings: Array.from({ length: 96 }, (_, i) => ({
    minute: i * 15,
    temperature: Math.round(100 * Math.sin(i / 15)) / 10,
    pressure: 1010 + (i % 15),
    verified: i % 6 !== 0,
  })),
  note: null,
};

for (const [name, value] of Object.entries({ sky, game, weather })) {
  const bytes = encode(value);
  deepStrictEqual(decode(bytes), value);
  await Bun.write(new URL("../www/samples/" + name + ".n2", import.meta.url), bytes);
}
