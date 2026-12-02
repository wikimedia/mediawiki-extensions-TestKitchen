QUnit.module( 'ext.testKitchen/enrollmentAuthority/utils#processRawValue()', QUnit.newMwEnvironment( {
	beforeEach() {
		this.processRawValue = require( 'ext.testKitchen/enrollmentAuthority/utils.js' ).processRawValue;
	}
} ) );

QUnit.test.each(
	'it processes a valid raw value',
	[
		[ '', {} ],
		[
			'foo:bar;',
			{
				foo: 'bar'
			}
		],
		[
			'foo:bar;baz:qux;',
			{
				foo: 'bar',
				baz: 'qux'
			}
		]
	],
	function ( assert, [ rawValue, expected ] ) {
		assert.deepEqual(
			this.processRawValue( rawValue, ':' ),
			expected
		);
	}
);

QUnit.test.each(
	'it throws when the raw value is invalid',
	[
		[
			'foo:',
			'Unexpected end of raw value'
		],
		[
			'foo:bar',
			'Unexpected end of raw value'
		],
		[
			'foo;',
			'Unexpected \';\' while processing experiment name'
		],
		[
			'foo:bar:baz;',
			'Unexpected \':\' while processing group name'
		]
	],
	function ( assert, [ rawValue, expectedErrorMessage ] ) {
		const processRawValue = this.processRawValue;

		assert.throws(
			() => processRawValue( rawValue, ':' ),
			expectedErrorMessage
		);
	}
);
