/**
 * @param {string} rawValue
 * @param {string} separator
 * @return {Object<string,string>}
 *
 * @ignore
 */
function processRawValue( rawValue, separator ) {
	const result = {};

	let chr;
	let acc = '';
	let state = 0;
	let experimentName = '';

	for ( let i = 0; i < rawValue.length; ++i ) {
		chr = rawValue[ i ];

		if ( chr === separator ) {
			if ( state !== 0 ) {
				throw new Error( `Unexpected "${ separator }" while processing experiment name` );
			}

			experimentName = acc;

			acc = '';
			state = 1;
		} else if ( chr === ';' ) {
			if ( state !== 1 ) {
				throw new Error( 'Unexpected ";" character while processing experiment group' );
			}

			result[ experimentName ] = acc;

			acc = '';
			state = 0;
			experimentName = '';
		} else {
			acc += chr;
		}
	}

	if ( state !== 0 || acc !== '' ) {
		throw new Error( 'Unexpected end of raw value' );
	}

	return result;
}

/**
 * @param {Object} obj
 * @param {string} prop
 * @return {boolean}
 *
 * @ignore
 */
function has( obj, prop ) {
	return Object.prototype.hasOwnProperty.call( obj, prop );
}

/**
 * @param {Object<string,any>} obj
 * @param {string} prefix
 * @return {string[]}
 *
 * @ignore
 */
function getMatchingKeys( obj, prefix ) {
	return Object.keys( obj )
		.filter( ( key ) => key.startsWith( prefix ) );
}

/**
 * Gets whether the value is an Plain Old JavaScript Object (POJO).
 *
 * This function is based on [_.isObject() from Underscore.js][0], except that it excludes functions
 * and arrays.
 *
 * [0]: https://underscorejs.org/docs/modules/isObject.html
 *
 * @param {any} val
 * @return {boolean}
 *
 * @ignore
 */
function isObject( val ) {
	return val && typeof val === 'object' && !Array.isArray( val );
}

module.exports = {
	processRawValue,
	has,
	getMatchingKeys,
	isObject
};
