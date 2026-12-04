QUnit.module( 'ext.testKitchen/eligibility', QUnit.newMwEnvironment( {
	beforeEach: function () {
		this.tk = mw.testKitchen.useFakeExperiments();
		this.experiment = this.tk.stubExperiment( 'foo', 'treatment' );
	},
	afterEach: function () {
		this.tk.restore();
	}
} ) );

QUnit.test( 'it returns the experiment when there is no check', function ( assert ) {
	assert.strictEqual( mw.testKitchen.getExperiment( 'foo' ), this.experiment );
	assert.strictEqual( this.experiment.eventCount, 0 );
} );

QUnit.test( 'it returns the experiment when the user is not excluded', function ( assert ) {
	const getExclusion = this.sandbox.stub().returns( { isUserExcluded: false } );

	assert.strictEqual( mw.testKitchen.getExperiment( 'foo', getExclusion ), this.experiment );
	assert.true( getExclusion.calledOnce );
	assert.true( getExclusion.calledWithExactly(), 'The check does not get the assigned group' );
	assert.strictEqual( this.experiment.eventCount, 0 );
} );

QUnit.test( 'it returns the experiment when the check returns nothing', function ( assert ) {
	assert.strictEqual( mw.testKitchen.getExperiment( 'foo', () => {} ), this.experiment );
	assert.strictEqual( this.experiment.eventCount, 0 );
} );

QUnit.test( 'it unenrolls the user and sends an event when the user is excluded', function ( assert ) {
	const actual = mw.testKitchen.getExperiment( 'foo', () => ( {
		isUserExcluded: true,
		exclusionReason: 'edit_count',
		interactionData: { performer: { edit_count: 200 } }
	} ) );

	assert.strictEqual( actual.getAssignedGroup(), null );
	assert.strictEqual( this.experiment.eventCount, 1 );
	assert.strictEqual( this.experiment.events[ 0 ].action, 'eligibility_check_fail' );
	assert.deepEqual( this.experiment.events[ 0 ].interactionData, {
		action_context: { reason: 'edit_count' },
		performer: { edit_count: 200 }
	} );
} );

QUnit.test( 'it does not call the check when the user is not enrolled', function ( assert ) {
	const getExclusion = this.sandbox.stub().returns( { isUserExcluded: true } );

	mw.testKitchen.getExperiment( 'bar', getExclusion );

	assert.true( getExclusion.notCalled );
} );

QUnit.test( 'it ignores the check when the enrollment is overridden', function ( assert ) {
	const applyExclusionCheck = require( 'ext.testKitchen/eligibility.js' );
	const consoleLog = this.sandbox.stub( console, 'log' );
	const getExclusion = this.sandbox.stub().returns( {
		isUserExcluded: true,
		exclusionReason: 'edit_count'
	} );

	assert.strictEqual(
		applyExclusionCheck( this.experiment, getExclusion, true ),
		this.experiment
	);
	assert.true( getExclusion.calledOnce );
	assert.strictEqual( this.experiment.eventCount, 0 );
	assert.true( consoleLog.calledOnce );
	assert.strictEqual( consoleLog.firstCall.args[ 1 ], 'edit_count' );
} );

QUnit.test( 'it unenrolls the user when the check throws', function ( assert ) {
	// Keep the test error out of the client error logs.
	this.sandbox.stub( mw.errorLogger, 'logError' );

	const actual = mw.testKitchen.getExperiment( 'foo', () => {
		throw new Error( 'Broken check' );
	} );

	assert.strictEqual( actual.getAssignedGroup(), null );
	assert.false( !!actual.isAssignedGroup( 'treatment' ) );

	// The experiment sends no events for an unenrolled user.
	actual.send( 'some_action' );
	assert.strictEqual( this.experiment.eventCount, 1 );
	assert.strictEqual( this.experiment.events[ 0 ].action, 'eligibility_check_fail' );
	assert.deepEqual( this.experiment.events[ 0 ].interactionData, {
		action_context: { reason: 'eligibility_check_error' }
	} );
} );

QUnit.test( 'it does not send an event when sendFailEvent is false', function ( assert ) {
	const actual = mw.testKitchen.getExperiment( 'foo', () => ( {
		isUserExcluded: true,
		exclusionReason: 'edit_count',
		sendFailEvent: false
	} ) );

	assert.strictEqual( actual.getAssignedGroup(), null );
	assert.strictEqual( this.experiment.eventCount, 0 );
} );
