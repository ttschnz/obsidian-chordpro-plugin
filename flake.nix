{
  # The ChordPro installation the PDF engine is built from (npm run build:wasm). flake.lock pins
  # nixpkgs, so a local build and the release workflow get the same ChordPro, byte for byte, and
  # produce the engine files described in wasm/engine.json.
  #
  #   nix develop -c npm run build:wasm     build the engine with the pinned ChordPro
  #   nix flake update                      move to a newer ChordPro (then rebuild and commit)
  description = "ChordPro Songs for Obsidian: pinned ChordPro for building the PDF engine";

  inputs.nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";

  outputs = { nixpkgs, ... }:
    let
      systems = [ "x86_64-linux" "aarch64-linux" "x86_64-darwin" "aarch64-darwin" ];
      forAll = f: nixpkgs.lib.genAttrs systems (system: f nixpkgs.legacyPackages.${system});
    in {
      packages = forAll (pkgs: rec {
        chordpro = pkgs.perlPackages.AppMusicChordPro;
        default = chordpro;
      });
      # Only chordpro: Node comes from your system (or actions/setup-node in CI).
      devShells = forAll (pkgs: {
        default = pkgs.mkShellNoCC { packages = [ pkgs.perlPackages.AppMusicChordPro ]; };
      });
    };
}
