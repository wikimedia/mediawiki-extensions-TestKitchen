<?php

namespace MediaWiki\Extension\TestKitchen\Tests\Unit\TestKitchen\Sdk;

use MediaWiki\Extension\TestKitchen\ConfigsFetcher;
use MediaWiki\Extension\TestKitchen\Coordination\EnrollmentResultBuilder;
use MediaWiki\Extension\TestKitchen\Coordination\EnrollmentsProcessor;
use MediaWiki\Extension\TestKitchen\Coordination\RequestEnrollmentsProcessor;
use MediaWiki\Extension\TestKitchen\Sdk\EventFactory;
use MediaWiki\Extension\TestKitchen\Sdk\EventSender;
use MediaWiki\Extension\TestKitchen\Sdk\Experiment;
use MediaWiki\Extension\TestKitchen\Sdk\ExperimentManager;
use MediaWiki\Extension\TestKitchen\Sdk\ExposureLogTracker;
use MediaWiki\Extension\TestKitchen\Sdk\OverriddenExperiment;
use MediaWiki\Extension\TestKitchen\Sdk\UnenrolledExperiment;
use MediaWiki\Request\FauxRequest;
use MediaWiki\Request\WebRequest;
use MediaWiki\User\CentralId\CentralIdLookup;
use MediaWiki\User\UserIdentityValue;
use MediaWikiUnitTestCase;
use PHPUnit\Framework\Assert;
use Psr\Log\LoggerInterface;
use RuntimeException;
use Wikimedia\Assert\ParameterAssertionException;
use Wikimedia\Stats\StatsFactory;
use Wikimedia\Stats\UnitTestingHelper;

/**
 * @covers \MediaWiki\Extension\TestKitchen\Sdk\ExperimentManager
 */
class ExperimentManagerTest extends MediaWikiUnitTestCase {
	private LoggerInterface $logger;
	private EventSender $eventSender;
	private EventFactory $eventFactory;
	private RequestEnrollmentsProcessor $requestEnrollmentsProcessor;
	private EnrollmentsProcessor $enrollmentsProcessor;
	private CentralIdLookup $centralIdLookup;
	private ConfigsFetcher $configsFetcher;
	private UnitTestingHelper $statsHelper;
	private StatsFactory $statsFactory;
	private ExperimentManager $experimentManager;
	private ExposureLogTracker $exposureLogTracker;

	protected function setUp(): void {
		parent::setUp();

		$this->logger = $this->createMock( LoggerInterface::class );
		$this->eventSender = $this->createMock( EventSender::class );
		$this->eventFactory = $this->createMock( EventFactory::class );
		$this->requestEnrollmentsProcessor = $this->createMock( RequestEnrollmentsProcessor::class );
		$this->enrollmentsProcessor = $this->createMock( EnrollmentsProcessor::class );
		$this->centralIdLookup = $this->createMock( CentralIdLookup::class );
		$this->configsFetcher = $this->createMock( ConfigsFetcher::class );
		$this->statsHelper = StatsFactory::newUnitTestingHelper();
		$this->statsFactory = $this->statsHelper->getStatsFactory();
		$this->exposureLogTracker = $this->createMock( ExposureLogTracker::class );

		$this->experimentManager = new ExperimentManager(
			$this->logger,
			$this->eventSender,
			$this->eventFactory,
			$this->statsFactory,
			$this->requestEnrollmentsProcessor,
			$this->enrollmentsProcessor,
			$this->centralIdLookup,
			$this->configsFetcher,
			$this->exposureLogTracker
		);
	}

	public function testEnrollmentsAreEmptyByDefault(): void {
		$this->assertEquals(
			new EnrollmentResultBuilder(),
			$this->experimentManager->getEnrollments()
		);
	}

	/**
	 * Tests that the request is passed to the request enrollments processor and the result is used to re-initialize
	 * the enrollments.
	 */
	public function testEnrollmentsAreSetBySetRequest(): void {
		$request = $this->createMock( WebRequest::class );
		$expected = new EnrollmentResultBuilder();

		$this->requestEnrollmentsProcessor->expects( $this->once() )
			->method( 'process' )
			->with( $request )
			->willReturn( $expected );

		$this->experimentManager->setRequest( $request );

		$this->assertEquals( $expected, $this->experimentManager->getEnrollments() );
	}

	/**
	 * Tests that experiment configs are fetched and that the identifier is passed to the enrollments processor.
	 */
	public function testEnrollmentsAreUpdatedByUpdateIdentifier(): void {
		$identifier = '1234567890';
		$experimentConfigs = [
			'foo' => $this->makeExperimentConfig( 'foo' ),
		];

		$expectedEnrollments = $this->experimentManager->getEnrollments();

		$this->configsFetcher->expects( $this->once() )
			->method( 'getExperimentConfigs' )
			->willReturn( $experimentConfigs );

		$this->enrollmentsProcessor->expects( $this->once() )
			->method( 'process' )
			->with(
				'mw-user',
				$identifier,
				$experimentConfigs,
				$expectedEnrollments
			);

		$this->experimentManager->updateIdentifier( 'mw-user', $identifier );
	}

	public function testUpdateIdentifierThrowsWhenIdentifierTypeIsInvalid(): void {
		$this->expectException( ParameterAssertionException::class );
		$this->expectExceptionMessage( 'The identifier type must be "mw-user"' );

		$this->experimentManager->updateIdentifier( 'invalid-identifier-type', '0x0ff1ce' );
	}

	public function testGetExperiment(): void {
		// Data
		// ----

		$request = new FauxRequest();
		$enrollments = new EnrollmentResultBuilder();
		$experimentName = 'dessert';

		$experimentConfigs = [
			$experimentName => $this->makeExperimentConfig(
				$experimentName,
				[
					'contextual_attributes' => [
						'page_is_redirect',
						'performer_is_logged_in',
						'performer_is_temp',
					],
				]
			),
		];

		// Mocks
		// -----

		// Called by ExperimentManager::setRequest()
		$this->requestEnrollmentsProcessor->expects( $this->once() )
			->method( 'process' )
			->with( $request )
			->willReturn( $enrollments );

		// Called by ExperimentManager::updateIdentifier()
		$this->configsFetcher->expects( $this->any() )
			->method( 'getExperimentConfigs' )
			->willReturn( $experimentConfigs );

		$this->enrollmentsProcessor->expects( $this->once() )
			->method( 'process' )
			->with(
				'mw-user',
				1234567890,
				$experimentConfigs,
				$enrollments
			)
			->willReturnCallback( static function () use ( $enrollments, $experimentName ) {
				$enrollments->addExperiment(
					$experimentName,
					'603c456f34744aac87bf1f086eb46e8f9f0ba7330f5f72c38e3f8031ccd95397'
				);
				$enrollments->addAssignment( $experimentName, 'control' );
			} );

		// Code Under Test
		// ---------------

		$this->experimentManager->setRequest( $request );

		$user = UserIdentityValue::newRegistered( 1234567890, self::class );
		$this->experimentManager->updateUser( $user, false );

		$actual = $this->experimentManager->getExperiment( $experimentName );

		// Assertions
		// ----------

		$expected = new Experiment(
			$this->eventSender,
			$this->eventFactory,
			$this->statsFactory,
			$this->exposureLogTracker,
			$this->makeExpectedSdkConfig(
				$experimentName,
				[
					'assigned' => 'control',
					'subject_id' => '603c456f34744aac87bf1f086eb46e8f9f0ba7330f5f72c38e3f8031ccd95397',
					'contextual_attributes' => [
						'page_is_redirect',
						'performer_is_logged_in',
						'performer_is_temp',
					],
				]
			)
		);

		$this->assertEquals( $expected, $actual );

		$this->assertSame(
			[ 'mediawiki.TestKitchen.experiment_known:1|c|#experiment:dessert' ],
			$this->statsHelper->consumeAllFormatted()
		);
	}

	public function testGetOverriddenExperiment(): void {
		// Data
		// ----

		$experimentName = 'main-course';
		$request = new FauxRequest();
		$enrollments = new EnrollmentResultBuilder();

		// Called by ExperimentManager::setRequest()
		$enrollments->addExperiment( $experimentName, 'overridden' );
		$enrollments->addAssignment( $experimentName, 'control', true );

		$experimentConfigs = [
			$experimentName => $this->makeExperimentConfig(
				$experimentName,
				[
					'contextual_attributes' => [
						'page_title',
						'performer_is_logged_in'
					],
				]
			),
		];

		// Mocks
		// -----

		$this->configsFetcher->expects( $this->any() )
			->method( 'getExperimentConfigs' )
			->willReturn( $experimentConfigs );

		$this->requestEnrollmentsProcessor->expects( $this->once() )
			->method( 'process' )
			->with( $request )
			->willReturn( $enrollments );

		$this->experimentManager->setRequest( $request );

		// Code Under Test
		// ---------------

		$actual = $this->experimentManager->getExperiment( $experimentName );

		// Assertions
		// ----------

		$expectedConfig = $this->makeExpectedSdkConfig(
			$experimentName,
			[
				'contextual_attributes' => [
					'page_title',
					'performer_is_logged_in',
				],
				'assigned' => 'control',
				'subject_id' => 'overridden',
				'sampling_unit' => 'mw-user',
				'coordinator' => 'forced',
			]
		);

		$expected = new OverriddenExperiment(
			$this->eventSender,
			$this->eventFactory,
			$this->statsFactory,
			$this->logger,
			$this->exposureLogTracker,
			$expectedConfig
		);

		$this->assertEquals( $expected, $actual );

		$this->assertEquals( 'control', $actual->getAssignedGroup() );
		$this->assertTrue( $actual->isAssignedGroup( 'control' ) );
	}

	public function testGetExperimentLogsInformationalMessageActiveExperiment(): void {
		// Data
		// ----

		$request = new FauxRequest();
		$experimentName = 'active-but-not-enrolled';
		$enrollments = new EnrollmentResultBuilder();

		$experimentConfigs = [
			$experimentName => $this->makeExperimentConfig(
				$experimentName,
				[
					'contextual_attributes' => [
						'page_id',
						'performer_is_temp',
					],
				]
			),
		];

		// Mocks
		// -----

		$this->configsFetcher->expects( $this->any() )
			->method( 'getExperimentConfigs' )
			->willReturn( $experimentConfigs );

		// Called by ExperimentManager::setRequest()
		$this->requestEnrollmentsProcessor->expects( $this->once() )
			->method( 'process' )
			->with( $request )
			->willReturn( $enrollments );

		// Called by ExperimentManager::getExperiment()
		$this->logger->expects( $this->once() )
			->method( 'info' )
			->with(
				'The current user is not enrolled in the active-but-not-enrolled experiment'
			);

		// Assertions
		// ----------

		$this->experimentManager->setRequest( $request );

		$actual = $this->experimentManager->getExperiment( $experimentName );

		$expected = new UnenrolledExperiment(
			$this->eventSender,
			$this->eventFactory,
			$this->statsFactory,
			$this->exposureLogTracker,
			[
				'start_date_utc' => '2026-09-22T10:00:00Z',
			]
		);

		$this->assertEquals( $expected, $actual );

		$this->assertNull( $actual->getAssignedGroup() );
		$this->assertFalse( $actual->isAssignedGroup( 'control' ) );

		$this->assertSame(
			[ 'mediawiki.TestKitchen.experiment_known:1|c|#experiment:active_but_not_enrolled' ],
			$this->statsHelper->consumeAllFormatted()
		);
	}

	public function testGetExperimentReturnsUnenrolledExperimentForUnknownExperiment(): void {
		$this->configsFetcher->expects( $this->once() )
			->method( 'getExperimentConfigs' )
			->willReturn( [] );

		$actual = $this->experimentManager->getExperiment( 'does-not-exist' );

		$expected = new UnenrolledExperiment(
			$this->eventSender,
			$this->eventFactory,
			$this->statsFactory,
			$this->exposureLogTracker
		);

		$this->assertEquals( $expected, $actual );

		$this->assertSame(
			[ 'mediawiki.TestKitchen.experiment_unknown:1|c|#experiment:does_not_exist,enrolled:false' ],
			$this->statsHelper->consumeAllFormatted()
		);
	}

	public function testGetExperimentReturnsUnenrolledExperimentForUnknownExperimentButUserIsEnrolled(): void {
		// Data
		// ----

		$request = new FauxRequest();
		$experimentName = 'unknown-but-enrolled';
		$experimentConfigs = [];

		$enrollments = new EnrollmentResultBuilder();
		$enrollments->addExperiment( $experimentName, 'awaiting' );
		$enrollments->addAssignment( $experimentName, 'control' );

		// Mocks
		// -----

		$this->configsFetcher->expects( $this->any() )
			->method( 'getExperimentConfigs' )
			->willReturn( $experimentConfigs );

		// Called by ExperimentManager::setRequest()
		$this->requestEnrollmentsProcessor->expects( $this->once() )
			->method( 'process' )
			->with( $request )
			->willReturn( $enrollments );

		// Assertions
		// ----------

		$this->experimentManager->setRequest( $request );

		$actual = $this->experimentManager->getExperiment( $experimentName );

		$expected = new UnenrolledExperiment(
			$this->eventSender,
			$this->eventFactory,
			$this->statsFactory,
			$this->exposureLogTracker
		);

		$this->assertEquals( $expected, $actual );

		$this->assertSame(
			[ 'mediawiki.TestKitchen.experiment_unknown:1|c|#experiment:unknown_but_enrolled,enrolled:true' ],
			$this->statsHelper->consumeAllFormatted()
		);
	}

	public function testGetExperimentReturnsUnenrolledExperimentWhenTheUserIsNotEnrolled(): void {
		// Data
		// ----

		$request = new FauxRequest();
		$experimentName = 'known-but-unenrolled';
		$experimentConfigs = [
			$experimentName => $this->makeExperimentConfig( $experimentName ),
		];

		$enrollments = new EnrollmentResultBuilder();

		// Mocks
		// -----

		$this->configsFetcher->expects( $this->once() )
			->method( 'getExperimentConfigs' )
			->willReturn( $experimentConfigs );

		// Called by ExperimentManager::setRequest()
		$this->requestEnrollmentsProcessor->expects( $this->once() )
			->method( 'process' )
			->with( $request )
			->willReturn( $enrollments );

		$this->experimentManager->setRequest( $request );

		// Code Under Test
		// ---------------

		$actual = $this->experimentManager->getExperiment( $experimentName );

		// Assertions
		// ----------

		$expected = new UnenrolledExperiment(
			$this->eventSender,
			$this->eventFactory,
			$this->statsFactory,
			$this->exposureLogTracker,
			[
				'start_date_utc' => '2026-09-22T10:00:00Z',
			]
		);

		$this->assertEquals( $expected, $actual );

		$this->assertSame(
			[ 'mediawiki.TestKitchen.experiment_known:1|c|#experiment:known_but_unenrolled' ],
			$this->statsHelper->consumeAllFormatted()
		);
	}

	public function testGetExperimentUsesExplicitSchemaIdWhenPresent(): void {
		$experimentName = 'with-custom-schema';
		$request = new FauxRequest();
		$enrollments = new EnrollmentResultBuilder();
		$enrollments->addExperiment( $experimentName, 'subject-123' );
		$enrollments->addAssignment( $experimentName, 'treatment' );

		$experimentConfigs = [
			$experimentName => $this->makeExperimentConfig(
				$experimentName,
				[
					'schema_id' => '/analytics/product_metrics/web/custom/1.0.0',
				]
			),
		];

		$this->configsFetcher->expects( $this->any() )
			->method( 'getExperimentConfigs' )
			->willReturn( $experimentConfigs );

		$this->requestEnrollmentsProcessor->expects( $this->once() )
			->method( 'process' )
			->with( $request )
			->willReturn( $enrollments );

		$this->experimentManager->setRequest( $request );

		$actual = $this->experimentManager->getExperiment( $experimentName );

		$expected = new Experiment(
			$this->eventSender,
			$this->eventFactory,
			$this->statsFactory,
			$this->exposureLogTracker,
			$this->makeExpectedSdkConfig(
				$experimentName,
				[
					'assigned' => 'treatment',
					'subject_id' => 'subject-123',
					'schema_id' => '/analytics/product_metrics/web/custom/1.0.0',
				]
			)
		);

		$this->assertEquals( $expected, $actual );
	}

	public function testSendLogsInformationalMessageOverriddenExperiment(): void {
		// Data
		// ----

		$request = new FauxRequest();
		$experimentName = 'main-course';

		$enrollments = new EnrollmentResultBuilder();
		$enrollments->addExperiment( $experimentName, 'overridden' );
		$enrollments->addAssignment( $experimentName, 'control', true );

		$experimentConfigs = [
			$experimentName => $this->makeExperimentConfig(
				$experimentName,
				[
					'contextual_attributes' => [
						'page_id',
						'performer_is_temp',
					],
				]
			),
		];

		// Mocks
		// -----

		$this->configsFetcher->expects( $this->any() )
			->method( 'getExperimentConfigs' )
			->willReturn( $experimentConfigs );

		// Called by ExperimentManager::setRequest()
		$this->requestEnrollmentsProcessor->expects( $this->once() )
			->method( 'process' )
			->with( $request )
			->willReturn( $enrollments );

		// Called by Experiment::send()
		$this->logger->expects( $this->once() )
			->method( 'info' )
			->with(
				'main-course: The enrolment for this experiment has been overridden. ' .
				'The following event will not be sent'
			);

		// Code Under Test
		// ---------------

		$this->experimentManager->setRequest( $request );

		$experiment = $this->experimentManager->getExperiment( $experimentName );
		$experiment->send( 'some-action' );
	}

	/**
	 * Sets up the enrollments for one experiment and passes them to the experiment manager.
	 */
	private function setUpEnrollment( string $experimentName, bool $isOverride ): void {
		$request = new FauxRequest();
		$enrollments = new EnrollmentResultBuilder();
		$enrollments->addExperiment( $experimentName, $isOverride ? 'overridden' : 'subject-123' );
		$enrollments->addAssignment( $experimentName, 'treatment', $isOverride );

		$this->configsFetcher->method( 'getExperimentConfigs' )
			->willReturn( [ $experimentName => $this->makeExperimentConfig( $experimentName ) ] );

		$this->requestEnrollmentsProcessor->method( 'process' )
			->willReturn( $enrollments );

		$this->experimentManager->setRequest( $request );
	}

	public function testGetExperimentReturnsExperimentWhenUserIsNotExcluded(): void {
		$this->setUpEnrollment( 'eligible', false );

		$this->eventSender->expects( $this->never() )->method( 'sendEvent' );

		$checkCalls = 0;
		$actual = $this->experimentManager->getExperiment(
			'eligible',
			static function ( ...$args ) use ( &$checkCalls ) {
				$checkCalls++;
				// The check does not get the assigned group.
				Assert::assertSame( [], $args );
				return [ 'isUserExcluded' => false ];
			}
		);

		$this->assertSame( 1, $checkCalls );
		$this->assertInstanceOf( Experiment::class, $actual );
		$this->assertNotInstanceOf( UnenrolledExperiment::class, $actual );
		$this->assertSame( 'treatment', $actual->getAssignedGroup() );
	}

	public function testGetExperimentUnenrollsAndSendsEventWhenUserIsExcluded(): void {
		$this->setUpEnrollment( 'ineligible', false );

		$this->eventFactory->expects( $this->once() )
			->method( 'newEvent' )
			->with(
				$this->anything(),
				$this->anything(),
				$this->anything(),
				'eligibility_check_fail',
				$this->callback( static function ( array $interactionData ): bool {
					return $interactionData['action_context'] === [ 'reason' => 'edit_count' ] &&
						$interactionData['performer'] === [ 'edit_count' => 200 ] &&
						$interactionData['experiment']['enrolled'] === 'ineligible';
				} )
			)
			->willReturn( [] );
		$this->eventSender->expects( $this->once() )->method( 'sendEvent' );

		$actual = $this->experimentManager->getExperiment(
			'ineligible',
			static fn () => [
				'isUserExcluded' => true,
				'exclusionReason' => 'edit_count',
				'interactionData' => [ 'performer' => [ 'edit_count' => 200 ] ],
			]
		);

		$this->assertInstanceOf( UnenrolledExperiment::class, $actual );
		$this->assertNull( $actual->getAssignedGroup() );
	}

	public function testGetExperimentDoesNotSendEventWhenSendFailEventIsFalse(): void {
		$this->setUpEnrollment( 'silent-exclusion', false );

		$this->eventSender->expects( $this->never() )->method( 'sendEvent' );

		$actual = $this->experimentManager->getExperiment(
			'silent-exclusion',
			static fn () => [
				'isUserExcluded' => true,
				'exclusionReason' => 'edit_count',
				'sendFailEvent' => false,
			]
		);

		$this->assertInstanceOf( UnenrolledExperiment::class, $actual );
	}

	public function testGetExperimentUnenrollsWhenCheckThrows(): void {
		$this->setUpEnrollment( 'broken-check', false );

		$exception = new RuntimeException( 'Broken check' );

		$this->logger->expects( $this->once() )
			->method( 'error' )
			->with(
				'broken-check: The eligibility check threw an exception',
				[
					'experiment' => 'broken-check',
					'exception' => $exception,
				]
			);
		$this->eventFactory->expects( $this->once() )
			->method( 'newEvent' )
			->with(
				$this->anything(),
				$this->anything(),
				$this->anything(),
				'eligibility_check_fail',
				$this->callback( static function ( array $interactionData ): bool {
					return $interactionData['action_context'] === [ 'reason' => 'eligibility_check_error' ];
				} )
			)
			->willReturn( [] );
		$this->eventSender->expects( $this->once() )->method( 'sendEvent' );

		$actual = $this->experimentManager->getExperiment(
			'broken-check',
			static function () use ( $exception ) {
				throw $exception;
			}
		);

		$this->assertInstanceOf( UnenrolledExperiment::class, $actual );
	}

	public function testGetExperimentDoesNotCallCheckWhenUserIsNotEnrolled(): void {
		$this->configsFetcher->method( 'getExperimentConfigs' )
			->willReturn( [ 'not-enrolled' => $this->makeExperimentConfig( 'not-enrolled' ) ] );

		$actual = $this->experimentManager->getExperiment(
			'not-enrolled',
			function () {
				$this->fail( 'The check must not be called' );
			}
		);

		$this->assertInstanceOf( UnenrolledExperiment::class, $actual );
	}

	public function testGetExperimentIgnoresCheckWhenEnrollmentIsOverridden(): void {
		$this->setUpEnrollment( 'overridden-ineligible', true );

		$this->eventSender->expects( $this->never() )->method( 'sendEvent' );
		$this->logger->expects( $this->once() )
			->method( 'info' )
			->with(
				'overridden-ineligible: The enrolment for this experiment has been overridden. ' .
				'Without the override, the user would not be eligible',
				[
					'experiment' => 'overridden-ineligible',
					'reason' => 'edit_count',
				]
			);

		$actual = $this->experimentManager->getExperiment(
			'overridden-ineligible',
			static fn () => [ 'isUserExcluded' => true, 'exclusionReason' => 'edit_count' ]
		);

		$this->assertInstanceOf( OverriddenExperiment::class, $actual );
		$this->assertSame( 'treatment', $actual->getAssignedGroup() );
	}

	/**
	 * @param string $name
	 * @param array $overrides
	 * @return array
	 */
	private function makeExperimentConfig( string $name, array $overrides = [] ): array {
		return array_replace(
			[
				'name' => $name,
				'user_identifier_type' => 'mw-user',
				'groups' => [
					'control',
					'treatment',
				],
				'sample_rate' => [
					'default' => 1,
				],
				'stream_name' => 'product_metrics.web_base',
				'contextual_attributes' => [
					'page_id',
					'performer_is_temp',
				],
				'phase_index' => 0,
				'schema_id' => '/analytics/product_metrics/web/base/2.2.0',
				'exposure_version' => 'abc123def4567890',
				'version' => 'abc123def4567890',
				'start' => '2026-09-22T10:00:00Z',
			],
			$overrides
		);
	}

	/**
	 * @param string $experimentName
	 * @param array $overrides
	 * @return array
	 */
	private function makeExpectedSdkConfig( string $experimentName, array $overrides = [] ): array {
		return array_replace(
			[
				'enrolled' => $experimentName,
				'assigned' => 'control',
				'subject_id' => 'default-subject-id',
				'sampling_unit' => 'mw-user',
				'coordinator' => 'default',
				'stream_name' => 'product_metrics.web_base',
				'schema_id' => '/analytics/product_metrics/web/base/2.2.0',
				'contextual_attributes' => [
					'page_id',
					'performer_is_temp',
				],
				'phase_index' => 0,
				'version' => 'abc123def4567890',
				'start_date_utc' => '2026-09-22T10:00:00Z'
			],
			$overrides
		);
	}
}
