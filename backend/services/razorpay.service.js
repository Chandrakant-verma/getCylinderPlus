const axios = require("axios");
const HttpError = require("./errors");
const { provider } = require("./telemetry");

async function request(method, path, data) {
  const { RAZORPAY_KEY_ID: username, RAZORPAY_KEY_SECRET: password } = process.env;
  if (!username || !password) throw new HttpError(503, "Razorpay is not configured");

  try {
    const response = await provider("razorpay", () => axios.request({
      method, url: `https://api.razorpay.com/v1/${path}`, data,
      auth: { username, password }, timeout: 10000, maxRedirects: 0,
    }));
    return response.data;
  } catch {
    throw new HttpError(502, "Razorpay is temporarily unavailable");
  }
}

module.exports = {
  createOrder: (amount, orderId) => request("POST", "orders", {
    amount, currency: "INR", receipt: String(orderId),
  }),
  getPayment: (id) => request("GET", `payments/${encodeURIComponent(id)}`),
};
