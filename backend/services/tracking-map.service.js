const axios = require("axios");
const HttpError = require("./errors");

function point(coords) {
  return `${coords.lat.toFixed(5)},${coords.lng.toFixed(5)}`;
}

async function routePath(captain, customer, key) {
  try {
    const { data } = await axios.get("https://maps.googleapis.com/maps/api/directions/json", {
      params: { origin: point(captain), destination: point(customer), mode: "driving", key },
      timeout: 4000,
      maxRedirects: 0,
    });
    const polyline = data.status === "OK" && data.routes?.[0]?.overview_polyline?.points;
    return polyline && polyline.length < 6000 ? `color:0x059669ff|weight:5|enc:${polyline}` : undefined;
  } catch {
    // Marker updates remain available when route drawing is unavailable.
    return undefined;
  }
}

async function trackingMap({ captain, customer }) {
  const key = process.env.GOOGLE_MAPS_API;
  if (!key) throw new HttpError(503, "Google Maps is not configured");
  const markers = [`color:0x0f172a|label:D|${point(customer)}`];
  if (captain) markers.push(`color:0x059669|label:C|${point(captain)}`);
  const path = captain ? await routePath(captain, customer, key) : undefined;

  let image;
  try {
    image = await axios.get("https://maps.googleapis.com/maps/api/staticmap", {
      params: { size: "640x380", scale: 2, format: "png", markers, path, key },
      paramsSerializer: { indexes: null },
      responseType: "arraybuffer",
      maxContentLength: 4 * 1024 * 1024,
      maxRedirects: 0,
      timeout: 6000,
    });
  } catch {
    throw new HttpError(502, "The delivery map is temporarily unavailable");
  }
  if (!image.headers["content-type"]?.startsWith("image/png")) {
    throw new HttpError(502, "The delivery map is temporarily unavailable");
  }
  return Buffer.from(image.data);
}

module.exports = { trackingMap };
