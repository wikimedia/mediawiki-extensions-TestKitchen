QUnit.module( 'ext.testKitchen/enrollmentAuthority/testKitchen', QUnit.newMwEnvironment( {
	config: {
		wgTestKitchenUserExperiments: {
			enrolled: [
				'foo',
				'bar'
			],
			assigned: {
				foo: 'treatment',
				bar: 'control'
			},
			subject_ids: {
				foo: 'overridden',
				bar: '1234567890'
			},
			overrides: [ 'foo' ]
		}
	},
	beforeEach() {
		this.testKitchen = require( 'ext.testKitchen/enrollmentAuthority/testKitchen.js' );
		this.overrides = require( 'ext.testKitchen/enrollmentAuthority/overrides.js' );

		// getAssignments() may have been called elsewhere and the value been cached at the module
		// level
		this.overrides.setAssignments( null );
	}
} ) );

QUnit.test( 'it should handle an invalid header', async function ( assert ) {
	this.sandbox.stub( mw.errorLogger, 'logError' );

	this.testKitchen.setRawHeaderValue( ';garbage;' );

	await this.testKitchen.callback();

	assert.strictEqual( mw.errorLogger.logError.callCount, 1 );

	const args = mw.errorLogger.logError.args[ 0 ];

	assert.true( args[ 0 ] instanceof Error, 'It passes through the error' );
	assert.strictEqual( args[ 1 ], 'error.test_kitchen.process_header' );
} );

QUnit.test( 'it should combine all sources of assignments', async function ( assert ) {
	this.testKitchen.setRawHeaderValue( 'baz=qux;' );

	assert.deepEqual(
		await this.testKitchen.callback(),
		{
			foo: {
				assigned: 'treatment',
				subject_id: 'overridden',
				is_override: true
			},
			bar: {
				assigned: 'control',
				subject_id: '1234567890',
				is_override: false
			},
			baz: {
				assigned: 'qux',
				subject_id: 'awaiting',
				is_override: false
			}
		}
	);
} );

QUnit.test( 'it should handle overrides of assignments in the header', async function ( assert ) {
	mw.config.set( 'wgTestKitchenUserExperiments', {
		enrolled: [],
		assigned: {},
		subject_ids: {},
		overrides: []
	} );
	this.testKitchen.setRawHeaderValue( 'foo=control;' );
	this.overrides.setAssignments( {
		foo: 'treatment'
	} );

	assert.deepEqual(
		await this.testKitchen.callback(),
		{
			foo: {
				assigned: 'treatment',
				subject_id: 'overridden',
				is_override: true
			}
		}
	);
} );

QUnit.test( 'it should handle overrides of no assignments', async function ( assert ) {
	mw.config.set( 'wgTestKitchenUserExperiments', {
		enrolled: [],
		assigned: {},
		subject_ids: {},
		overrides: []
	} );
	this.overrides.setAssignments( {
		foo: 'control'
	} );

	assert.deepEqual(
		await this.testKitchen.callback(),
		{
			foo: {
				assigned: 'control',
				subject_id: 'overridden',
				is_override: true
			}
		}
	);
} );
