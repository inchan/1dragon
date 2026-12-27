import baseConfig from '@1dragon/eslint-config'

/**
 * ESLint configuration for apps/web
 * Extends base FSD layer enforcement from @1dragon/eslint-config
 */
export default [
	{
		ignores: ['dist/**', 'node_modules/**', 'coverage/**', 'playwright-report/**'],
	},
	...baseConfig,
]
