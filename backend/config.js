function clientOrigins() {
  return (process.env.CLIENT_URL || "http://localhost:5173,http://localhost:4173")
    .split(",").map((origin) => origin.trim()).filter(Boolean);
}

module.exports = { clientOrigins };
