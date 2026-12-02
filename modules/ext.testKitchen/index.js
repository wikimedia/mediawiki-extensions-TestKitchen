'use strict';

const { Experiment, UnenrolledExperiment, OverriddenExperiment } = require( './Experiment.js' );
const ContextualAttributesFactory = require( './ContextualAttributesFactory.js' );
const EventFactory = require( './EventFactory.js' );
const internalEventSender = require( './internalEventSender.js' );
const { Instrument, UnsampledInstrument } = require( './Instrument.js' );
const ExposureLogTracker = require( './ExposureLogTracker.js' );
const applyExclusionCheck = require( './eligibility.js' );
const {
	Registry,
	testKitchen,
	overrideExperimentGroup,
	clearExperimentOverride,
	clearExperimentOverrides
} = require( './enrollmentAuthority/index.js' );

const SCHEMA_ID = '/analytics/product_metrics/web/base/2.2.0';

const UINT32_MAX = 4294967295; // (2^32) - 1

/**
 * @typedef {Object} ConfigFromServer
 * @property {string} EveryoneExperimentEventIntakeServiceUrl
 * @property {string} LoggedInExperimentEventIntakeServiceUrl
 * @property {string} OverriddenExperimentEventIntakeServiceUrl
 * @property {string} InstrumentEventIntakeServiceUrl
 * @property {Object.<string,mw.testKitchen.PartialExperimentConfig>} experimentConfigs
 * @property {Object.<string,mw.testKitchen.PartialInstrumentConfig>} instrumentConfigs
 *
 * @ignore
 */

/**
 * @type {ConfigFromServer}
 *
 * @ignore
 */
let config = require( './config.json' );

const contextualAttributesFactory = new ContextualAttributesFactory();
const eventFactory = new EventFactory( contextualAttributesFactory );
const exposureLogTracker = new ExposureLogTracker();
const registry = new Registry();

registry.register( testKitchen.NAME, testKitchen.callback );

/**
 * @type {Map<string,mw.testKitchen.InstrumentInterface>}
 *
 * @ignore
 */
const instruments = new Map();

/**
 * Creates a new {@link mw.testKitchen.ExperimentInterface} instance given the experiment name and
 * an enrollment config.
 *
 * @param {mw.testKitchen.EnrollmentConfig} enrollmentConfig
 * @return {mw.testKitchen.ExperimentInterface}
 *
 * @ignore
 */
function newExperiment( enrollmentConfig ) {
	if ( !enrollmentConfig ) {
		return new UnenrolledExperiment();
	}

	const experimentName = enrollmentConfig.enrolled;
	const experimentConfig = config.experimentConfigs[ experimentName ];

	// It's an overridden experiment with no configuration registered in Test Kitchen. A default config will be used
	if ( enrollmentConfig.is_override && !experimentConfig ) {
		return new OverriddenExperiment(
			eventFactory,
			internalEventSender,
			config.OverriddenExperimentEventIntakeServiceUrl,
			{
				enrolled: experimentName,
				assigned: enrollmentConfig.assigned,
				subject_id: 'overridden',
				sampling_unit: 'overridden',
				stream_name: 'product_metrics.web_base',
				schema_id: SCHEMA_ID,
				contextual_attributes: [],
				other_assigned: enrollmentConfig.other_assigned,
				version: 'v1',
				phase_index: 0
			}
		);
	} else if ( !experimentConfig ) {
		return new UnenrolledExperiment();
	}

	const isLoggedInExperiment = experimentConfig.user_identifier_type === 'mw-user';
	const eventIntakeServiceUrl = isLoggedInExperiment ?
		config.LoggedInExperimentEventIntakeServiceUrl :
		config.EveryoneExperimentEventIntakeServiceUrl;

	/** @type {mw.testKitchen.ExperimentConfig} */
	const configToPass = {
		enrolled: experimentName,
		assigned: enrollmentConfig.assigned,
		subject_id: enrollmentConfig.subject_id,
		sampling_unit: experimentConfig.user_identifier_type,
		stream_name: experimentConfig.stream_name,
		schema_id: experimentConfig.schema_id,
		contextual_attributes: experimentConfig.contextual_attributes,
		exposure_version: experimentConfig.exposure_version,
		other_assigned: enrollmentConfig.other_assigned,
		version: experimentConfig.version,
		phase_index: experimentConfig.phase_index,
		start_date_utc: experimentConfig.start_date_utc
	};

	// It's an overridden experiment with a config registered already in Test Kitchen. That one will be used
	if ( enrollmentConfig.is_override ) {
		configToPass.subject_id = 'overridden';
		configToPass.sampling_unit = 'overridden';

		return new OverriddenExperiment(
			eventFactory,
			internalEventSender,
			config.OverriddenExperimentEventIntakeServiceUrl,
			configToPass
		);
	}

	return new Experiment(
		eventFactory,
		internalEventSender,
		eventIntakeServiceUrl,
		exposureLogTracker,
		configToPass
	);
}

/**
 * Gets the details of an experiment.
 *
 * This method returns a promise that will always resolve with an instance of
 * {@link mw.testKitchen.ExperimentInterface} that can:
 *
 * 1. Get information about the user's (more precisely, the subject's) enrollment in the experiment
 * 2. Send analytics events relating to the experiment
 *
 * @example
 * const myAwesomeDialog = require( 'my.awesome.dialog' );
 *
 * mw.testKitchen.getExperiment( 'my-awesome-non-cache-splitting-experiment' )
 *   .then( ( e ) => {
 *     [
 *       'open',
 *       'default-action',
 *       'primary-action'
 *     ].forEach( ( event ) => {
 *         myAwesomeDialog.on( event, () => e.send( event ) );
 *     } );
 *
 *     // Was the current user assigned to the treatment group?
 *     if ( e.isAssignedGroup( 'treatment' ) ) {
 *       myAwesomeDialog.primaryAction.label = 'Awesome!';
 *     }
 *   } );
 *
 * @example
 * // Exclude users with many edits. Excluded users send an "eligibility_check_fail" event and
 * // get an unenrolled experiment.
 * mw.testKitchen.getExperiment( 'my-awesome-experiment', () => {
 *   const editCount = mw.config.get( 'wgUserEditCount' );
 *   return {
 *     isUserExcluded: editCount > 150,
 *     exclusionReason: 'edit_count',
 *     interactionData: { performer: { edit_count: editCount } }
 *   };
 * } ).then( ( e ) => {
 *   // ...
 * } );
 *
 * @method getExperiment
 * @memberof mw.testKitchen
 *
 * @param {string} experimentName The experiment name
 * @param {mw.testKitchen.ExclusionCheck} [getExclusion] Experiment-specific eligibility check.
 *  It is called only if the user is enrolled. It does not get the assigned group, so that the
 *  same users are excluded from all groups. If the enrollment is overridden, then the result is
 *  logged and ignored. If it throws, then the user is excluded with the reason
 *  "eligibility_check_error".
 * @return {Promise<mw.testKitchen.ExperimentInterface>}
 */
function getExperiment( experimentName, getExclusion ) {
	return registry.getEnrollmentConfig( experimentName )
		.then(
			( enrollmentConfig ) => applyExclusionCheck(
				newExperiment( enrollmentConfig ),
				getExclusion,
				!!( enrollmentConfig && enrollmentConfig.is_override )
			)
		);
}

/**
 * Gets the details of all experiments with names that start with the given prefix.
 *
 * This method should only be used for experiments that repeat, e.g. a data collection activity that
 * lasts three weeks and repeats every week, and therefore usage is expected to be rare. In these
 * cases, this method can be used to minimize the number of code changes in the experiment.
 *
 * Note well that the details are returned in any order.
 *
 * @see mw.testKitchen.getExperiment
 *
 * @example
 * // The user is enrolled in the following experiments:
 * //
 * // - my-awesome-experiment-1
 * // - my-awesome-experiment-2
 * // - my-other-awesome-experiment
 *
 * // Gets the details of the "my-awesome-experiment-1" and "my-awesome-experiment-2" experiments
 * mw.testKitchen.getExperimentByPrefix( 'my-awesome-experiment-' );
 *
 * @method getExperimentsByPrefix
 * @memberof mw.testKitchen
 *
 * @package
 *
 * @param {string} experimentNamePrefix
 * @return {Promise<mw.testKitchen.ExperimentInterface[]>}
 */
function getExperimentsByPrefix( experimentNamePrefix ) {
	return registry.getMatchingEnrollmentConfigs( experimentNamePrefix )
		.then( ( matching ) => matching.map( newExperiment ) );
}

/**
 * Gets a map of experiment to group for all experiments that the current user is enrolled into.
 *
 * This method is internal and should only be used by other Test Kitchen components.
 * Currently, this method is only used by
 * [the Client Error Logging instrument in WikimediaEvents][0].
 *
 * [0]: https://gerrit.wikimedia.org/r/plugins/gitiles/mediawiki/extensions/WikimediaEvents/+/refs/heads/master/OWNERS.md#client-error-logging
 *
 * @method getAssignments
 * @memberof mw.testKitchen
 *
 * @package
 *
 * @return {Promise<Object<string,string>>}
 */
function getAssignments() {
	return registry.getAssignments();
}

/**
 * Registers an enrollment authority.
 *
 * NOTE: Please discuss registering an enrollment authority with the Experiment Platform team in the
 * #talk-to-experiment-platform Slack channel.
 *
 * An enrollment authority is an object that manages the enrollment of the user in experiments with
 * a subject identifier type for which it is responsible. For example, Test Kitchen registers an
 * enrollment authority that manages the enrollment of a user that is enrolled into experiments with
 * their Edge Unique or their central user ID.
 *
 * When the enrollment authority is registered, the callback is invoked immediately. The return
 * value of the callback is used when getting details of an experiment using
 * {@link mw.testKitchen.getExperiment()} etc.
 *
 * ```javascript
 * mw.testKitchen.registerEnrollmentAuthority(
 *   'my-awesome-enrollment-authority',
 *   () => ( {
 *     'my-awesome-experiment': {
 *       assigned: 'control',
 *       is_override: false,
 *       subject_id: '0x0ff1ce'
 *     }
 *   } )
 * );
 * ```
 *
 * Asynchronous callbacks are also supported:
 *
 * ```javascript
 * mw.testKitchen.registerEnrollmentAuthority(
 *   'my-other-awesome-enrollment-authority',
 *   () => return doBackgroundWork().then(
 *     () => ( {
 *       'my-other-awesome-experiment': {
 *         assigned: 'treatment',
 *         is_override: false,
 *         subject_id: '0xc0ffee'
 *     } )
 *   )
 * );
 * ```
 *
 * @method registerEnrollmentAuthority
 * @memberof mw.testKitchen
 *
 * @package
 *
 * @param {string} subjectIdentifierType The subject identifier type that the enrollment authority
 * @param {Function} callback
 * @return {Promise<void>} A promise that resolves when the enrollment authority has made its first
 *  update
 * @throws {Error} When an enrollment authority has already been registered for the subject
 *  identifier type
 */
function registerEnrollmentAuthority( subjectIdentifierType, callback ) {
	return registry.register( subjectIdentifierType, callback );
}

// ---

/**
 * This method is the same as https://gitlab.wikimedia.org/repos/data-engineering/metrics-platform/-/blob/759ce7203ad50776d1e29b1c0979ef3bb50c6a33/js/src/SamplingController.js#L22.
 * That method was written and maintained by the authors of this extension.
 *
 * @ignore
 *
 * @param {mw.testKitchen.InstrumentSamplingConfig} instrumentSamplingConfig
 */
function isInstrumentInSample( instrumentSamplingConfig ) {
	let id;
	const { performer } = contextualAttributesFactory.newContextualAttributes();

	switch ( instrumentSamplingConfig.unit ) {
		case 'pageview':
			id = performer.pageview_id;
			break;
		case 'session':
			id = performer.session_id;
			break;
		default:
			return false;
	}

	return parseInt( id.slice( 0, 8 ), 16 ) / UINT32_MAX < instrumentSamplingConfig.rate;
}

/**
 * Returns always a new InstrumentInterface instance for the given instrument name
 *
 * @ignore
 *
 * @param {string} instrumentName
 * @return {mw.testKitchen.InstrumentInterface}
 */
function newInstrument( instrumentName ) {
	const instrumentConfig = config.instrumentConfigs[ instrumentName ];

	if (
		!instrumentConfig ||
		( instrumentConfig.sample && !isInstrumentInSample( instrumentConfig.sample ) )
	) {
		return new UnsampledInstrument();
	}

	instrumentConfig.schema_id = SCHEMA_ID;

	return new Instrument(
		eventFactory,
		internalEventSender,
		config.InstrumentEventIntakeServiceUrl,
		instrumentName,
		instrumentConfig
	);
}

/**
 * Gets details of an instrument.
 *
 * This method always returns an instance of {@link mw.testKitchen.InstrumentInterface} that can:
 *
 * 1. Determine whether the instrument is in-sample
 * 2. Send analytics events
 *
 * All calls with the same instrument name return the same instance. Thus, all events that the
 * instrument sends on a page share one `funnel_event_sequence_position` sequence, even if
 * different components send them.
 *
 * @memberof mw.testKitchen
 *
 * @param {string} instrumentName
 * @return {mw.testKitchen.InstrumentInterface}
 */
function getInstrument( instrumentName ) {
	if ( !instruments.has( instrumentName ) ) {
		instruments.set( instrumentName, newInstrument( instrumentName ) );
	}

	return instruments.get( instrumentName );
}

// ---

/**
 * @namespace mw.testKitchen
 */
mw.testKitchen = {
	getExperiment,
	getExperimentsByPrefix,
	getAssignments,
	registerEnrollmentAuthority,
	getInstrument,
	overrideExperimentGroup,
	clearExperimentOverride,
	clearExperimentOverrides
};

/**
 * @namespace mw.tk
 * @borrows mw.testKitchen.getExperiment as getExperiment
 * @borrows mw.testKitchen.getExperimentsByPrefix as getExperimentsByPrefix
 * @borrows mw.testKitchen.getAssignments as getAssignments
 * @borrows mw.testKitchen.registerEnrollmentAuthority as registerEnrollmentAuthority
 * @borrows mw.testKitchen.getInstrument as getInstrument
 * @borrows mw.testKitchen.overrideExperimentGroup as overrideExperimentGroup
 * @borrows mw.testKitchen.clearExperimentOverride as clearExperimentOverride
 * @borrows mw.testKitchen.clearExperimentOverrides as clearExperimentOverrides
 * @borrows mw.testKitchen.useFakeExperiments as useFakeExperiments
 * @borrows mw.testKitchen.useFakeInstruments as useFakeInstruments
 */
mw.tk = mw.testKitchen;

// JS overriding experimentation feature
if ( window.QUnit ) {
	const originalConfig = config;
	const useFakeExperiments = require( './useFakeExperiments.js' );
	const useFakeInstruments = require( './useFakeInstruments.js' );

	mw.testKitchen = Object.assign( mw.testKitchen, {
		ContextualAttributesFactory,
		EventFactory,
		internalEventSender,
		Experiment,
		UnenrolledExperiment,
		OverriddenExperiment,
		Instrument,
		UnsampledInstrument,
		ExposureLogTracker,

		/**
		 * @param {ConfigFromServer} newConfig
		 *
		 * @ignore
		 */
		setConfig( newConfig ) {
			config = newConfig;
			instruments.clear();
		},

		/**
		 * @ignore
		 */
		resetConfig() {
			config = originalConfig;
			instruments.clear();
		},

		useFakeExperiments,
		useFakeInstruments
	} );
}
