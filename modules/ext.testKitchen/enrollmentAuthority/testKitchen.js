const NAME = 'test-kitchen';

const { processRawValue } = require( './utils.js' );
const {
	SUBJECT_ID_OVERRIDDEN,
	getAssignments: getOverrides
} = require( './overrides.js' );

// This MUST be kept in sync with the Varnish configuration that adds the Server-Timing header to
// the response. See
// https://gerrit.wikimedia.org/g/operations/puppet/+/33c2c7f16099cd1aa8e30915fa1d80af391e4324/modules/varnish/templates/wikimedia-frontend.vcl.erb#1209
const HEADER_NAME = 'WMF-Uniq';

const SEPARATOR_HEADER = '=';

// This MUST be kept in sync with the EventGate event transformer that hoists subject IDs from
// the X-Experiment-Enrollments header into the experiment.subject_id field. See
// https://gitlab.wikimedia.org/repos/data-engineering/eventgate-wikimedia/-/blob/37077aee3fee35cd2c45707f6851c6a6620bb697/lib/experiments.js#L216
const SUBJECT_ID_AWAITING = 'awaiting';

// ---

/**
 * Gets the assignments sent by MediaWiki, which may include overrides and assignments sent to
 * MediaWiki by the CDN. These overlaps will be resolved when the assignments are combined in the
 * enrollment authority callback below.
 *
 * @return {Object<string, mw.testKitchen.PartialEnrollmentConfig>}
 *
 * @ignore
 */
function getServerAssignments() {
	/** @type {mw.testKitchen.wgTestKitchenUserExperiments|null} */
	const wgTestKitchenUserExperiments = mw.config.get( 'wgTestKitchenUserExperiments' );

	if ( !wgTestKitchenUserExperiments ) {
		// TODO: Should this be logged?
		return {};
	}

	return wgTestKitchenUserExperiments.enrolled.reduce(
		( acc, enrolled ) => {
			acc[ enrolled ] = {
				assigned: wgTestKitchenUserExperiments.assigned[ enrolled ],
				subject_id: wgTestKitchenUserExperiments.subject_ids[ enrolled ],
				is_override: false
			};

			return acc;
		},
		{}
	);
}

// ---

/**
 * @type {Promise<string>|null}
 *
 * @ignore
 */
let rawHeaderPromise = null;

/**
 * Gets the raw value of the external-facing experiment enrollments header.
 *
 * This function is memoized and returns the same value for the lifetime of the module.
 *
 * @return {Promise<string>}
 *
 * @ignore
 */
function getRawHeader() {
	if ( rawHeaderPromise ) {
		return rawHeaderPromise;
	}

	rawHeaderPromise = new Promise( ( resolve ) => {
		const observer = new PerformanceObserver(
			( list ) => {

				/** @type {PerformanceResourceTiming[]} */
				const entries = list.getEntries();
				let result = '';

				entries.forEach( ( entry ) => {
					if ( !entry.serverTiming ) {
						return;
					}

					entry.serverTiming.forEach( ( serverTimingEntry ) => {
						if ( serverTimingEntry.name === HEADER_NAME ) {
							result = serverTimingEntry.description;
						}
					} );
				} );

				observer.disconnect();

				resolve( result );
			} );

		try {
			observer.observe( {
				type: 'navigation',
				buffered: true
			} );
		} catch ( e ) {
			// iOS 12 Safari doesn't support both (1) the single-`type` form of
			// observe() and throws synchronously; and (2) buffered mode, where
			// past entries are also processed. We could solve for (1) but
			// wouldn't be able to retrieve the external-facing enrollments
			// header from the initial response because of (2).
			//
			// Resolve with no enrollments rather than aborting module-execute
			// as we can't meaningfully recover (T423287).
			resolve( '' );
		}
	} );

	return rawHeaderPromise;
}

/**
 * Gets the enrollments from the raw external-facing enrollments header.
 *
 * @return {Promise<Object<string,mw.testKitchen.PartialEnrollmentConfig>>}
 *
 * @ignore
 */
function getHeaderAssignments() {
	return getRawHeader().then(
		( rawHeader ) => {
			let headerAssignments;

			try {
				headerAssignments = processRawValue( rawHeader, SEPARATOR_HEADER );
			} catch ( e ) {
				mw.errorLogger.logError( e, 'error.test_kitchen.process_header' );

				return {};
			}

			return Object.entries( headerAssignments )
				.reduce(
					( acc, [ enrolled, assigned ] ) => {
						acc[ enrolled ] = {
							assigned,
							subject_id: SUBJECT_ID_AWAITING,
							is_override: false
						};

						return acc;
					},
					{}
				);
		}
	);
}

// ---

/**
 * Gets the enrollments set using any of the override mechanisms provided by Test Kitchen.
 *
 * @return {Object<string,mw.testKitchen.PartialEnrollmentConfig>}
 *
 * @ignore
 */
function getOverriddenAssignments() {
	return Object.entries( getOverrides() )
		.reduce(
			( acc, [ enrolled, assigned ] ) => {
				acc[ enrolled ] = {
					assigned,
					subject_id: SUBJECT_ID_OVERRIDDEN,
					is_override: true
				};

				return acc;
			},
			{}
		);
}

// ---

module.exports = {
	NAME,
	callback() {
		return getHeaderAssignments().then(
			( fromHeader ) => Object.assign(
				getServerAssignments(),
				fromHeader,
				getOverriddenAssignments()
			)
		);
	}
};

if ( window.QUnit ) {
	module.exports.setRawHeaderValue = ( value ) => {
		rawHeaderPromise = Promise.resolve( value );
	};
}
