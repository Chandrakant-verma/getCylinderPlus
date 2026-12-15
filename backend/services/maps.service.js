const axios = require("axios");
const HttpError = require("./errors");
const { provider } = require("./telemetry");

async function maps(path, params) {
  const key = process.env.GOOGLE_MAPS_API;
  if (!key) throw new HttpError(503, "Google Maps is not configured");
  let data;
  try {
    ({ data } = await provider("google.maps", () => axios.get(`https://maps.googleapis.com/maps/api/${path}/json`, {
      params: { ...params, key },
      timeout: 6000,
      maxRedirects: 0,
    })));
  } catch {
    throw new HttpError(502, "Google Maps is temporarily unavailable");
  }
  if (data?.status === "REQUEST_DENIED" && path === "geocode") {
    const billingIssue = typeof data.error_message === "string" && /billing/iu.test(data.error_message);
    throw new HttpError(502, billingIssue
      ? "Google Maps billing needs attention for the server key"
      : "Google Maps rejected the address lookup. Check the server key and Geocoding API settings");
  }
  if (["OVER_QUERY_LIMIT", "OVER_DAILY_LIMIT"].includes(data?.status)) {
    throw new HttpError(503, "Google Maps has reached a usage limit. Try again later");
  }
  if (data?.status !== "OK" && data?.status !== "ZERO_RESULTS") {
    throw new HttpError(502, "Google Maps could not process the request");
  }
  return data;
}

async function getAddressCoordinate(address) {
  const result = await maps("geocode", { address });
  const location = result.results?.[0]?.geometry?.location;
  if (!location) throw new HttpError(404, "Coordinates not found");
  return location;
}

async function getDistanceTime(origin, destination) {
  const result = await maps("distancematrix", { origins: origin, destinations: destination });
  const route = result.rows?.[0]?.elements?.[0];
  if (route?.status !== "OK") throw new HttpError(404, "No driving route found");
  return route;
}

async function getDeliveryRoute(origin, destination) {
  const result = await maps("distancematrix", { origins: origin, destinations: destination, departure_time: "now", mode: "driving" });
  const route = result.rows?.[0]?.elements?.[0];
  if (route?.status !== "OK") throw new HttpError(404, "No driving route found");
  return route;
}

async function getNearestBranch(address, branches) {
  if (!branches.length) throw new HttpError(503, "No delivery branches are available");
  let closest;
  let minimum = Infinity;
  const batchSize = 25;

  for (let start = 0; start < branches.length; start += batchSize) {
    const batch = branches.slice(start, start + batchSize);
    const result = await maps("distancematrix", {
      origins: address,
      destinations: batch.map((branch) => branch.branchAddress).join("|"),
    });
    const routes = result.rows?.[0]?.elements ?? [];
    routes.forEach((route, index) => {
      if (batch[index] && route.status === "OK" && route.distance?.value < minimum) {
        closest = batch[index];
        minimum = route.distance.value;
      }
    });
  }

  if (!closest) throw new HttpError(422, "No delivery branch could be reached from this address");
  return closest;
}

async function getAutoCompleteSuggestions(input) {
  const result = await maps("place/autocomplete", { input });
  return (result.predictions ?? []).map((item) => item.description).filter(Boolean);
}

async function getAddressFromCoordinates(lat, lng) {
  const result = await maps("geocode", { latlng: `${lat},${lng}` });
  const address = result.results?.[0]?.formatted_address;
  if (!address) throw new HttpError(404, "Address not found");
  return address;
}

module.exports = {
  getAddressCoordinate, getDistanceTime, getDeliveryRoute, getNearestBranch, getAutoCompleteSuggestions, getAddressFromCoordinates,
};
