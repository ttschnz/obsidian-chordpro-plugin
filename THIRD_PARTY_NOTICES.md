# Third-party software

ChordPro Songs itself is under the [MIT License](LICENSE). This file lists the third-party software it ships or downloads, and their licenses. The full license texts are in [`wasm/licenses/`](wasm/licenses/). They are also inside the downloaded engine file `chordpro-lib.tar`, under `licenses/`.

## In `main.js` (the plugin release)

| Component | Version | License | Source |
|---|---|---|---|
| zeroperl-ts (JavaScript host for zeroperl, runs the PDF engine in a Web Worker) | 1.0.10 | Apache-2.0 ([text](wasm/licenses/Apache-2.0.txt)) | [github.com/6over3/zeroperl-ts](https://github.com/6over3/zeroperl-ts), npm `@6over3/zeroperl-ts` |

`main.js` also contains a small loader patch to zeroperl-ts, described in [`wasm/worker-build.mjs`](wasm/worker-build.mjs).

## In the built-in PDF engine (downloaded on demand, not part of the plugin release)

The engine is attached to each GitHub release of this repository, built by the release workflow; its sizes and hashes are in [`wasm/engine.json`](wasm/engine.json). It consists of two files, and the plugin downloads them only after the user agrees.

### `zeroperl.wasm`

This is the unmodified `zeroperl.wasm` from `@6over3/zeroperl-ts`: Perl 5.42 compiled to WebAssembly (WASI).

| Component | License | Source |
|---|---|---|
| zeroperl (the WebAssembly build) | MIT ([text](wasm/licenses/zeroperl-MIT.txt)) | [github.com/6over3/zeroperl](https://github.com/6over3/zeroperl) |
| Perl 5 interpreter and core modules, compiled into the module | Artistic License 1.0 ([text](wasm/licenses/Artistic-1.0-Perl.txt)) or GPL 1.0 or later ([text](wasm/licenses/GPL-1.0-or-later.txt)), at your choice ("the same terms as Perl itself") | [perl.org](https://www.perl.org), [github.com/Perl/perl5](https://github.com/Perl/perl5) |

### `chordpro-lib.tar`

The Perl modules ChordPro needs, unmodified copies of the files from their distributions. Only the files ChordPro actually loads are included; `meta.json` in the tar lists them.

| Component | Version | License | Source |
|---|---|---|---|
| **ChordPro** (App-Music-ChordPro, including its resources: configs, `ChordProSymbols.ttf`, the bundled SVGPDF) by Johan Vromans | 6.050.7 | **Artistic License 2.0** ([text](wasm/licenses/Artistic-2.0.txt)) | [chordpro.org](https://www.chordpro.org), [github.com/ChordPro/chordpro](https://github.com/ChordPro/chordpro), CPAN `App::Music::ChordPro` |
| PDF::API2 | 2.049 | LGPL 2.1 or later ([text](wasm/licenses/LGPL-2.1-or-later.txt)) | [github.com/ssimms/pdfapi2](https://github.com/ssimms/pdfapi2), CPAN |
| Text::Layout | 0.037 | Artistic License 2.0 | [github.com/sciurius/perl-Text-Layout](https://github.com/sciurius/perl-Text-Layout), CPAN |
| Font::TTF | 1.06 | Artistic License 2.0 | [github.com/silnrsi/font-ttf](https://github.com/silnrsi/font-ttf), CPAN |
| Data::Printer | 1.001001 | Same terms as Perl (Artistic 1.0 or GPL 1.0+) | CPAN |
| File::HomeDir | 1.006 | Same terms as Perl | CPAN |
| File::LoadLines | 1.046 | Same terms as Perl | CPAN |
| File::Which | 1.27 | Same terms as Perl | CPAN |
| IO::String | 1.08 | Same terms as Perl | CPAN |
| String::Interpolate::Named | 1.03 | Same terms as Perl | CPAN |
| Shims for `Object::Pad`, `POSIX`, `Storable` and `mro` | — | MIT (part of this project) | [`wasm/shim/`](wasm/shim/) |

ChordPro's own LICENSE file grants the Artistic License 2.0. Some of its module headers, and its CPAN metadata, say "the same terms as Perl itself" instead. The ChordPro files in the engine are unmodified copies from the 6.050.7 distribution. They run unchanged; the `Object::Pad` shim translates the class syntax when the files are loaded, because zeroperl cannot load the compiled `Object::Pad` extension. ChordPro is not part of this project, and this project is not affiliated with it. The full source of every component is available from the links above.

## Not shipped

If you use the **Installed chordpro program** engine on desktop, the plugin runs the `chordpro` program you installed yourself. That program is not distributed with the plugin.
