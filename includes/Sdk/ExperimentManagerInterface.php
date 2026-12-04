<?php

namespace MediaWiki\Extension\TestKitchen\Sdk;

interface ExperimentManagerInterface {

	/**
	 * Get the details of an experiment.
	 *
	 * This method returns an {@link ExperimentInterface} implementation that can:
	 *
	 * 1. Get information about the user's (more precisely, the subject's) enrollment in the experiment; and
	 * 2. Send analytics events relating to the experiment
	 *
	 * For example:
	 *
	 * ```
	 * $e = $experimentManager->getExperiment( 'my-awesome-experiment' );
	 * $e->send( 'page-visited' );
	 *
	 * if ( $experiment->isAssignedGroup( 'treatment' ) ) {
	 *     $out->addModule( 'my.awesome.module' );
	 * }
	 * ```
	 *
	 * An experiment can also define its own eligibility rules. If `$getExclusion` excludes the user, then an
	 * `eligibility_check_fail` event is sent and an unenrolled experiment is returned:
	 *
	 * ```
	 * $e = $experimentManager->getExperiment( 'my-awesome-experiment', static function () use ( $user ) {
	 *     return [
	 *         'isUserExcluded' => $user->getEditCount() > 150,
	 *         'exclusionReason' => 'edit_count',
	 *         'interactionData' => [ 'performer' => [ 'edit_count' => $user->getEditCount() ] ],
	 *     ];
	 * } );
	 * ```
	 *
	 * @param string $experimentName
	 * @param callable|null $getExclusion Experiment-specific eligibility check. It is called only if the user is
	 *  enrolled. It does not get the assigned group, so that the same users are excluded from all groups. If the
	 *  enrollment is overridden, then the result is logged and ignored. If it throws, then the user is excluded with
	 *  the reason "eligibility_check_error". It returns null, or an array with the keys
	 *  `isUserExcluded` (bool), `exclusionReason` (string, optional), `interactionData` (array, optional) and
	 *  `sendFailEvent` (bool, optional, default true). Set `sendFailEvent` to false if another component sends the
	 *  `eligibility_check_fail` event for this experiment, e.g. the JS SDK.
	 * @return ExperimentInterface
	 */
	public function getExperiment( string $experimentName, ?callable $getExclusion = null ): ExperimentInterface;
}
