// Кнопка «Скачать Hisobot ilova»: cab_export() → шаблон министерства → xlsx в браузере.
import { rpc } from './api.js';
import { toast, download, busy } from './ui.js';
import { buildHisobot, fileName } from './xlsx/hisobot.js';

let template = null;
async function getTemplate() {
  if (!template) {
    const r = await fetch(new URL('../assets/template_hisobot_ilova_2025.xlsx', import.meta.url));
    if (!r.ok) throw new Error('Не загрузился шаблон министерства');
    template = await r.arrayBuffer();
  }
  return template.slice(0);
}

export async function downloadHisobot(unit, year, { detail = false } = {}) {
  toast('Собираю формы 1–18…');
  try {
    const [data, tpl] = await busy(Promise.all([rpc('cab_export', { p_unit: unit, p_year: year }), getTemplate()]));
    const { bytes } = await buildHisobot(tpl, data, { detail });
    download(bytes, fileName(data, detail), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    const miss = (data.missing || []).length;
    toast(miss ? `Файл готов. Не введено показателей: ${miss} — ячейки отмечены жёлтым` : 'Файл готов', 'good');
  } catch (e) {
    toast(e.message, 'bad');
  }
}
