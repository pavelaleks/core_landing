import { downloadDatasetFile } from "../api/dataset-files.js";
import { esc } from "./format.js";
import { publishCoinBalance, readCoinBalance, subscribeCoinBalance } from "../api/coin-balance.js";

const roots = new WeakMap();
const accountUrl = new URL("../../../app/index.html#account", import.meta.url).href;
const validBalance = value => Number.isSafeInteger(value) && value >= 0;
subscribeCoinBalance(({ balance }) => {
  if (typeof document !== "undefined" && document.querySelectorAll) for (const node of document.querySelectorAll("[data-coin-balance]")) node.textContent = balance.toLocaleString("ru-RU");
});
const text = lang => ({
  en: { download: "Download", paidDownload: "Download for 30 coins", repeat: "Download again", checkPayment: "Retry receiving", paymentRetry: "Could not check the payment. Retry: a completed charge will not be repeated.", pending: "Upload not completed", started: "Download started.", unavailable: "The file is unavailable. Access may have expired or been revoked. Refresh the page and try again.", failed: "Could not download the file. Check your connection and try again.", paidRetry: "The file is already paid for. Download it again for free.", balance: "Balance", tariff: "30 coins per file; repeat downloads are free while access is valid.", insufficient: "30 coins required. Your balance", earn: "How to earn coins", bonuses: "+50 for an organization profile, +50 for each product's first publication." },
  ru: { download: "Скачать", paidDownload: "Скачать за 30 коинов", repeat: "Скачать повторно", checkPayment: "Повторить получение", paymentRetry: "Не удалось проверить оплату. Повторите получение: проведённое списание не повторится.", pending: "Загрузка не завершена", started: "Скачивание началось.", unavailable: "Файл недоступен. Возможно, срок доступа истёк или его отозвали. Обновите страницу и попробуйте снова.", failed: "Не удалось скачать файл. Проверьте соединение и попробуйте снова.", paidRetry: "Файл уже оплачен. Повторите скачивание бесплатно.", balance: "Баланс", tariff: "30 коинов за файл; повторное скачивание бесплатно, пока действует доступ.", insufficient: "Нужно 30 коинов. На балансе", earn: "Как заработать коины", bonuses: "+50 за анкету со связью с организацией, +50 за первую публикацию каждого продукта." },
  uz: { download: "Yuklab olish", paidDownload: "30 koin evaziga yuklab olish", repeat: "Qayta yuklab olish", checkPayment: "Olishni qayta urinish", paymentRetry: "Toʻlovni tekshirib boʻlmadi. Qayta urinib koʻring: amalga oshirilgan toʻlov takrorlanmaydi.", pending: "Yuklash tugallanmagan", started: "Yuklab olish boshlandi.", unavailable: "Fayl mavjud emas. Kirish muddati tugagan yoki bekor qilingan boʻlishi mumkin. Sahifani yangilang va qayta urinib koʻring.", failed: "Faylni yuklab boʻlmadi. Ulanishni tekshirib, qayta urinib koʻring.", paidRetry: "Fayl uchun toʻlangan. Uni bepul qayta yuklab oling.", balance: "Balans", tariff: "Har bir fayl uchun 30 koin; kirish amal qilsa, qayta yuklash bepul.", insufficient: "30 koin kerak. Balansda", earn: "Koinlarni qanday olish mumkin", bonuses: "Tashkilotga bogʻlangan profil uchun +50, har bir mahsulotning ilk nashri uchun +50." },
})[lang] || text("ru");

function buttonText(file, labels) { return (file.paid ? labels.repeat : file.payment_unknown ? labels.checkPayment : Number(file.download_price) > 0 ? labels.paidDownload : labels.download) + ' · ' + file.filename; }

export function renderDatasetFiles(files, lang = "ru", { balance } = {}) {
  if (!files?.length) return "";
  const labels = text(lang);
  const paidFiles = files.some(file => file.paid || Number(file.download_price) > 0);
  return (paidFiles ? '<p class="small muted">' + (validBalance(balance) ? labels.balance + ': <span data-coin-balance>' + balance.toLocaleString(lang === "en" ? "en-US" : "ru-RU") + '</span>. ' : '') + labels.tariff + '</p>' : '') +
    '<ul class="dataset-links dataset-file-list">' + files.map(file => '<li class="dataset-file-row" data-file-row>' +
    (file.ready === false ? '<span>' + esc(file.filename) + ' · ' + labels.pending + '</span>' : '<button type="button" class="mvp-link" data-dataset-file="' + esc(file.id) + '" aria-describedby="dataset-file-status-' + esc(file.id) + '">' + esc(buttonText(file, labels)) + '</button>') +
    '<p class="small muted dataset-file-status" id="dataset-file-status-' + esc(file.id) + '" data-file-download-status="' + esc(file.id) + '" role="status" aria-live="polite" aria-atomic="true"></p>' +
    '</li>').join("") +
    '</ul>';
}

export function bindDatasetFileDownloads(root, files, lang = "ru", { onDownloaded, balance, userId, revision, session, onBalanceChanged } = {}) {
  if (!root?.addEventListener) return;
  if (userId) void publishCoinBalance({ userId, balance, revision }, { session }).catch(() => {});
  const current = roots.get(root);
  if (current) {
    current.files = new Map((files || []).map(file => [file.id, file]));
    current.lang = lang; current.onDownloaded = onDownloaded; current.onBalanceChanged = onBalanceChanged; current.session = session; current.userId = userId; current.version++;
    return;
  }
  const state = { files: new Map((files || []).map(file => [file.id, file])), lang, onDownloaded, onBalanceChanged, session, userId, pending: new Set(), version: 0 };
  roots.set(root, state);
  root.addEventListener("click", async event => {
    const button = event.target?.closest?.("[data-dataset-file]");
    if (!button || !root.contains(button) || state.pending.has(button.dataset.datasetFile)) return;
    const file = state.files.get(button.dataset.datasetFile);
    if (!file || file.ready === false || file.unavailable) return;
    event.preventDefault();
    const version = state.version, labels = text(state.lang);
    const status = button.closest?.("[data-file-row]")?.querySelector("[data-file-download-status]") || root.querySelector('[data-file-download-status="' + file.id + '"]');
    if (status) status.textContent = "";
    state.pending.add(file.id); button.disabled = true;
    try {
      const blob = await downloadDatasetFile(file, { session: state.session });
      if (root.isConnected === false || state.version !== version || !root.contains(button)) return;
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url; anchor.download = file.filename; anchor.hidden = true;
      document.body.append(anchor); anchor.click(); anchor.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      if (status) status.textContent = labels.started;
      const snapshot = readCoinBalance(state.userId);
      if (file.paid && snapshot) {
        try { state.onBalanceChanged?.(snapshot.balance); } catch { /* A balance widget does not block the file. */ }
      }
      try { Promise.resolve(state.onDownloaded?.(file)).catch(() => {}); } catch { /* Metrics never block a download. */ }
    } catch (error) {
      if (root.isConnected === false || state.version !== version || !root.contains(button)) return;
      if (error?.code === "insufficient_coins") {
        const snapshot = readCoinBalance(error.userId);
        if (snapshot) {
          try { state.onBalanceChanged?.(snapshot.balance); } catch { /* Keep the retry usable. */ }
        }
        if (status) status.innerHTML = esc(labels.insufficient) + ': ' + (validBalance(error.balance) ? error.balance : '—') + '. <a href="' + esc(accountUrl) + '">' + labels.earn + '</a>. ' + esc(labels.bonuses);
      } else {
        const denied = ["42501", "file_unavailable", "session_changed"].includes(error?.code) || ["401", "403", "404"].includes(String(error?.statusCode || error?.status)) || /not found|permission|unauthorized/i.test(error?.message || "");
        if (denied) file.unavailable = true;
        if (status) status.textContent = denied ? labels.unavailable : file.payment_unknown && !file.paid ? labels.paymentRetry : labels.failed + (file.paid ? ' ' + labels.paidRetry : '');
      }
    } finally {
      state.pending.delete(file.id); button.disabled = Boolean(file.unavailable);
      if (root.contains(button)) button.textContent = buttonText(file, labels);
    }
  });
}
