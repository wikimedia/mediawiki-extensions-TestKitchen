const Registry = require( 'ext.testKitchen/enrollmentAuthority/Registry.js' );

QUnit.module( 'ext.testKitchen/enrollmentAuthority/Registry', QUnit.newMwEnvironment( {
	beforeEach() {
		this.registry = new Registry();
	}
} ) );

QUnit.test( 'it should be empty on initialization', async function ( assert ) {
	assert.deepEqual( this.registry.enrollmentConfigs, {} );
	assert.strictEqual( await this.registry.getEnrollmentConfig( 'one' ), null );
	assert.deepEqual( await this.registry.getAssignments(), {} );
} );

QUnit.test( 'it should throw when passed the same subject identifier type', function ( assert ) {
	const that = this;

	that.registry.register( 'foo', () => {} );

	assert.throws( () => {
		that.registry.register( 'foo', () => {} );
	} );
} );

QUnit.test( 'it handles synchronous updates from the enrollment authority', async function ( assert ) {
	this.registry.register(
		'one',
		() => ( {
			one: {
				assigned: 'control',
				subject_id: '1234567890',
				is_override: false
			}
		} )
	);

	assert.deepEqual(
		await this.registry.getEnrollmentConfig( 'one' ),
		{
			enrolled: 'one',
			assigned: 'control',
			subject_id: '1234567890',
			is_override: false
		}
	);
	assert.deepEqual(
		await this.registry.getAssignments(),
		{
			one: 'control'
		}
	);
} );
QUnit.test( 'it handles asynchronous updates from the enrollment authority', async function ( assert ) {
	let resolve;
	const promise = new Promise( ( r ) => {
		resolve = r;
	} );

	this.registry.register(
		'one',
		() => promise.then( () => ( {
			one: {
				assigned: 'control',
				subject_id: '1234567890',
				is_override: false
			}
		} ) )
	);

	assert.deepEqual( this.registry.enrollmentConfigs, {} );
	assert.deepEqual( this.registry.assignments, {}, 'The registry is still in its initial state' );

	resolve();

	assert.deepEqual(
		await this.registry.getEnrollmentConfig( 'one' ),
		{
			enrolled: 'one',
			assigned: 'control',
			subject_id: '1234567890',
			is_override: false
		}
	);
	assert.deepEqual(
		await this.registry.getAssignments(),
		{
			one: 'control'
		}
	);
} );

QUnit.test( 'it handles updates from multiple enrollment authorities', async function ( assert ) {
	this.registry.register( 'one', () => ( {
		one: {
			assigned: 'control',
			subject_id: '1234567890',
			is_override: false
		}
	} ) );

	this.registry.register(
		'two',
		() => new Promise( ( resolve ) => {
			resolve( {
				two: {
					assigned: 'treatment',
					subject_id: '0987654321',
					is_override: false
				}
			} );
		} )
	);

	assert.deepEqual(
		await this.registry.getEnrollmentConfig( 'one' ),
		{
			enrolled: 'one',
			assigned: 'control',
			subject_id: '1234567890',
			is_override: false,
			other_assigned: {
				two: 'treatment'
			}
		}
	);
	assert.deepEqual(
		await this.registry.getEnrollmentConfig( 'two' ),
		{
			enrolled: 'two',
			assigned: 'treatment',
			subject_id: '0987654321',
			is_override: false,
			other_assigned: {
				one: 'control'
			}
		}
	);
	assert.deepEqual(
		await this.registry.getAssignments(),
		{
			one: 'control',
			two: 'treatment'
		}
	);
} );

QUnit.test( 'it should throw on competing updates from multiple enrollment authorities', function ( assert ) {
	const newEnrollmentConfigs = {
		one: {
			assigned: 'control',
			subject_id: '1234567890',
			is_override: false
		}
	};

	this.registry.register( 'one', () => newEnrollmentConfigs );

	assert.throws( () => {
		this.registry.register( 'two', () => newEnrollmentConfigs );
	} );
} );

QUnit.test( 'it sets a default value for is_override', async function ( assert ) {
	this.registry.register( 'one', () => ( {
		one: {
			assigned: 'control',
			subject_id: '1234567890'
		}
	} ) );

	assert.deepEqual(
		await this.registry.getEnrollmentConfig( 'one' ),
		{
			enrolled: 'one',
			assigned: 'control',
			subject_id: '1234567890',
			is_override: false
		}
	);
} );

QUnit.test( 'it should handle callback throwing an error', function ( assert ) {
	this.sandbox.stub( mw.errorLogger, 'logError' );

	this.registry.register( 'one', () => {
		throw new Error( 'Hello, World!' );
	} );

	assert.strictEqual( mw.errorLogger.logError.callCount, 1 );

	const args = mw.errorLogger.logError.args[ 0 ];

	assert.true( args[ 0 ] instanceof Error, 'It passes through the error' );
	assert.strictEqual( args[ 1 ], 'error.test_kitchen.register_enrollment_authority' );
} );

QUnit.test( 'it should handle callback rejecting', async function ( assert ) {
	this.sandbox.stub( mw.errorLogger, 'logError' );

	this.registry.register(
		'one',
		() => new Promise( ( _, reject ) => {
			reject( new Error( 'Hello, World!' ) );
		} )
	);

	assert.deepEqual(
		await this.registry.getAssignments(),
		{}
	);

	assert.strictEqual( mw.errorLogger.logError.callCount, 1 );

	const args = mw.errorLogger.logError.args[ 0 ];

	assert.true( args[ 0 ] instanceof Error, 'It passes through the error' );
	assert.strictEqual( args[ 1 ], 'error.test_kitchen.register_enrollment_authority' );
} );

QUnit.test( 'it should handle the callback timing out', async function ( assert ) {
	const clock = this.sandbox.useFakeTimers();

	this.registry.register(
		'one',
		() => new Promise( ( resolve ) => {
			setTimeout(
				() => {
					resolve( {
						one: {
							assigned: 'control',
							subject_id: '1234567890',
							is_override: false
						}
					} );
				},
				500
			);
		} )
	);

	await clock.tickAsync( 200 );

	assert.deepEqual(
		await this.registry.getAssignments(),
		{},
		'Methods aren\'t blocked on the callback and resolve'
	);

	await clock.tickAsync( 550 );

	assert.deepEqual(
		await this.registry.getAssignments(),
		{},
		'Methods still aren\'t blocked and the callback result is ignored'
	);
} );

// ---

QUnit.test( '#getMatchingEnrollmentConfigs()', async function ( assert ) {
	this.registry.register( 'one', () => ( {
		one: {
			assigned: 'control',
			subject_id: '1234567890',
			is_override: false
		},
		oni: {
			assigned: 'treatment',
			subject_id: '0987654321',
			is_override: false
		}
	} ) );

	assert.deepEqual(
		await this.registry.getMatchingEnrollmentConfigs( 'foo' ),
		[]
	);

	assert.deepEqual(
		await this.registry.getMatchingEnrollmentConfigs( 'on' ),
		[
			{
				enrolled: 'one',
				assigned: 'control',
				subject_id: '1234567890',
				is_override: false,
				other_assigned: {
					oni: 'treatment'
				}
			},
			{
				enrolled: 'oni',
				assigned: 'treatment',
				subject_id: '0987654321',
				is_override: false,
				other_assigned: {
					one: 'control'
				}
			}
		],
		'It handles a partial match'
	);

	assert.deepEqual(
		await this.registry.getMatchingEnrollmentConfigs( 'one' ),
		[
			{
				enrolled: 'one',
				assigned: 'control',
				subject_id: '1234567890',
				is_override: false,
				other_assigned: {
					oni: 'treatment'
				}
			}
		],
		'It handles an exact match'
	);
} );

// ---

QUnit.test( '#getAssignments() disallows modification of internal state', async function ( assert ) {
	this.registry.register( 'one', () => ( {
		one: {
			assigned: 'control',
			subject_id: '1234567890',
			is_override: false
		}
	} ) );

	const assignments = await this.registry.getAssignments();

	assert.deepEqual( assignments, {
		one: 'control'
	} );

	const originalAssignments = Object.assign( {}, assignments );

	assignments.foo = 'bar';

	assert.deepEqual( this.registry.assignments, originalAssignments, 'The internal state hasn\'t been modified' );
} );
