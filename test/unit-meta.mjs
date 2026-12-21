// Unit tests for src/meta.ts (song properties). Run: npm test
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import * as cp from "../src/chordpro.ts";
import * as meta from "../src/meta.ts";

const here = dirname(fileURLToPath(import.meta.url));
let n = 0;
const test = (name, fn) => { fn(); n++; };

test("song properties", () => {
  const doc = cp.parse(`{title: Morning Field}
{artist: Ann Example}
{artist: Ben Example}
{key: E}
{tempo: 68}
{year: 2016}
{time: 6/8}
{ccli: 1234567}
{meta: Spotify https://open.spotify.com/track/example}
{meta: tags opener, #slow}
{meta: tag fast}
{meta: empty}
{comment: not a property}
{start_of_verse}
[E]Sun on the [A]field
{end_of_verse}
`);
  assert.deepEqual(meta.songProperties(doc), {
    title: "Morning Field", artist: ["Ann Example", "Ben Example"], key: "E", tempo: 68, year: 2016, time: "6/8",
    ccli: "1234567", spotify: "https://open.spotify.com/track/example", tags: ["opener", "slow", "fast"],
  });
  assert.deepEqual(meta.songProperties(cp.parse("[G]just chords\n")), {});
  assert.deepEqual(meta.songProperties(cp.parse("{tempo: fast}\n")), { tempo: "fast" }, "not a number: kept as text");
});

test("meta directives", () => {
  assert.deepEqual(meta.splitMeta(" Spotify  https://x.example/a "), ["spotify", "https://x.example/a"]);
  assert.deepEqual(meta.splitMeta("lonely"), ["lonely", ""]);
  assert.equal(meta.splitMeta(""), null);
  assert.ok(meta.isUrl("https://open.spotify.com/track/x") && !meta.isUrl("Spotify") && !meta.isUrl("https://a b"));
});

test("fixture songs give JSON properties", () => {
  const dir = join(here, "fixtures", "songs");
  for (const f of readdirSync(dir)) {
    const p = join(dir, f);
    if (statSync(p).isFile() && f.endsWith(".cho")) assert.equal(typeof JSON.stringify(meta.songProperties(cp.parse(readFileSync(p, "utf8")))), "string");
  }
});
console.log(`ok: song properties, ${n} tests`);
