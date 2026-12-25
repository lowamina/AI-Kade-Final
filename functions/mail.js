// =====================================================
// AI kade - order emails (Gmail SMTP through Nodemailer, no own domain needed)
// Sender shows as "AI kade" <the app's Gmail>. Replies go to the shop's email.
// Every email has an HTML version and a plain-text version.
// If sending fails, the order still works; the error is only logged.
// =====================================================

const rs = n => "Rs. " + Number(n || 0).toLocaleString("en-LK", { minimumFractionDigits: 0, maximumFractionDigits: 2 });
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const validEmail = e => typeof e === "string" && /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(e.trim());

const payLabel = o => o.paid ? "Paid online (PayHere)" : o.how === "delivery" ? "Cash on delivery" : "Pay at the shop";
const howLabel = o => o.how === "delivery" ? `Delivery to: ${o.address}` : "Pickup at the shop";
const lineText = l => `${l.qty} × ${l.name || l.nameSi}${l.unit ? ` (${l.unit})` : ""}`;

// One clean layout for every email (tables + inline styles: works in Gmail, Outlook, phones)
function layout({ heading, intro, order, shop, rows = [], button, foot }) {
  const lines = (order.lines || []).map(l => `
    <tr><td style="padding:6px 0;border-bottom:1px solid #eef1ee;font-size:15px;color:#1c1a17">${esc(lineText(l))}</td>
        <td style="padding:6px 0;border-bottom:1px solid #eef1ee;font-size:15px;color:#1c1a17;text-align:right;white-space:nowrap">${rs(l.total)}</td></tr>`).join("");
  const info = rows.map(([k, v]) => `
    <tr><td style="padding:3px 12px 3px 0;color:#5f6b63;font-size:14px;vertical-align:top;white-space:nowrap">${esc(k)}</td>
        <td style="padding:3px 0;color:#1c1a17;font-size:14px;font-weight:600">${esc(v)}</td></tr>`).join("");
  return `<!doctype html><html><body style="margin:0;background:#f6f7f4;font-family:Inter,Segoe UI,Roboto,Arial,sans-serif">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f6f7f4;padding:24px 12px"><tr><td align="center">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#ffffff;border-radius:16px;overflow:hidden;border:1px solid #e4e8e4">
      <tr><td style="background:#1e7d4f;padding:18px 24px;color:#ffffff">
        <div style="font-size:13px;opacity:.85">AI kade · ${esc(shop?.name || "")}</div>
        <div style="font-size:22px;font-weight:800;margin-top:4px">${esc(heading)}</div>
      </td></tr>
      <tr><td style="padding:20px 24px">
        <p style="margin:0 0 14px;font-size:15px;line-height:1.5;color:#2c352f">${esc(intro)}</p>
        <div style="font-size:13px;color:#5f6b63">Order</div>
        <div style="font-size:26px;font-weight:800;letter-spacing:.04em;color:#1c1a17;margin-bottom:10px">#${esc(order.code)}</div>
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0">${lines}
          <tr><td style="padding:10px 0 4px;font-size:17px;font-weight:800">Total</td>
              <td style="padding:10px 0 4px;font-size:17px;font-weight:800;text-align:right">${rs(order.total)}</td></tr>
        </table>
        <table role="presentation" cellpadding="0" cellspacing="0" style="margin-top:12px">${info}</table>
        ${button ? `<p style="margin:20px 0 4px"><a href="${esc(button.url)}" style="display:inline-block;background:#1e7d4f;color:#ffffff;text-decoration:none;font-weight:700;font-size:15px;padding:12px 20px;border-radius:12px">${esc(button.label)}</a></p>` : ""}
      </td></tr>
      <tr><td style="padding:14px 24px;background:#f1f7f3;color:#5f6b63;font-size:12px;line-height:1.5">${esc(foot || "Sent by AI kade, the voice-note shop assistant for Sri Lankan kades.")}</td></tr>
    </table>
  </td></tr></table></body></html>`;
}

function plain({ heading, intro, order, rows = [], button }) {
  return [
    heading, "", intro, "",
    `Order #${order.code}`,
    ...(order.lines || []).map(l => `${lineText(l)} – ${rs(l.total)}`),
    `Total: ${rs(order.total)}`, "",
    ...rows.map(([k, v]) => `${k}: ${v}`),
    ...(button ? ["", `${button.label}: ${button.url}`] : [])
  ].join("\n");
}

const build = parts => ({ subject: parts.subject, html: layout(parts), text: plain(parts) });

// ---------- the emails ----------
function ownerNewOrder(order, shop, links) {
  const c = order.customer || {};
  return build({
    subject: `New order #${order.code} · ${rs(order.total)}${order.paid ? " · Paid online" : ""}`,
    heading: "New order",
    intro: `${c.name || "A customer"} placed an order at ${shop?.name || "your shop"}. Open AI kade to accept it.`,
    order, shop,
    rows: [["Customer", c.name || ""], ["Phone", c.phone || ""], ["How", howLabel(order)], ["Payment", payLabel(order)], ...(c.note ? [["Note", c.note]] : [])],
    button: { label: "Open Orders", url: links.owner }
  });
}

function customerReceipt(order, shop, links) {
  return build({
    subject: `Your order #${order.code} at ${shop?.name || "the shop"} · ${rs(order.total)}`,
    heading: order.paid ? "Payment received" : "Order placed",
    intro: order.paid
      ? `Thank you! Your payment was successful. ${shop?.name || "The shop"} will get your order ready.`
      : `Thank you! ${shop?.name || "The shop"} got your order and will confirm it soon.`,
    order, shop,
    rows: [["How", howLabel(order)], ["Payment", payLabel(order)], ...(shop?.phone ? [["Shop phone", shop.phone]] : [])],
    button: { label: "View your receipt", url: links.receipt },
    foot: `Keep this email as your receipt. Questions? Reply to this email or call ${shop?.name || "the shop"}.`
  });
}

const STATUS_EMAIL = {
  accepted: o => ({ heading: "Order accepted", intro: "The shop accepted your order and is getting it ready." }),
  ready: o => o.how === "delivery"
    ? { heading: "On the way", intro: "Your order left the shop and is on the way to you." }
    : { heading: "Ready to collect", intro: "Your order is ready. You can collect it at the shop now." },
  cancelled: o => ({ heading: "Order cancelled", intro: `The shop cancelled this order.${o.paid ? " Your online payment will be refunded by the shop." : ""} Call the shop if you have questions.` })
};

function customerStatus(order, shop, links) {
  const pick = STATUS_EMAIL[order.status];
  if (!pick) return null;
  const { heading, intro } = pick(order);
  return build({
    subject: `Order #${order.code}: ${heading.toLowerCase()} · ${shop?.name || "AI kade"}`,
    heading, intro, order, shop,
    rows: [["How", howLabel(order)], ["Payment", payLabel(order)]],
    button: { label: "View your receipt", url: links.receipt }
  });
}

// ---------- sending ----------
let transport = null;
async function sendMail(cfg, to, mail, replyTo) {
  const user = String(cfg.user || "").trim();
  const pass = String(cfg.pass || "").trim();
  to = String(to || "").trim();
  if (!validEmail(to) || !mail) return false;
  if (!validEmail(user) || !pass || pass === "none") {                  // emails not set up yet
    console.warn(`Email skipped: ${!validEmail(user) ? "GMAIL_USER is not set" : "GMAIL_APP_PASSWORD is not set"}`);
    return false;
  }
  if (!transport) {
    const nodemailer = cfg.nodemailer || require("nodemailer");
    transport = nodemailer.createTransport({ service: "gmail", auth: { user, pass: pass.replace(/\s+/g, "") } });
  }
  await transport.sendMail({
    from: { name: "AI kade", address: user },
    to, replyTo: validEmail(replyTo) ? replyTo : undefined,
    subject: mail.subject, html: mail.html, text: mail.text
  });
  console.log(`Email sent to ${to.replace(/^(.{2}).*@/, "$1…@")}: ${mail.subject}`);
  return true;
}
const resetTransport = () => { transport = null; };

module.exports = { ownerNewOrder, customerReceipt, customerStatus, sendMail, validEmail, resetTransport };
