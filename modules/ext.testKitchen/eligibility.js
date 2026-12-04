const { UnenrolledExperiment } = require( './Experiment.js' );

const EXCLUSION_REASON_CHECK_ERROR = 'eligibility_check_error';

/**
 * Applies an experiment-specific eligibility check to an experiment.
 *
 * If the check excludes the user, then an `eligibility_check_fail` event is sent (unless the
 * check returns `sendFailEvent: false`) and an unenrolled experiment is returned. If the check
 * throws, then the user is excluded with the reason "eligibility_check_error". If the enrollment
 * is overridden, then the check is still called but only logs to the console, so that ineligible
 * users can still be forced into a group for testing.
 *
 * @ignore
 *
 * @param {mw.testKitchen.ExperimentInterface} experiment
 * @param {mw.testKitchen.ExclusionCheck|undefined} getExclusion
 * @param {boolean} isOverridden
 * @return {mw.testKitchen.ExperimentInterface}
 */
function applyExclusionCheck( experiment, getExclusion, isOverridden ) {
	if ( !getExclusion || experiment instanceof UnenrolledExperiment ) {
		return experiment;
	}

	let exclusion;
	try {
		exclusion = getExclusion();
	} catch ( error ) {
		// A broken check must not let ineligible users into the experiment.
		mw.errorLogger.logError( error, 'error.test_kitchen.get_exclusion' );
		exclusion = { isUserExcluded: true, exclusionReason: EXCLUSION_REASON_CHECK_ERROR };
	}

	if ( !exclusion || !exclusion.isUserExcluded ) {
		return experiment;
	}

	if ( isOverridden ) {
		// eslint-disable-next-line no-console
		console.log(
			`${ experiment.config.enrolled }: The enrollment for this experiment has been overridden. ` +
			'Without the override, the user would not be eligible:',
			exclusion.exclusionReason
		);

		return experiment;
	}

	if ( exclusion.sendFailEvent !== false ) {
		const interactionData = Object.assign( {}, exclusion.interactionData );

		if ( exclusion.exclusionReason ) {
			interactionData.action_context = { reason: exclusion.exclusionReason };
		}

		experiment.send( 'eligibility_check_fail', interactionData );
	}

	return new UnenrolledExperiment();
}

module.exports = applyExclusionCheck;
