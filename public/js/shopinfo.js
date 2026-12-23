// =====================================================
// AI kade - helpers for shop contact details and location
// Used by the owner's Profile tab and the customer shop page.
// =====================================================

// Keep only + and digits. "077 123 4567" → "0771234567". Returns "" if it isn't a phone number.
export function cleanPhone(text) {
  const p = String(text || "").replace(/[^\d+]/g, "");
  return /^\+?\d{9,15}$/.test(p) ? p : "";
}

// Sri Lankan numbers for WhatsApp / calls: 0771234567 → 94771234567
export function intlPhone(phone) {
  const p = cleanPhone(phone).replace(/^\+/, "");
  if (!p) return "";
  if (p.startsWith("0") && p.length === 10) return "94" + p.slice(1);
  return p;
}

export const telLink = phone => (cleanPhone(phone) ? `tel:${cleanPhone(phone)}` : "");
export const whatsappLink = phone => (intlPhone(phone) ? `https://wa.me/${intlPhone(phone)}` : "");

// Is this a Google Maps link? Also finds the coordinates in it when they are there.
// Returns { ok, link, lat, lng } (lat/lng null when the link doesn't show them, e.g. short links).
export function mapsInfo(url, lat = null, lng = null) {
  const hasCoords = typeof lat === "number" && typeof lng === "number";
  const text = String(url || "").trim();
  if (!text) return hasCoords ? { ok: true, link: `https://www.google.com/maps?q=${lat},${lng}`, lat, lng } : { ok: false };
  let u;
  try { u = new URL(text); } catch { return { ok: false }; }
  const host = u.hostname.toLowerCase();
  const isMaps = u.protocol === "https:" && (
    /(^|\.)google\.[a-z.]+$/.test(host) && (u.pathname.startsWith("/maps") || host.startsWith("maps.")) ||
    host === "maps.app.goo.gl" || (host === "goo.gl" && u.pathname.startsWith("/maps")));
  if (!isMaps) return { ok: false };

  if (!hasCoords) {
    const found = text.match(/@(-?\d{1,2}\.\d+),(-?\d{1,3}\.\d+)/) ||
                  text.match(/[?&](?:q|query|ll|destination)=(-?\d{1,2}\.\d+)(?:,|%2C)\s*(-?\d{1,3}\.\d+)/i) ||
                  text.match(/!3d(-?\d{1,2}\.\d+)!4d(-?\d{1,3}\.\d+)/);
    if (found) { lat = Number(found[1]); lng = Number(found[2]); }
  }
  const ok = typeof lat === "number" && typeof lng === "number" && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;
  return { ok: true, link: u.href, lat: ok ? lat : null, lng: ok ? lng : null };
}

// Link that opens Google Maps directions to the shop
export function directionsLink(shop) {
  if (typeof shop.lat === "number" && typeof shop.lng === "number")
    return `https://www.google.com/maps/dir/?api=1&destination=${shop.lat},${shop.lng}`;
  return shop.mapsUrl || "";
}
