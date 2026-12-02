const { processRawValue } = require( './utils.js' );

const SEPARATOR_OVERRIDES = ':';
const OVERRIDE_PARAM_NAME = 'mpo';
const SUBJECT_ID_OVERRIDDEN = 'overridden';

/**
 * @param {Object<string,string>} acc
 * @param {string} rawValue
 * @param {string} type
 *
 * @ignore
 */
function processRawOverrideValue( acc, rawValue, type ) {
	if ( !rawValue ) {
		return;
	}

	if ( !rawValue.endsWith( ';' ) ) {
		rawValue += ';';
	}

	try {
		Object.assign( acc, processRawValue( rawValue, SEPARATOR_OVERRIDES ) );
	} catch ( e ) {
		mw.errorLogger.logError(
			e,
			`error.test_kitchen.process_raw_override_value.${ type }`
		);
	}
}

/**
 * @type {Object<string,string>|null}
 *
 * @ignore
 */
let assignments = null;

/**
 * This function is memoized and returns the same value for the lifetime of the module.
 *
 * @return {Object<string, string>}
 *
 * @ignore
 */
function getAssignments() {
	if ( assignments ) {
		return assignments;
	}

	assignments = {};

	/** @type {mw.testKitchen.wgTestKitchenUserExperiments|null} */
	const wgTestKitchenUserExperiments = mw.config.get( 'wgTestKitchenUserExperiments' );

	// In order of increasing priority, process and reconcile overridden enrollments from the
	// server, the cookie, and then the querystring.
	//
	// We process the cookie here because the server may not have been involved in processing the
	// request and therefore the overridden enrollments in the cookie may not be represented in
	// those sent by the server.
	//
	// We process the querystring here for completeness.
	if ( wgTestKitchenUserExperiments ) {
		wgTestKitchenUserExperiments.overrides.forEach( ( experimentName ) => {
			assignments[ experimentName ] = wgTestKitchenUserExperiments.assigned[ experimentName ];
		} );
	}

	processRawOverrideValue(
		assignments,
		mw.cookie.get( OVERRIDE_PARAM_NAME, null, '' ),
		'cookie'
	);

	processRawOverrideValue(
		assignments,
		new URLSearchParams( window.location.search ).get( OVERRIDE_PARAM_NAME ),
		'query'
	);

	return assignments;
}

function setCookieAndReload( value ) {
	mw.cookie.set( OVERRIDE_PARAM_NAME, value );

	// Reloading the window will break the QUnit unit tests. Only do so if we're not in a QUnit
	// testing environment.
	if ( !window.QUnit ) {
		window.location.reload();
	}
}

/**
 * Overrides an experiment enrolment and reloads the page.
 *
 * @param {string} experimentName The name of the experiment
 * @param {string} groupName The assigned group that will override the assigned one
 * @memberof mw.testKitchen
 */
function overrideExperimentGroup(
	experimentName,
	groupName
) {
	const rawOverrides = mw.cookie.get( OVERRIDE_PARAM_NAME, null, '' );
	const part = `${ experimentName }:${ groupName }`;

	if ( rawOverrides === '' ) {
		// If the cookie isn't set, then the value of the cookie is the given override.
		setCookieAndReload( part );
	} else if ( !rawOverrides.includes( `${ experimentName }:` ) ) {
		// If the cookie is set but doesn't have an override for the given experiment name/group
		// variant pair, then append the given override.
		setCookieAndReload( `${ rawOverrides };${ part }` );
	} else {
		setCookieAndReload( rawOverrides.replace(
			new RegExp( `${ experimentName }:[A-Za-z0-9][-_.A-Za-z0-9]+?(?=;|$)` ),
			part
		) );
	}
}

/**
 * Clears all enrolment overrides for the experiment and reloads the page.
 *
 * @param {string} experimentName
 * @memberof mw.testKitchen
 */
function clearExperimentOverride( experimentName ) {
	const rawOverrides = mw.cookie.get( OVERRIDE_PARAM_NAME, null, '' );

	let newRawOverrides = rawOverrides.replace(
		new RegExp( `;?${ experimentName }:[A-Za-z0-9][-_.A-Za-z0-9]+` ),
		''
	);

	// If the new cookie starts with a ';' character, then trim it.
	newRawOverrides = newRawOverrides.replace( /^;/, '' );

	// If the new cookie is empty, then clear the cookie.
	newRawOverrides = newRawOverrides || null;

	setCookieAndReload( newRawOverrides );
}

/**
 * Clears all experiment enrolment overrides for all experiments and reloads the page.
 *
 * @memberof mw.testKitchen
 */
function clearExperimentOverrides() {
	setCookieAndReload( null );
}

module.exports = {
	SUBJECT_ID_OVERRIDDEN,

	getAssignments,

	overrideExperimentGroup,
	clearExperimentOverride,
	clearExperimentOverrides
};

if ( window.QUnit ) {
	module.exports.setAssignments = ( value ) => {
		assignments = value;
	};
}
