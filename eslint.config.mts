import obsidianmd from 'eslint-plugin-obsidianmd';
import globals from 'globals';
import { globalIgnores, defineConfig } from 'eslint/config';

// proper nouns and note names in UI text
const SENTENCE_CASE = {
	ignoreWords: ['ChordPro', 'German', 'PDF', 'PDFs', 'PATH', 'JSON', 'H', 'B', 'Fis', 'Moll', 'fis-Moll', 'Em', 'G', 'C', 'D', 'Nashville', 'Space', 'Del'],
	ignoreRegex: [
		'→Bm', // chord names
		'“Chorus:”',
		'^(to |no |treble$|bass$|unknown )', // parts of a line, not text of their own
	],
};

export default defineConfig(
	globalIgnores([
		'node_modules',
		'dist',
		'test',
		'wasm',
		'esbuild.config.mjs',
		'version-bump.mjs',
		'versions.json',
		'main.js',
		'package.json',
		'package-lock.json',
		'tsconfig.json',
	]),
	{
		languageOptions: {
			globals: {
				...globals.browser,
			},
			parserOptions: {
				projectService: {
					allowDefaultProject: ['eslint.config.mts', 'manifest.json'],
				},
				tsconfigRootDir: import.meta.dirname,
				extraFileExtensions: ['.json'],
			},
		},
	},
	...obsidianmd.configs.recommendedWithLocalesEn,
	{
		rules: {
			'obsidianmd/ui/sentence-case': ['warn', SENTENCE_CASE],
			// @codemirror/* is provided by Obsidian at runtime (external in esbuild.config.mjs)
			'import/no-extraneous-dependencies': 'off',
		},
	},
	{
		files: ['src/i18n/en.ts'],
		rules: { 'obsidianmd/ui/sentence-case-locale-module': ['warn', SENTENCE_CASE] },
	},
);
