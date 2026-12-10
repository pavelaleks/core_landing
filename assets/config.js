/* CORE landing — deployment settings. Fill in before going live. */
window.CORE_CONFIG = {
  // Browser-safe configuration. Administrative keys must never be added here.
  supabase: {
    url: "https://jjwzntypllcumagzbdcn.supabase.co",
    publishableKey: "sb_publishable_hKd22un9iwyXlxZhGpR7iw_7t7NqeqH"
  },
  // POST endpoint that accepts JSON leads (Formspree, Make/Zapier webhook, your own API, Telegram bot relay…).
  // Example: "https://formspree.io/f/xxxxxxx"
  // FormSubmit delivers each lead straight to the inbox. The very first submission sends an
  // activation email to this address — click "Activate Form" in it once.
  formEndpoint: "https://formsubmit.co/ajax/pavel.alekseev.gasu@gmail.com",
  // Fallback: if no endpoint is set, the form opens the visitor's mail client addressed here.
  contactEmail: "pavel.alekseev.gasu@gmail.com",
  // Telegram username or channel for the "Telegram" buttons (e.g. "core_data"). Empty = buttons hidden.
  telegram: "",
  // Search by meaning: Cloudflare Worker that turns a query into a BGE-M3 vector (workers/query-embed).
  // Empty = catalog search by words only.
  searchEmbedUrl: "https://core-query-embed.pavel-alekseev-gasu.workers.dev/",
  // Plausible analytics domain (e.g. "coredata.uz"). Empty = no analytics.
  plausibleDomain: ""
};
