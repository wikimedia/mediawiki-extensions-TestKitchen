const CALLBACK_PROMISE_TIMEOUT = 150;

const { has, getMatchingKeys, isObject } = require( './utils.js' );

/**
 * @param {string} experimentName
 * @param {mw.testKitchen.PartialEnrollmentConfig} enrollmentConfig
 * @param {Object<string,string>} assignments
 * @return {mw.testKitchen.EnrollmentConfig}
 *
 * @ignore
 */
function augmentEnrollmentConfig( experimentName, enrollmentConfig, assignments ) {
	const result = Object.assign(
		{
			enrolled: experimentName
		},
		enrollmentConfig
	);

	const otherAssigned = Object.assign( {}, assignments );
	delete otherAssigned[ experimentName ];

	if ( Object.keys( otherAssigned ).length > 0 ) {
		result.other_assigned = otherAssigned;
	}

	return result;
}

/**
 * Wraps a promise from a callback such that it always resolves.
 *
 * `Register#getEnrollmentConfig()` etc block on promises returned by callbacks. If those promises
 * take too long to settle or reject, the so do those methods. To handle this, we wrap those
 * promises such that they always resolve within 150 ms.
 *
 * @param {Promise<Object<string,mw.testKitchen.PartialEnrollmentConfig>>} promise
 * @return {Promise<void>}
 *
 * @ignore
 */
function wrapPromiseResult( promise ) {
	return new Promise( ( resolve ) => {
		const timeout = setTimeout(
			() => {
				resolve( {} );
			},
			CALLBACK_PROMISE_TIMEOUT
		);
		promise.then( resolve, ( e ) => {
			clearTimeout( timeout );

			if ( e instanceof Error ) {
				mw.errorLogger.logError( e, 'error.test_kitchen.register_enrollment_authority' );
			}

			resolve( {} );
		} );
	} );
}

/**
 * @class Registry
 *
 * @memberof mw.testKitchen
 *
 * @package
 */
class Registry {
	constructor() {
		/** @type {Set<string>} */
		this.names = new Set();

		/** @type {Array<Promise<void>>} */
		this.mutexes = [];

		/** @type {Object<string,mw.testKitchen.PartialEnrollmentConfig>} */
		this.enrollmentConfigs = {};

		/** @type {Object<string,string>} */
		this.enrollmentToNameMap = {};

		/** @type {Object<string,string>} */
		this.assignments = {};
	}

	/**
	 * Register the enrollment authority.
	 *
	 * @param {string} name The friendly name of the enrollment authority, e.g. "test-kitchen", or
	 *  "central-notice"
	 * @param {Function} callback The registration callback
	 * @throws {Error} When an enrollment authority has already been registered with the same name
	 */
	register( name, callback ) {
		if ( this.names.has( name ) ) {
			throw new Error(
				`An enrollment authority is already registered with the name ${ name }`
			);
		}

		this.names.add( name );

		/**
		 * @param {Object<string,mw.testKitchen.PartialEnrollmentConfig>} newEnrollmentConfigs
		 */
		const updateEnrollmentConfigs = ( newEnrollmentConfigs ) => {
			const entries = Object.entries( newEnrollmentConfigs );

			for ( let i = 0; i < entries.length; ++i ) {
				const [ enrolled, enrollmentConfig ] = entries[ i ];

				// 1. Check if another enrollment authority has previously updated the
				//    enrollment config for this experiment.
				if ( has( this.enrollmentToNameMap, enrolled ) ) {
					const previous = this.enrollmentToNameMap[ enrolled ];

					if ( previous !== name ) {
						throw new Error(
							`Enrollment for ${ enrolled } has already been updated by the ${ previous } enrollment authority`
						);
					}
				} else {
					this.enrollmentToNameMap[ enrolled ] = name;
				}

				// 2. Update the enrollment config
				if ( !has( enrollmentConfig, 'is_override' ) ) {
					enrollmentConfig.is_override = false;
				}

				this.enrollmentConfigs[ enrolled ] = enrollmentConfig;

				// 3. Update assigned now so that we don't have to compute it on every call to
				//    getAssignments(), getEnrollmentConfig(), or getMatchingEnrollmentConfigs()
				//    later
				this.assignments[ enrolled ] = enrollmentConfig.assigned;
			}
		};

		let result;

		try {
			result = callback();
		} catch ( e ) {
			mw.errorLogger.logError( e, 'error.test_kitchen.register_enrollment_authority' );

			return;
		}

		if ( result instanceof Promise ) {
			result = wrapPromiseResult( result )
				.then( updateEnrollmentConfigs );

			this.mutexes.push( result );
		} else if ( isObject( result ) ) {
			updateEnrollmentConfigs( result );
		}
	}

	/**
	 * @param {string} experimentName
	 * @return {Promise<mw.testKitchen.EnrollmentConfig|null>}}
	 */
	async getEnrollmentConfig( experimentName ) {
		await Promise.all( this.mutexes );

		if ( !has( this.enrollmentConfigs, experimentName ) ) {
			return null;
		}

		return augmentEnrollmentConfig(
			experimentName,
			this.enrollmentConfigs[ experimentName ],
			this.assignments
		);
	}

	/**
	 * @param {string} experimentNamePrefix
	 * @return {Promise<mw.testKitchen.EnrollmentConfig[]>}
	 */
	async getMatchingEnrollmentConfigs( experimentNamePrefix ) {
		await Promise.all( this.mutexes );

		const enrollmentConfigs = this.enrollmentConfigs;
		const assignments = this.assignments;

		return getMatchingKeys( enrollmentConfigs, experimentNamePrefix )
			.map(
				( experimentName ) => augmentEnrollmentConfig(
					experimentName,
					enrollmentConfigs[ experimentName ],
					assignments
				)
			);
	}

	/**
	 * Gets all experiment assignments from all registered enrollment authorities.
	 *
	 * @return {Promise<Object<string,string>>}
	 *
	 * @memberof mw.testKitchen.Registry
	 */
	async getAssignments() {
		await Promise.all( this.mutexes );

		return Object.assign( {}, this.assignments );
	}
}

module.exports = Registry;
