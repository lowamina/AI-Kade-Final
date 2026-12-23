// =====================================================
// AI kade - phone alerts for the shop owner (Firebase Cloud Messaging)
// The owner turns alerts on in the Orders tab; each phone's token is saved in
// shops/{uid}/devices. When an order arrives we send to every saved phone.
// =====================================================

const rs = n => "Rs. " + Number(n || 0).toLocaleString("en-LK", { maximumFractionDigits: 2 });

// What the notification says
function orderAlert(shopId, orderId, order) {
  const lines = order.lines || [];
  const first = lines.slice(0, 2).map(l => `${l.qty} × ${l.name || l.nameSi}`).join(", ");
  const more = lines.length > 2 ? ` +${lines.length - 2} more` : "";
  const how = order.how === "delivery" ? "Delivery" : "Pickup";
  const pay = order.paid ? "Paid online" : order.how === "delivery" ? "Cash on delivery" : "Pay at shop";
  const alert = {
    title: `New order #${order.code} · ${rs(order.total)}`,
    body: `${order.customer?.name || "A customer"} · ${how} · ${pay}\n${first}${more}`,
    link: "/owner.html#orders",
    tag: `order-${orderId}`,
    // also in data, so our service worker can show it the same way everywhere
    data: { shopId, orderId, code: String(order.code || ""), title: "", body: "", link: "/owner.html#orders" }
  };
  alert.data.title = alert.title;
  alert.data.body = alert.body;
  return alert;
}

// Send one alert to many phones. Returns the tokens that no longer work.
async function sendAlert(messaging, tokens, alert) {
  if (!tokens.length) return { sent: 0, dead: [] };
  const res = await messaging.sendEachForMulticast({
    tokens,
    data: alert.data,
    webpush: {
      notification: {
        title: alert.title,
        body: alert.body,
        icon: "/icons/icon-192.png",
        badge: "/icons/badge-96.png",
        tag: alert.tag,
        requireInteraction: true,
        vibrate: [200, 100, 200]
      },
      fcmOptions: { link: alert.link },
      headers: { Urgency: "high", TTL: "3600" }
    }
  });
  const dead = [];
  res.responses.forEach((r, i) => {
    const code = r.error?.code || "";
    if (code.includes("registration-token-not-registered") || code.includes("invalid-registration-token") || code.includes("invalid-argument")) dead.push(tokens[i]);
  });
  return { sent: res.successCount, dead };
}

module.exports = { orderAlert, sendAlert };
