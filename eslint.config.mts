import obsidianmd from 'eslint-plugin-obsidianmd';
import globals from 'globals';
import { globalIgnores, defineConfig } from 'eslint/config';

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
	...obsidianmd.configs.recommended,
	{
		rules: {
			// proper nouns and note names in UI text
			'obsidianmd/ui/sentence-case': ['warn', {
				ignoreWords: ['ChordPro', 'German', 'PDF', 'PDFs', 'PATH', 'JSON', 'H', 'B', 'Fis', 'Moll', 'fis-Moll', 'Em'],
			}],
			// @codemirror/* is provided by Obsidian at runtime (external in esbuild.config.mjs)
			'import/no-extraneous-dependencies': 'off',
		},
	},
);
