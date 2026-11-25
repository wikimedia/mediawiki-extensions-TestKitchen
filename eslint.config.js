'use strict';

const { defineConfig, globalIgnores } = require( 'eslint/config' );
const wikimedia = require( 'eslint-config-wikimedia/flat' );

const rules = {
	camelcase: [
		'error',
		{
			properties: 'never'
		}
	],
	'jsdoc/check-tag-names': [
		'warn',
		{
			definedTags: [
				'experimental'
			]
		}
	]
};

module.exports = defineConfig( [
	globalIgnores( [
		// Build
		'vendor/',
		'**/docs/',

		// Language files written automatically by TranslateWiki
		'**/i18n/**/*.json',
		'!**/i18n/**/en.json',
		'!**/i18n/**/qqq.json'
	] ),

	{
		extends: [ wikimedia( 'client', 'jquery', 'mediawiki' ) ],
		rules
	},

	// QUnit tests
	{
		files: [ 'tests/qunit/**' ],
		// In this order, the main config overrides the QUnit config
		extends: [ wikimedia( 'qunit', 'client', 'jquery', 'mediawiki' ) ],
		rules
	}
] );
