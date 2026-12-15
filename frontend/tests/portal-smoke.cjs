const assert = require("node:assert/strict");
const { createHmac, randomUUID } = require("node:crypto");
const { once } = require("node:events");
const { mkdirSync, mkdtempSync } = require("node:fs");
const { createServer } = require("node:http");
const { tmpdir } = require("node:os");
const path = require("node:path");
const { chromium } = require("playwright-core");
const mongoose = require("../../backend/node_modules/mongoose");
const axios = require("../../backend/node_modules/axios");
const { installFixture: installAssistantFixture, ingest } = require("../../backend/test-support/assistant-fixture.cjs");
const assistantKnowledge = require("../../backend/services/assistant/knowledge");
const intelligenceFixture = require("../../backend/test-support/intelligence-fixture.cjs");

const site = "http://127.0.0.1:4174";
const capture = process.env.CAPTURE_SCREENSHOTS === "1";
const images = path.join(__dirname, "../../docs/screenshots");
const demoPassword = "Browser verification only 42";
const database = "getcylinder_ui_" + randomUUID().replaceAll("-", "");
const checkoutSecret = randomUUID();
const webhookSecret = randomUUID();
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl2n1sAAAAASUVORK5CYII=", "base64");

Object.assign(process.env, {
  CLIENT_URL: site,
  JWT_SECRET: randomUUID(),
  CAPTAIN_SIGNUP_CODE: "test-captain",
  GOOGLE_MAPS_API: "fixture-maps",
  GEMINI_API_KEY: "fixture-gemini",
  AI_VECTOR_BACKEND: "local",
  RAZORPAY_KEY_ID: "rzp_test_fixture",
  RAZORPAY_KEY_SECRET: checkoutSecret,
  RAZORPAY_WEBHOOK_SECRET: webhookSecret,
});
const app = require("../../backend/app");
const { initializeSocket } = require("../../backend/socket");
const { startNotificationWorker } = require("../../backend/services/notifications.service");
const Admin = require("../../backend/models/admin.model");
const User = require("../../backend/models/user.model");
const Branch = require("../../backend/models/branch.model");
const Order = require("../../backend/models/order.model");

let apiUrl;
let browser;
let io;
let preview;
let checkout;
const pageErrors = [];

function providerFixtures() {
  axios.get = async (url, options) => {
    assert.ok(url.startsWith("https://maps.googleapis.com/maps/api/"));
    assert.equal(options.params.key, "fixture-maps");
    if (url.endsWith("staticmap")) return { data: png, headers: { "content-type": "image/png" } };
    if (url.includes("/directions/")) return { data: { status: "ZERO_RESULTS" } };
    if (url.includes("autocomplete")) return { data: { status: "OK", predictions: [{ description: "Central Depot, Raipur" }] } };
    if (url.includes("distancematrix")) {
      return { data: { status: "OK", rows: [{ elements: options.params.destinations.split("|").map((address) => ({
        status: "OK", distance: { value: address.includes("Central") ? 700 : 4600 },
      })) }] } };
    }
    return { data: { status: "OK", results: [{ formatted_address: "Garden Lane, Raipur", geometry: { location: { lat: 21.25, lng: 81.62 } } }] } };
  };
  axios.request = async ({ method, data }) => {
    assert.equal(method, "POST");
    checkout = { id: "order_fixturecaptured", amount: data.amount, currency: "INR" };
    return { data: checkout };
  };
  axios.post = async (url, data) => {
    assert.ok(url.startsWith("https://generativelanguage.googleapis.com/"));
    const { metrics, question } = JSON.parse(data.contents[0].parts[0].text);
    assert.ok(metrics.totals[0].paidRevenueInr > 0);
    assert.ok(question);
    return { data: { candidates: [{ content: { parts: [{ text: "Verified fixture summary based on paid orders." }] } }] } };
  };
}

async function page(options = {}) {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 1000 }, colorScheme: "light", reducedMotion: "reduce", ...options,
  });
  await context.route("https://checkout.razorpay.com/v1/checkout.js", (route) => route.fulfill({
    contentType: "application/javascript",
    body: `window.Razorpay = class { on() {} open() { document.documentElement.dataset.checkout = "fixture-open"; } };`,
  }));
  const current = await context.newPage();
  current.setDefaultTimeout(10000);
  current.on("pageerror", (error) => pageErrors.push(error.message));
  return current;
}

async function open(page, pathname, heading) {
  await page.goto(site + pathname, { waitUntil: "domcontentloaded" });
  if (heading) await page.getByRole("heading", { name: heading, exact: true }).first().waitFor();
}

async function fill(page, fields) {
  for (const [name, value] of Object.entries(fields)) await page.getByLabel(name, { exact: true }).fill(value);
}

async function click(page, name, role = "button") {
  await page.getByRole(role, { name, exact: true }).first().click();
}

async function screenshot(page, name, fullPage = false) {
  if (process.env.ONLY_PHASE6 === "1" && !name.startsWith("phase6/")) return;
  if (process.env.ONLY_PHASE5 === "1" && !name.startsWith("phase5/")) return;
  if (!capture || (!name.startsWith("phase6/") && !name.startsWith("phase5/") && !name.startsWith("phase4/") && !(name.startsWith("phase3/") && process.env.ONLY_PHASE4 !== "1") && process.env.CAPTURE_PHASE2 !== "1")) return;
  mkdirSync(path.dirname(path.join(images, name)), { recursive: true });
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({
    path: path.join(images, name + ".png"), fullPage, animations: "disabled",
    style: fullPage && name.startsWith("phase3/") ? ".portal-toast{display:none!important}.mobile-nav{position:static!important}" : "",
  });
}

async function bothLayouts(page, name, fullPage = false) {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await screenshot(page, `${name}-desktop`, fullPage);
  await page.setViewportSize({ width: 390, height: 844 });
  await screenshot(page, `${name}-mobile`, fullPage);
  await page.setViewportSize({ width: 1440, height: 1000 });
}

async function intelligenceCapture(page, name, { full = true, mobile = false } = {}) {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await screenshot(page, `phase5/${name}-desktop-light`, full);
  if (mobile) {
    await page.setViewportSize({ width: 390, height: 844 });
    await screenshot(page, `phase5/${name}-mobile-light`, name === "ask-ai");
    await page.setViewportSize({ width: 1440, height: 1000 });
  }
  await click(page, "Switch to dark theme");
  await screenshot(page, `phase5/${name}-desktop-dark`, full);
  if (mobile) {
    await page.setViewportSize({ width: 390, height: 844 });
    await screenshot(page, `phase5/${name}-mobile-dark`, name === "ask-ai");
    await page.setViewportSize({ width: 1440, height: 1000 });
  }
  await click(page, "Switch to light theme");
}

async function productCapture(page, name) {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await screenshot(page, `phase6/${name}-desktop-light`, true);
  await click(page, "Switch to dark theme");
  await screenshot(page, `phase6/${name}-desktop-dark`, true);
  await page.setViewportSize({ width: 390, height: 844 });
  await screenshot(page, `phase6/${name}-mobile-dark`, true);
  await click(page, "Switch to light theme");
  await page.setViewportSize({ width: 1440, height: 1000 });
}

async function testResponsive(page, pathname, heading) {
  for (const width of [360, 390, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 850 });
    await open(page, pathname, heading);
    await page.locator("main .skeleton").first().waitFor({ state: "hidden" });
    await page.evaluate(() => document.fonts.ready);
    const size = await page.evaluate(() => [document.documentElement.clientWidth, document.documentElement.scrollWidth]);
    if (size[1] > size[0] + 1) {
      const out = await page.evaluate(() => [...document.querySelectorAll("main *")].filter((element) => element.getBoundingClientRect().right > innerWidth + 1 && getComputedStyle(element).overflowX === "visible").slice(0, 8).map((element) => String(element.className)));
      assert.fail(`${pathname} overflows at ${width}px: ${size.join("/")} (${out.join(", ")})`);
    }
  }
}

async function seedPayments(customerId, branches) {
  for (let index = 0; index < 15; index += 1) {
    const date = new Date(Date.UTC(2026, 7 + Math.min(4, Math.floor(index / 3)), index + 2, 8));
    const status = index % 4 === 1 ? "cancelled" : "delivered";
    await Order.create({
      user: customerId, branch: branches[index % branches.length]._id, deliveryOTP: "100001",
      shippingAddress: "Garden Lane, Raipur", totalAmount: 780 + index * 11,
      deliveryStatus: status, paymentStatus: status === "delivered" ? "paid" : "pending",
      paidAt: status === "delivered" ? date : undefined, createdAt: date,
    });
  }
}

async function run() {
  providerFixtures();
  installAssistantFixture(axios);
  intelligenceFixture.install(axios);
  await mongoose.connect(process.env.TEST_MONGO_URI || "mongodb://127.0.0.1:27017", { dbName: database, serverSelectionTimeoutMS: 5000 });
  await Promise.all(Object.values(mongoose.models).map((model) => model.init()));
  await ingest(assistantKnowledge);
  await intelligenceFixture.ingest();
  await Admin.create({
    name: { firstName: "Anika", lastName: "Sharma" }, email: "admin@example.test",
    address: "Central Depot, Raipur", contactNumber: "9999999999", password: await Admin.hashPassword(demoPassword),
  });
  const regional = await Branch.create({ branchName: "North Branch", branchAddress: "North Depot, Raipur", contactNumber: "9999999998" });
  const server = createServer(app);
  io = initializeSocket(server);
  server.once("close", startNotificationWorker(io));
  app.set("io", io);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  apiUrl = `http://127.0.0.1:${server.address().port}`;

  const frontend = path.resolve(__dirname, "..");
  const temporary = mkdtempSync(path.join(tmpdir(), "getcylinder-ui-"));
  const { build, preview: serve } = await import("vite");
  process.env.VITE_API_URL = apiUrl;
  const config = { root: frontend, envDir: temporary, build: { outDir: path.join(temporary, "dist"), emptyOutDir: true }, logLevel: "error" };
  await build(config);
  preview = await serve({ ...config, preview: { host: "127.0.0.1", port: 4174, strictPort: true } });

  browser = await chromium.launch({
    ...(process.env.CHROME_EXECUTABLE ? { executablePath: process.env.CHROME_EXECUTABLE } : { channel: "chrome" }),
    headless: true,
  });
  const guest = await page();
  const admin = await page();
  const user = await page();
  const captain = await page({ permissions: ["geolocation"], geolocation: { latitude: 21.251, longitude: 81.629 } });

  await open(guest, "/", "Cooking gas, at your door.");
  await guest.locator(".hero-image img").evaluate((image) => image.decode());
  await bothLayouts(guest, "landing", true);
  await testResponsive(guest, "/", "Cooking gas, at your door.");
  await click(guest, "Switch to dark theme");
  await guest.reload({ waitUntil: "domcontentloaded" });
  await guest.locator('html[data-theme="dark"]').waitFor();
  await click(guest, "Switch to light theme");
  await open(guest, "/users/track-order", "Welcome back");
  assert.ok(guest.url().endsWith("/users/login"));
  await bothLayouts(guest, "sign-in");
  await click(guest, "Show password");
  assert.equal(await guest.getByLabel("Password", { exact: true }).getAttribute("type"), "text");
  await click(guest, "Hide password");
  await open(guest, "/captains/home", "Captain sign in");
  await open(guest, "/admins/home", "Admin sign in");
  await open(guest, "/admins/signup", "Page not found");
  await open(guest, "/users/signup", "Create your account");
  await guest.evaluate(() => {
    navigator.geolocation.getCurrentPosition = (_resolve, reject) => reject({ code: 1 });
  });
  await click(guest, "Use current location");
  await guest.getByText(/Allow location for this site/u).waitFor();
  await fill(guest, { Address: "Manually entered fixture address" });
  console.log("Public routes, theme persistence, password visibility and guest redirects passed.");

  await open(admin, "/admins/login", "Admin sign in");
  await fill(admin, { "Email address": "admin@example.test", Password: demoPassword });
  await click(admin, "Sign in");
  await admin.getByRole("heading", { name: "Business dashboard" }).waitFor();
  await click(admin, "Collapse sidebar");
  await click(admin, "Expand sidebar");
  await open(admin, "/admins/branches", "Branches & pricing");
  await fill(admin, { "Branch name": "Central Branch", "Branch address": "Central", "Contact number": "9999999991" });
  await click(admin, "Central Depot, Raipur");
  await click(admin, "Create branch");
  await admin.getByText("Central Branch was added.").waitFor();
  await fill(admin, { "New cylinder price (INR)": "849.25" });
  await click(admin, "Update price");
  await admin.getByText(/Price updated to/).waitFor();

  await open(user, "/users/signup", "Create your account");
  await fill(user, { "First name": "Meera", "Last name": "Rao", "Email address": "customer@example.test", "Phone number": "9999999993", Address: "Garden Lane, Raipur", Password: demoPassword });
  await click(user, "Create account");
  await user.getByRole("heading", { name: "Welcome, Meera" }).waitFor();
  const central = await Branch.findOne({ branchName: "Central Branch" });
  const meera = await User.findOne({ email: "customer@example.test" });
  assert.equal(String(meera.branch), central.id);
  await seedPayments(meera._id, [central, regional]);
  await user.reload({ waitUntil: "domcontentloaded" });

  await click(user, "Delivery assistant", "link");
  await user.getByRole("heading", { name: "How can I help?" }).waitFor();
  await user.getByRole("button", { name: /What is the current cylinder price/ }).click();
  await user.getByLabel("Ask a question").press("Enter");
  await user.getByText(/current published cylinder price is/).waitFor();
  await click(user, "Helpful response");
  await user.getByRole("button", { name: "Helpful response", pressed: true }).waitFor();
  await click(user, "Rename");
  await fill(user, { "Conversation title": "Booking and delivery questions" });
  await click(user, "Save title");
  await user.getByRole("heading", { name: "Booking and delivery questions" }).waitFor();
  const helpUrl = user.url();
  await user.reload({ waitUntil: "domcontentloaded" });
  await user.getByText(/current published cylinder price is/).waitFor();
  await user.locator(".assistant-sources summary").first().click();
  await screenshot(user, "phase4/assistant-desktop-light");
  await click(user, "Switch to dark theme");
  await screenshot(user, "phase4/assistant-desktop-dark");
  await user.setViewportSize({ width: 390, height: 844 });
  await screenshot(user, "phase4/assistant-mobile-dark");
  await click(user, "Switch to light theme");
  await screenshot(user, "phase4/assistant-mobile-light");
  await user.setViewportSize({ width: 1440, height: 1000 });
  await click(user, "Open booking", "link");
  await click(user, "Book cylinder");
  await click(user, "Confirm booking");
  await user.getByText("Delivery code", { exact: true }).waitFor();
  await click(user, "Cancel order");
  await user.getByLabel("Cancellation reason").selectOption("changed_mind");
  await click(user, "Cancel delivery");
  await user.getByRole("heading", { name: "No active delivery" }).waitFor();
  await click(user, "Book cylinder");
  await click(user, "Confirm booking");
  await user.getByText("Delivery code", { exact: true }).waitFor();
  await bothLayouts(user, "customer-dashboard");
  await user.goto(helpUrl, { waitUntil: "domcontentloaded" });
  await fill(user, { "Ask a question": "Where is my cylinder?" });
  await click(user, "Send message");
  await user.locator(".assistant-actions").getByRole("link", { name: "Track delivery", exact: true }).first().waitFor();
  await user.getByText(/: Order confirmed|: Order placed/u).first().waitFor();
  await user.getByText(/A current arrival estimate is unavailable/).waitFor();
  await user.locator(".assistant-actions").getByRole("link", { name: "Track delivery", exact: true }).first().click();
  await user.waitForURL(/\/users\/track-order\?order=[a-f0-9]{24}$/u);
  await user.goto(helpUrl, { waitUntil: "domcontentloaded" });
  await user.getByRole("heading", { name: "Booking and delivery questions" }).waitFor();
  await user.setViewportSize({ width: 390, height: 844 });
  await click(user, "History");
  await user.getByRole("dialog", { name: "Conversation history" }).getByRole("button", { name: "Booking and delivery questions" }).waitFor();
  await user.keyboard.press("Escape");
  assert.equal(await user.evaluate(() => document.activeElement.textContent.trim()), "History");
  await testResponsive(user, new URL(helpUrl).pathname + new URL(helpUrl).search, "Delivery assistant");
  await click(user, "Delete");
  await click(user, "Delete conversation");
  await user.getByRole("heading", { name: "How can I help?" }).waitFor();
  await open(user, "/users/home", "Welcome, Meera");
  await testResponsive(user, "/users/home", "Welcome, Meera");
  await open(user, "/users/orders", "Order history");
  await click(user, "Next page");
  await fill(user, { "Search orders": "no-such-order" });
  await user.getByRole("heading", { name: "No matching orders" }).waitFor();
  await open(user, "/users/profile", "Your profile");
  await open(user, "/users/notifications", "Notifications");
  await open(user, "/users/track-order", "Track your order");
  const otp = await user.locator(".otp-code").innerText();
  assert.match(otp, /^\d{6}$/);
  await user.getByRole("img", { name: "Google Maps showing the delivery address" }).waitFor();
  assert.match(await user.getByRole("link", { name: "Open in Google Maps" }).getAttribute("href"), /^https:\/\/www\.google\.com\/maps\//);

  await open(captain, "/captains/signup", "Create your account");
  await fill(captain, { "First name": "Arjun", "Last name": "Verma", "Email address": "captain@example.test", "Phone number": "9999999994", Password: demoPassword, "Captain registration code": "test-captain" });
  await click(captain, "Use current location");
  await captain.getByLabel("Address", { exact: true }).evaluate((input) => new Promise((resolve) => {
    const timer = setInterval(() => { if (input.value) { clearInterval(timer); resolve(); } }, 30);
    setTimeout(() => { clearInterval(timer); resolve(); }, 3000);
  }));
  assert.equal(await captain.getByLabel("Address", { exact: true }).inputValue(), "Garden Lane, Raipur");
  await captain.getByLabel("Delivery branch", { exact: true }).selectOption({ label: "Central Branch" });
  await click(captain, "Create account");
  await captain.getByRole("heading", { name: "Deliveries for Arjun" }).waitFor();
  await click(captain, "Pause new deliveries");
  await captain.getByText("Paused", { exact: true }).waitFor();
  assert.equal(await captain.getByRole("button", { name: "Accept delivery", exact: true }).isDisabled(), true);
  await click(captain, "Accept new deliveries");
  await captain.getByText("Accepting deliveries", { exact: true }).waitFor();
  await bothLayouts(captain, "captain-dashboard");
  await testResponsive(captain, "/captains/home", "Deliveries for Arjun");
  await open(captain, "/captains/notifications", "Notifications");
  await open(captain, "/captains/profile", "Your profile");
  await open(captain, "/captains/history", "Completed deliveries");
  await open(captain, "/captains/home", "Deliveries for Arjun");
  await click(captain, "Accept delivery");
  await captain.getByRole("heading", { name: "Navigate to customer" }).waitFor();
  await click(captain, "Start delivery");
  await user.getByText("Live location", { exact: false }).waitFor();
  await click(captain, "Mark arriving soon");
  await captain.locator('.milestone-list [aria-current="step"]').getByText("Arriving soon", { exact: true }).waitFor();
  await user.getByRole("img", { name: "Google Maps showing the captain and delivery address" }).waitFor();
  await click(captain, "Reached customer", "link");
  await captain.getByRole("heading", { name: "Verify the delivery code" }).waitFor();
  await bothLayouts(captain, "phase3/captain-workflow", true);
  const wrong = otp === "100000" ? "100001" : "100000";
  await fill(captain, { "Delivery OTP": wrong });
  await click(captain, "Verify OTP");
  await captain.getByRole("alert").getByText("Invalid OTP").waitFor();
  await fill(captain, { "Delivery OTP": otp });
  await click(captain, "Verify OTP");
  await captain.getByRole("heading", { name: "Waiting for payment" }).waitFor();
  await user.locator('.milestone-list [aria-current="step"]').getByText("Handover verified", { exact: true }).waitFor();
  await bothLayouts(user, "phase3/delivery-timeline", true);
  await click(user, "Go to payment", "link");
  await click(user, "Pay now");
  await user.locator('html[data-checkout="fixture-open"]').waitFor();
  const payment = { status: "captured", id: "pay_fixturecaptured", order_id: checkout.id, amount: checkout.amount, currency: "INR", amount_refunded: 0, method: "upi" };
  const event = JSON.stringify({ event: "payment.captured", payload: { payment: { entity: payment } } });
  const signature = createHmac("sha256", webhookSecret).update(event).digest("hex");
  assert.equal((await fetch(apiUrl + "/payments/webhook", { method: "POST", body: event, headers: { "Content-Type": "application/json", "X-Razorpay-Signature": signature } })).status, 204);
  await user.getByRole("heading", { name: "Payment confirmed" }).waitFor();
  await click(user, "Alerts", "link");
  await user.locator(".notification-item").getByText("Payment confirmed", { exact: true }).waitFor();
  await bothLayouts(user, "phase3/notifications", true);
  await user.getByRole("button", { name: /^Open notifications/ }).click();
  await user.getByRole("dialog", { name: "Notifications" }).getByRole("link", { name: "View all notifications" }).click();
  await click(user, "Mark all as read");
  await user.locator("main").getByText(/^0 unread /).waitFor();
  await user.goto(site + `/users/successful?order=${(await Order.findOne({ razorpayPaymentId: payment.id })).id}`, { waitUntil: "domcontentloaded" });
  await user.reload({ waitUntil: "domcontentloaded" });
  await user.getByRole("heading", { name: "Payment confirmed" }).waitFor();
  await captain.getByRole("heading", { name: "Delivery complete" }).waitFor();
  await open(captain, "/captains/history", "Completed deliveries");
  await captain.getByRole("table").getByText("Delivered", { exact: true }).waitFor();
  const finished = await Order.findOne({ user: meera._id, razorpayPaymentId: payment.id });
  await open(user, "/users/orders", "Order history");
  await click(user, "View #" + finished.id.slice(-7).toUpperCase());
  await click(user, "View payment receipt", "link");
  await user.getByRole("heading", { name: "Payment receipt" }).waitFor();
  await user.getByText("Verified capture", { exact: true }).waitFor();
  const paymentReceipt = user.waitForEvent("download");
  await click(user, "Download receipt PDF");
  assert.match((await paymentReceipt).suggestedFilename(), /getcylinder-gc-.+\.pdf$/u);
  await productCapture(user, "payment-receipt");
  await click(user, "Back to order", "link");
  await user.getByLabel("Delivery rating").selectOption("5");
  await fill(user, { "Feedback (optional)": "Verified test delivery." });
  await click(user, "Submit rating");
  await user.getByText("Your rating is 5 out of 5.", { exact: true }).waitFor();
  await click(user, "Reorder");
  await click(user, "Confirm reorder");
  await user.getByRole("heading", { name: "Welcome, Meera" }).waitFor();
  await user.getByText("Delivery code", { exact: true }).waitFor();
  await open(user, `/users/support?create=1&order=${finished.id}`, "Support tickets");
  await user.getByLabel("Issue category").selectOption("payment");
  await fill(user, { Subject: "Help with my payment receipt", "Issue description": "I would like the team to confirm which booking the receipt belongs to." });
  await click(user, "Submit support ticket");
  await user.getByText("Customer request", { exact: true }).waitFor();
  const supportId = new URL(user.url()).searchParams.get("ticket");
  assert.ok(supportId);
  console.log("Customer booking, cancellation, captain availability, map delivery, OTP, payment webhook recovery and history passed.");

  await open(admin, "/admins/home", "Business dashboard");
  await admin.getByRole("heading", { name: "Revenue trend" }).waitFor();
  await admin.locator(".recharts-surface").first().waitFor();
  await bothLayouts(admin, "admin-dashboard", true);
  await testResponsive(admin, "/admins/home", "Business dashboard");
  await admin.setViewportSize({ width: 390, height: 844 });
  await click(admin, "Open menu");
  await admin.getByRole("dialog", { name: "Admin workspace" }).waitFor();
  await click(admin, "Customers", "link");
  await admin.getByRole("heading", { name: "Customers", exact: true }).first().waitFor();
  await admin.setViewportSize({ width: 1440, height: 1000 });
  await open(admin, "/admins/home", "Business dashboard");
  await fill(admin, { From: "2024-01-01", Through: "2024-12-31" });
  await admin.getByText("No orders in this range", { exact: true }).waitFor();
  await click(admin, "Clear filters");
  await open(admin, "/admins/usersList", "Customers");
  await admin.getByText("customer@example.test", { exact: true }).waitFor();
  await open(admin, "/admins/captainsList", "Captains");
  await admin.getByText("captain@example.test", { exact: true }).waitFor();
  await open(admin, "/admins/ordersList", "Orders");
  await admin.locator(".data-table tbody tr").first().waitFor();
  await bothLayouts(admin, "phase3/admin-orders", true);
  await admin.getByLabel("Delivery status").selectOption("cancelled");
  await admin.getByRole("table").getByText("Cancelled", { exact: true }).first().waitFor();
  await open(admin, "/admins/audit", "Audit history");
  await admin.getByRole("table", { name: "Audit history" }).waitFor();
  await open(admin, "/admins/knowledge", "Assistant knowledge");
  await fill(admin, { "Search documents": "Razorpay" });
  await admin.getByRole("button", { name: /Razorpay checkout and payment status/ }).click();
  await admin.getByRole("heading", { name: /Razorpay checkout and payment status/ }).waitFor();
  await click(admin, "Verify or rebuild index");
  await admin.getByText(/Version published/).waitFor();
  await intelligenceFixture.seedHistory(mongoose, [central._id, regional._id], [meera._id], new Date(), 120);
  await open(admin, "/admins/analyze", "getCylinder Intelligence");
  await admin.getByRole("table", { name: "Period comparison" }).waitFor();
  await admin.locator(".intelligence-chart .recharts-surface").first().waitFor();
  await intelligenceCapture(admin, "overview", { mobile: true });
  await admin.getByLabel("Branch scope").selectOption(central.id);
  await admin.getByRole("table", { name: "Branch performance" }).getByText("Central Branch", { exact: true }).waitFor();
  await admin.getByLabel("Branch scope").selectOption("");
  await click(admin, "Ask AI");
  await admin.getByRole("heading", { name: "Business Copilot" }).waitFor();
  await fill(admin, { "Ask a question": "How much paid revenue did we collect?" });
  await click(admin, "Send message");
  await admin.getByText(/Paid order revenue:/).first().waitFor();
  await click(admin, "Helpful response");
  await admin.getByRole("button", { name: "Helpful response", pressed: true }).waitFor();
  await admin.getByRole("button", { name: "Rename", exact: true }).click();
  await fill(admin, { "Conversation title": "Revenue review" });
  await click(admin, "Save title");
  await admin.getByRole("heading", { name: "Revenue review" }).waitFor();
  await admin.reload({ waitUntil: "domcontentloaded" });
  await admin.getByText(/Paid order revenue:/).first().waitFor();
  await intelligenceCapture(admin, "ask-ai", { full: false, mobile: true });
  await click(admin, "Insights");
  await click(admin, "Generate insights");
  await admin.getByRole("heading", { name: "Insight run" }).waitFor();
  await admin.getByRole("table", { name: "Saved insight runs" }).getByText("ready").waitFor();
  await click(admin, "Forecasting");
  await admin.getByRole("table", { name: "Forecast daily values" }).waitFor();
  await admin.locator(".intelligence-chart .recharts-surface").first().waitFor();
  await intelligenceCapture(admin, "forecasting");
  await admin.getByLabel("Forecast horizon").selectOption("14");
  await admin.getByRole("table", { name: "Forecast daily values" }).waitFor();
  await click(admin, "Anomalies");
  await admin.getByRole("table", { name: "Flagged dates" }).waitFor();
  await admin.locator(".intelligence-chart .recharts-surface").first().waitFor();
  await intelligenceCapture(admin, "anomalies");
  await click(admin, "Reports");
  await click(admin, "Generate report");
  await admin.getByRole("heading", { name: "Custom business performance report" }).waitFor();
  const downloaded = admin.waitForEvent("download");
  await click(admin, "Download PDF");
  assert.match((await downloaded).suggestedFilename(), /getcylinder-custom-.+\.pdf$/u);
  const csvDownload = admin.waitForEvent("download");
  await click(admin, "Download CSV");
  assert.match((await csvDownload).suggestedFilename(), /getcylinder-custom-.+\.csv$/u);
  await admin.getByRole("table", { name: "Saved business reports" }).getByText("ready").waitFor();
  await intelligenceCapture(admin, "reports");
  await testResponsive(admin, "/admins/ordersList", "Orders");
  await testResponsive(admin, "/admins/analyze", "getCylinder Intelligence");
  await testResponsive(admin, "/admins/analyze?view=ask", "getCylinder Intelligence");
  await testResponsive(admin, "/admins/analyze?view=forecast", "getCylinder Intelligence");
  await open(admin, "/admins/inventory", "Branch inventory");
  await click(admin, "Manage North Branch");
  await admin.getByRole("heading", { name: "North Branch", exact: true }).waitFor();
  await fill(admin, { Quantity: "8", "Low-stock threshold": "4", "Reason or count reference": "Verified opening count for browser staging" });
  await click(admin, "Save stock movement");
  await admin.getByText("Monitoring only", { exact: true }).first().waitFor();
  await admin.getByLabel("Movement type").selectOption("enable");
  await fill(admin, { "Reason or count reference": "Reconciled and approved branch stock" });
  await click(admin, "Confirm and enable inventory");
  await admin.getByText("Enforced", { exact: true }).first().waitFor();
  await admin.getByRole("table", { name: "Stock movements" }).getByText("Enable enforcement", { exact: true }).waitFor();
  await productCapture(admin, "inventory");
  await fill(admin, { "Search inventory branches": "Central" });
  await admin.getByRole("table", { name: "Branch inventory" }).getByRole("button", { name: "Manage North Branch" }).waitFor({ state: "detached" });
  await admin.getByRole("heading", { name: "North Branch", exact: true }).waitFor();
  await open(admin, `/admins/support?ticket=${supportId}`, "Customer support");
  await fill(admin, { Reply: "The payment receipt is available in the completed order details." });
  await admin.getByLabel("Ticket status", { exact: true }).selectOption("resolved");
  await click(admin, "Send reply");
  await admin.getByText("The payment receipt is available in the completed order details.", { exact: true }).waitFor();
  await open(user, "/users/support", "Support tickets");
  await user.getByRole("button", { name: /^View SUP-/u }).click();
  await user.getByText("The payment receipt is available in the completed order details.", { exact: true }).waitFor();
  await productCapture(user, "support-ticket");
  await open(admin, "/admins/analyze?view=ask", "getCylinder Intelligence");
  await admin.getByLabel("Branch scope").selectOption(regional.id);
  await fill(admin, { "Ask a question": "Show branch inventory and available stock." });
  await click(admin, "Send message");
  await admin.getByText(/Available stock: 8/).first().waitFor();
  await productCapture(admin, "inventory-intelligence");
  await testResponsive(admin, "/admins/inventory", "Branch inventory");
  await testResponsive(user, "/users/support", "Support tickets");
  await open(admin, "/admins/notifications", "Notifications");
  await open(admin, "/admins/profile", "Your profile");
  await open(user, "/admins/ordersList", "Admin sign in");
  assert.ok(user.url().endsWith("/admins/login"));

  for (const [browserPage, role, title, email] of [
    [user, "users", "Welcome back", "customer@example.test"],
    [captain, "captains", "Captain sign in", "captain@example.test"],
    [admin, "admins", "Admin sign in", "admin@example.test"],
  ]) {
    await open(browserPage, `/${role}/login`, title);
    await fill(browserPage, { "Email address": email, Password: demoPassword });
    await click(browserPage, "Sign in");
    await browserPage.waitForURL(`**/${role}/home`);
    await open(browserPage, `/${role}/profile`, "Your profile");
    await click(browserPage, "Sign out");
    await browserPage.waitForURL(`**/${role}/login`);
    await open(browserPage, `/${role}/home`, title);
  }

  assert.deepEqual(pageErrors, []);
  console.log("Admin pagination, filters, audit, Intelligence overview, Copilot, insights, forecasts, anomalies, report exports and responsive viewports passed.");
  console.log("Customer assistant, inventory administration, verified receipts, ticket replies and scoped stock Intelligence passed.");
}

run().catch(async (error) => {
  for (const context of browser?.contexts() ?? []) {
    for (const page of context.pages()) {
      console.error(page.url(), (await page.locator("body").innerText().catch(() => "")).slice(0, 400));
    }
  }
  console.error(error);
  process.exitCode = 1;
}).finally(async () => {
  await browser?.close();
  await preview?.close();
  await io?.close();
  if (mongoose.connection.readyState === 1) await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
});
