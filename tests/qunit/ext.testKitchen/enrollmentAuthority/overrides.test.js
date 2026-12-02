QUnit.module( 'ext.testKitchen/enrollmentAuthority/overrides#getAssignments()', QUnit.newMwEnvironment( {
	beforeEach() {
		this.originalMPOCookie = mw.cookie.get( 'mpo' );
		mw.cookie.set( 'mpo', null );

		this.overrides = require( 'ext.testKitchen/enrollmentAuthority/overrides.js' );

		// getAssignments() may have been called elsewhere and the value been cached at the module-
		// level.
		this.overrides.setAssignments( null );
	},
	afterEach() {
		this.overrides.setAssignments( null );

		mw.cookie.set( 'mpo', this.originalMPOCookie );
	}
} ) );

QUnit.test( 'it should process the cookie value', function ( assert ) {
	// Note: This doesn't end with a ';', which processRawValue is expecting
	mw.cookie.set( 'mpo', 'foo:bar;baz:qux' );

	assert.deepEqual(
		this.overrides.getAssignments(),
		{
			foo: 'bar',
			baz: 'qux'
		}
	);
} );

QUnit.test( 'it should handle an empty cookie', function ( assert ) {
	assert.deepEqual(
		this.overrides.getAssignments(),
		{}
	);
} );

QUnit.test( 'it should memoize the result', function ( assert ) {
	mw.cookie.set( 'mpo', 'foo:bar;baz:qux' );

	assert.strictEqual(
		this.overrides.getAssignments(),
		this.overrides.getAssignments()
	);
} );

QUnit.test( 'it should log an error if processing the cookie value fails', function ( assert ) {
	mw.cookie.set( 'mpo', 'garbage;' );

	this.sandbox.stub( mw.errorLogger, 'logError' );

	assert.deepEqual(
		this.overrides.getAssignments(),
		{}
	);

	assert.strictEqual( mw.errorLogger.logError.callCount, 1 );

	const args = mw.errorLogger.logError.args[ 0 ];

	assert.true( args[ 0 ] instanceof Error, 'It passes through the error' );
	assert.strictEqual( args[ 1 ], 'error.test_kitchen.process_raw_override_value.cookie' );
} );

QUnit.test( 'it should process the value sent from the server', function ( assert ) {
	mw.config.set( 'wgTestKitchenUserExperiments', {
		overrides: [ 'foo', 'bar' ],
		assigned: {
			foo: 'control',
			bar: 'treatment'
		}
	} );

	assert.deepEqual(
		this.overrides.getAssignments(),
		{
			foo: 'control',
			bar: 'treatment'
		}
	);
} );
