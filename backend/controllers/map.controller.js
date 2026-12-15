const maps = require("../services/maps.service");

module.exports = {
  getCoordinates: async (req, res) => res.json(await maps.getAddressCoordinate(req.query.address)),
  getDistanceTime: async (req, res) => res.json(await maps.getDistanceTime(req.query.origin, req.query.destination)),
  getAutoCompleteSuggestions: async (req, res) => res.json(await maps.getAutoCompleteSuggestions(req.query.input)),
  // Existing signup clients read the address as a JSON string.
  getAddressFromCoordinate: async (req, res) => res.json(await maps.getAddressFromCoordinates(req.query.lat, req.query.lng)),
};
