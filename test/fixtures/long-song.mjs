// A long made-up song for layout tests (columns, paging, fullscreen).
const CHORDS = [["G", "D", "Em", "C"], ["C", "G", "Am", "F"], ["D", "A", "Bm", "G"]];
const WORDS = ["morning", "river", "mountain", "silver", "evening", "golden", "harbour", "meadow", "lantern", "window", "garden", "winter"];

export function longSong(title = "Long Test Song", verses = 8, lines = 4) {
  const out = [`{title: ${title}}`, "{key: G}", ""];
  let w = 0;
  const word = () => WORDS[w++ % WORDS.length];
  for (let v = 0; v < verses; v++) {
    const ch = CHORDS[v % CHORDS.length];
    const kind = v % 3 === 1 ? "chorus" : "verse";
    out.push(`{start_of_${kind}}`);
    for (let l = 0; l < lines; l++) {
      out.push(`[${ch[0]}]Walking by the ${word()} and the [${ch[1]}]${word()} light,` +
        ` we [${ch[2]}]sing about the ${word()} [${ch[3]}]tonight`);
    }
    out.push(`{end_of_${kind}}`, "");
  }
  return out.join("\n");
}
