const {
	overrideExperimentGroup,
	clearExperimentOverride,
	clearExperimentOverrides
} = require( './overrides.js' );

module.exports = {
	Registry: require( './Registry.js' ),

	testKitchen: require( './testKitchen.js' ),

	overrideExperimentGroup,
	clearExperimentOverride,
	clearExperimentOverrides
};
