import { downloadDatasetFile } from "../api/dataset-files.js";
import { esc } from "./format.js";

const roots = new WeakMap();
const text = lang => ({
  en: { download: "Download", pending: "Upload not completed", started: "Download started.", unavailable: "The file is unavailable. Access may have expired or been revoked. Refresh the page and try again.", failed: "Could not download the file. Check your connection and try again." },
  ru: { download: "Скачать", pending: "Загрузка не завершена", started: "Скачивание началось.", unavailable: "Файл недоступен. Возможно, срок доступа истёк или его отозвали. Обновите страницу и попробуйте снова.", failed: "Не удалось скачать файл. Проверьте соединение и попробуйте снова." },
  uz: { download: "Yuklab olish", pending: "Yuklash tugallanmagan", started: "Yuklab olish boshlandi.", unavailable: "Fayl mavjud emas. Kirish muddati tugagan yoki bekor qilingan boʻlishi mumkin. Sahifani yangilang va qayta urinib koʻring.", failed: "Faylni yuklab boʻlmadi. Ulanishni tekshirib, qayta urinib koʻring." },
})[lang] || text("ru");

function buttonText(file, labels) { return labels.download + ' · ' + file.filename; }

export function renderDatasetFiles(files, lang = "ru") {
  if (!files?.length) return "";
  const labels = text(lang);
  return '<ul class="dataset-links dataset-file-list">' + files.map(file => '<li class="dataset-file-row" data-file-row>' +
    (file.ready === false ? '<span>' + esc(file.filename) + ' · ' + labels.pending + '</span>' : '<button type="button" class="mvp-link" data-dataset-file="' + esc(file.id) + '" aria-describedby="dataset-file-status-' + esc(file.id) + '">' + esc(buttonText(file, labels)) + '</button>') +
    '<p class="small muted dataset-file-status" id="dataset-file-status-' + esc(file.id) + '" data-file-download-status="' + esc(file.id) + '" role="status" aria-live="polite" aria-atomic="true"></p>' +
    '</li>').join("") +
    '</ul>';
}

export function bindDatasetFileDownloads(root, files, lang = "ru", { onDownloaded } = {}) {
  if (!root?.addEventListener) return;
  const current = roots.get(root);
  if (current) {
    current.files = new Map((files || []).map(file => [file.id, file]));
    current.lang = lang; current.onDownloaded = onDownloaded; current.version++;
    return;
  }
  const state = { files: new Map((files || []).map(file => [file.id, file])), lang, onDownloaded, pending: new Set(), version: 0 };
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
      const blob = await downloadDatasetFile(file);
      if (root.isConnected === false || state.version !== version || !root.contains(button)) return;
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url; anchor.download = file.filename; anchor.hidden = true;
      document.body.append(anchor); anchor.click(); anchor.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      if (status) status.textContent = labels.started;
      try { Promise.resolve(state.onDownloaded?.(file)).catch(() => {}); } catch { /* Metrics never block a download. */ }
    } catch (error) {
      if (root.isConnected === false || state.version !== version || !root.contains(button)) return;
      const denied = ["42501", "file_unavailable"].includes(error?.code) || ["401", "403", "404"].includes(String(error?.statusCode || error?.status)) || /not found|permission|unauthorized/i.test(error?.message || "");
      if (denied) file.unavailable = true;
      if (status) status.textContent = denied ? labels.unavailable : labels.failed;
    } finally {
      state.pending.delete(file.id); button.disabled = Boolean(file.unavailable);
      if (root.contains(button)) button.textContent = buttonText(file, labels);
    }
  });
}
