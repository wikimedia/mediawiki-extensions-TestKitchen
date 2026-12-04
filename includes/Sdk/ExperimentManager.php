<?php

namespace MediaWiki\Extension\TestKitchen\Sdk;

use MediaWiki\Extension\TestKitchen\ConfigsFetcher;
use MediaWiki\Extension\TestKitchen\Coordination\EnrollmentResultBuilder;
use MediaWiki\Extension\TestKitchen\Coordination\EnrollmentsProcessor;
use MediaWiki\Extension\TestKitchen\Coordination\RequestEnrollmentsProcessor;
use MediaWiki\Request\WebRequest;
use MediaWiki\User\CentralId\CentralIdLookup;
use MediaWiki\User\UserIdentity;
use Psr\Log\LoggerInterface;
use Throwable;
use Wikimedia\Assert\Assert;
use Wikimedia\Stats\StatsFactory;

class ExperimentManager implements
	ExperimentManagerInterface,
	ExperimentCoordinatorInterface
{
	private const BASE_STREAM = 'product_metrics.web_base';
	private const BASE_SCHEMA_ID = '/analytics/product_metrics/web/base/2.2.0';

	// The experiment.sampling_unit field can be one of "mw-user", "edge-unique", "session" or "overridden"
	private const OVERRIDDEN_EXPERIMENT_SAMPLING_UNIT = 'overridden';

	private const COORDINATOR_FORCED = 'forced';
	private const COORDINATOR_DEFAULT = 'default';

	private const EXCLUSION_REASON_CHECK_ERROR = 'eligibility_check_error';

	private EnrollmentResultBuilder $enrollments;
	private array $enrollmentResult;

	public function __construct(
		private readonly LoggerInterface $logger,
		private readonly BaseEventSender $eventSender,
		private readonly EventFactory $eventFactory,
		private readonly StatsFactory $statsFactory,
		private readonly RequestEnrollmentsProcessor $requestEnrollmentsProcessor,
		private readonly EnrollmentsProcessor $enrollmentsProcessor,
		private readonly CentralIdLookup $centralIdLookup,
		private readonly ConfigsFetcher $configsFetcher,
		private readonly ExposureLogTracker $exposureLogTracker
	) {
		$this->enrollmentResult = [];
		$this->enrollments = new EnrollmentResultBuilder();
	}

	public function setRequest( WebRequest $request ): void {
		$this->enrollments = $this->requestEnrollmentsProcessor->process( $request, $this->enrollments );

		// B/C
		$this->enrollmentResult = $this->enrollments->build();
	}

	public function updateUser( UserIdentity $user, bool $lookupCentralID = true ): void {
		if ( !$user->isRegistered() ) {
			return;
		}

		if ( $lookupCentralID ) {

			// CentralIdLookup::centralIdFromName() does not require to local account to be attached to a central
			// account, so it should reliably return the correct central ID.
			$identifier = $this->centralIdLookup->centralIdFromName( $user->getName() );
		} else {
			$identifier = $user->getId();
		}

		$this->updateIdentifier( self::IDENTIFIER_TYPE_MW_USER, (string)$identifier );
	}

	public function updateIdentifier( string $identifierType, string $identifier ): void {
		Assert::parameter(
			$identifierType === self::IDENTIFIER_TYPE_MW_USER,
			'$identifierType',
			'The identifier type must be "mw-user"'
		);

		$this->enrollmentsProcessor->process(
			$identifierType,
			$identifier,
			$this->configsFetcher->getExperimentConfigs(),
			$this->enrollments
		);

		$this->enrollmentResult = $this->enrollments->build();
	}

	/**
	 * @inheritDoc
	 */
	public function getExperiment( string $experimentName, ?callable $getExclusion = null ): ExperimentInterface {
		$experiments = $this->configsFetcher->getExperimentConfigs();

		$enrolledExperiments = $this->enrollmentResult['enrolled'] ?? [];
		$isEnrolled = in_array( $experimentName, $enrolledExperiments, true );

		$overriddenExperiments = $this->enrollmentResult['overrides'] ?? [];
		$isOverridden = in_array( $experimentName, $overriddenExperiments, true );

		$experimentConfig = $experiments[$experimentName] ?? null;

		if ( $isOverridden ) {
			$exclusion = $this->runExclusionCheck( $experimentName, $getExclusion );

			if ( $exclusion ) {
				$this->logger->info(
					$experimentName . ': The enrolment for this experiment has been overridden. ' .
					'Without the override, the user would not be eligible',
					[
						'experiment' => $experimentName,
						'reason' => $exclusion['exclusionReason'] ?? null,
					]
				);
			}

			return $this->newOverriddenExperiment( $experimentName, $experimentConfig );
		}

		// The experiment enrollment hasn't been overridden and we don't have a config for it? Treat the user as
		// unenrolled.
		//
		// However, in the case of everyone experiments, this could indicate that the everyone experiment enrollment
		// authority config has drifted from the config fetched via ConfigsFetcher. Increment a counter so
		// that this can be monitored.
		if ( !$experimentConfig ) {
			$this->statsFactory->withComponent( 'TestKitchen' )
				->getCounter( 'experiment_unknown' )
				->setLabel( 'experiment', $experimentName )
				->setLabel( 'enrolled', $isEnrolled ? 'true' : 'false' )
				->increment();

			return $this->newUnenrolledExperiment();
		}

		$this->statsFactory->withComponent( 'TestKitchen' )
			->getCounter( 'experiment_known' )
			->setLabel( 'experiment', $experimentName )
			->increment();

		if ( !$isEnrolled ) {
			if ( $experiments[$experimentName]['user_identifier_type'] === 'mw-user' ) {
				// For logged-in experiments we know whether the experiment is active, but the current user is not
				// enrolled in it.
				$this->logger->info( 'The current user is not enrolled in the ' . $experimentName . ' experiment' );
			}

			return $this->newUnenrolledExperiment( $experimentConfig );
		}

		$experimentConfig = $experiments[ $experimentName ];
		$experiment = $this->newExperiment( $experimentName, $experimentConfig );

		$exclusion = $this->runExclusionCheck( $experimentName, $getExclusion );

		if ( $exclusion ) {
			if ( $exclusion['sendFailEvent'] ?? true ) {
				$interactionData = $exclusion['interactionData'] ?? [];

				if ( isset( $exclusion['exclusionReason'] ) ) {
					$interactionData['action_context'] = [ 'reason' => $exclusion['exclusionReason'] ];
				}

				$experiment->send( 'eligibility_check_fail', $interactionData );
			}

			return $this->newUnenrolledExperiment( $experimentConfig );
		}

		return $experiment;
	}

	/**
	 * Calls the experiment-specific eligibility check. If the check throws, then the user is excluded, because a
	 * broken check must not let ineligible users into the experiment.
	 *
	 * @return array|null The exclusion, or null if the user is not excluded
	 */
	private function runExclusionCheck( string $experimentName, ?callable $getExclusion ): ?array {
		if ( !$getExclusion ) {
			return null;
		}

		try {
			$exclusion = $getExclusion();
		} catch ( Throwable $exception ) {
			$this->logger->error(
				$experimentName . ': The eligibility check threw an exception',
				[
					'experiment' => $experimentName,
					'exception' => $exception,
				]
			);

			return [
				'isUserExcluded' => true,
				'exclusionReason' => self::EXCLUSION_REASON_CHECK_ERROR,
			];
		}

		return ( $exclusion['isUserExcluded'] ?? false ) ? $exclusion : null;
	}

	public function getEnrollments(): EnrollmentResultBuilder {
		return $this->enrollments;
	}

	private function newUnenrolledExperiment( ?array $experimentConfig = null ): UnenrolledExperiment {
		$configArray = [];

		if ( $experimentConfig ) {
			$configArray['start_date_utc'] = $experimentConfig['start'];
		}

		// TODO: In the JS SDK, UnenrolledExperiment and OverriddenExperiment don't inherit from Experiment because of
		//  the large number of dependencies. Do the same in the PHP SDK.
		return new UnenrolledExperiment(
			$this->eventSender,
			$this->eventFactory,
			$this->statsFactory,
			$this->exposureLogTracker,
			$configArray
		);
	}

	private function newOverriddenExperiment( string $experimentName, ?array $experimentConfig ): OverriddenExperiment {
		$configArray = [
			'enrolled' => $experimentName,
			'assigned' => $this->enrollmentResult['assigned'][ $experimentName ],
			'subject_id' => $this->enrollmentResult['subject_ids'][ $experimentName ],
			'sampling_unit' => self::OVERRIDDEN_EXPERIMENT_SAMPLING_UNIT,
			'coordinator' => self::COORDINATOR_FORCED,
			'stream_name' => self::BASE_STREAM,
			'schema_id' => self::BASE_SCHEMA_ID,
			'contextual_attributes' => [],
			'phase_index' => 0,
			// TODO: 'version' => ???
		];

		if ( $experimentConfig ) {
			$configArray = array_merge( $configArray, [
				'sampling_unit' => $experimentConfig['user_identifier_type'],
				'stream_name' => $experimentConfig[ 'stream_name' ],
				'schema_id' => $experimentConfig['schema_id'] ?? self::BASE_SCHEMA_ID,
				'contextual_attributes' => $experimentConfig['contextual_attributes'] ?? [],
				'phase_index' => $experimentConfig['phase_index'],
				'version' => $experimentConfig['version'],
				'start_date_utc' => $experimentConfig['start'],
			] );
		}

		return new OverriddenExperiment(
			$this->eventSender,
			$this->eventFactory,
			$this->statsFactory,
			$this->logger,
			$this->exposureLogTracker,
			$configArray
		);
	}

	private function newExperiment( string $experimentName, array $experimentConfig ): Experiment {
		$configArray = [
			'enrolled' => $experimentName,
			'assigned' => $this->enrollmentResult['assigned'][ $experimentName ],
			'subject_id' => $this->enrollmentResult['subject_ids'][ $experimentName ],
			'sampling_unit' => $experimentConfig['user_identifier_type'],
			'coordinator' => self::COORDINATOR_DEFAULT,
			'stream_name' => $experimentConfig[ 'stream_name' ],
			'schema_id' => $experimentConfig['schema_id'] ?? self::BASE_SCHEMA_ID,
			'contextual_attributes' => $experimentConfig['contextual_attributes'] ?? [],
			'phase_index' => $experimentConfig['phase_index'],
			'version' => $experimentConfig['version'],
			'start_date_utc' => $experimentConfig['start'],
		];

		return new Experiment(
			$this->eventSender,
			$this->eventFactory,
			$this->statsFactory,
			$this->exposureLogTracker,
			$configArray
		);
	}
}
