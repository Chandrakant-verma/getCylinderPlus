const { PDFDocument } = require("pdfkit");
const Order = require("../models/order.model");
const { toPaise } = require("./pricing.service");
const { scope, baseFilter } = require("./intelligence/access");
const HttpError = require("./errors");

const methods = { upi: "UPI", card: "Card", netbanking: "Net banking", wallet: "Wallet", emi: "EMI", paylater: "Pay later", cardless_emi: "Cardless EMI" };
const currency = new Intl.NumberFormat("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const calendar = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" });
const safe = (input) => String(input ?? "").normalize("NFKC").replace(/[\p{Cc}\p{Cf}]/gu, " ").slice(0, 110);

async function details(role, account, orderId) {
  const filter = role === "admin" ? baseFilter(scope(account)) : { user: account._id };
  const order = await Order.findOne({ ...filter, _id: orderId, deliveryStatus: "delivered", paymentStatus: "paid" })
    .select("branch user paidAt totalAmount razorpayPaymentId razorpayOrderId +paymentReceipt +events")
    .populate("branch", "branchName").populate("user", "name").maxTimeMS(3000).lean();
  if (!order || !order.paidAt || !order.razorpayPaymentId || !order.razorpayOrderId
    || (!order.paymentReceipt && !order.events?.some((event) => event.type === "PAYMENT_VERIFIED"))) {
    throw new HttpError(404, "A verified payment receipt is unavailable for this order");
  }
  const amount = order.paymentReceipt?.amountPaise ?? toPaise(order.totalAmount);
  if (!Number.isSafeInteger(amount) || amount <= 0) throw new HttpError(409, "The verified amount requires review");
  const id = String(order._id).toUpperCase();
  return { reference: `GC-${id}`, orderReference: id, paidAt: order.paidAt,
    customer: safe([order.user?.name?.firstName, order.user?.name?.lastName].filter(Boolean).join(" ")) || null,
    quantity: 1, amountPaise: amount, currency: "INR", method: methods[order.paymentReceipt?.method] ?? "Razorpay Checkout",
    paymentReference: `Ending ${safe(order.razorpayPaymentId.slice(-6))}`, branch: safe(order.branch?.branchName) || "Branch information unavailable",
    verification: "Verified captured payment",
  };
}

function pdf(receipt) {
  const doc = new PDFDocument({ size: "A4", margin: 54, info: { Title: `Payment receipt ${receipt.reference}`, Author: "getCylinder+" } });
  const pages = [];
  const output = new Promise((resolve, reject) => {
    doc.on("data", (chunk) => pages.push(chunk));
    doc.on("error", reject);
    doc.on("end", () => resolve(Buffer.concat(pages)));
  });
  doc.rect(0, 0, 595, 136).fill("#053c32");
  doc.fillColor("#ffffff").font("Helvetica-Bold").fontSize(14).text("getCylinder+", 54, 40);
  doc.fontSize(30).text("Payment receipt", 54, 72);
  doc.fillColor("#0f172a").fontSize(11).font("Helvetica").text(receipt.reference, 54, 160);
  doc.fillColor("#047453").font("Helvetica-Bold").fontSize(29).text(`INR ${currency.format(receipt.amountPaise / 100)}`, 54, 193);
  doc.fillColor("#244339").fontSize(10).text(receipt.verification, 54, 231);
  let y = 277;
  for (const [label, value] of [["Order reference", receipt.orderReference], ["Payment date", `${calendar.format(new Date(receipt.paidAt))} IST`],
    ["Customer", receipt.customer], ["LPG cylinder quantity", receipt.quantity], ["Payment method", receipt.method], ["Payment reference", receipt.paymentReference], ["Branch", receipt.branch]]) {
    if (!value) continue;
    doc.strokeColor("#dbe6e1").moveTo(54, y + 24).lineTo(541, y + 24).stroke();
    doc.fillColor("#52616b").font("Helvetica").fontSize(10).text(label, 54, y, { width: 152 });
    doc.fillColor("#152823").font("Helvetica-Bold").text(String(value), 210, y, { width: 331 });
    y += 42;
  }
  doc.fillColor("#52616b").font("Helvetica").fontSize(9).text("This payment receipt records a verified capture. Tax invoice details are unavailable.", 54, y + 18);
  doc.end();
  return output;
}

const handler = (format) => async (req, res) => {
  const receipt = await details(req.session.role, req.session.account, req.params.orderId);
  res.set("Cache-Control", "private, no-store");
  if (format === "json") return res.json(receipt);
  res.attachment(`getcylinder-${receipt.reference.toLowerCase()}.pdf`);
  return res.type("application/pdf").send(await pdf(receipt));
};

module.exports = { handler, details };
