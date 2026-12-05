import { likeCount, toggleLike, hasMyLike } from "../api/ratings.js";
import { nf } from "./format.js";

/* Like control on a published product card. Guests go to sign-in; the owner sees the count only. */
export function likeLabels(lang) {
  const tr = (en, ru, uz) => lang === "en" ? en : lang === "uz" ? uz : ru;
  return {
    like: tr("Like", "Нравится", "Yoqdi"),
    liked: tr("You like this", "Вам нравится", "Sizga yoqdi"),
    own: tr("Likes of your product", "Лайки вашего продукта", "Mahsulotingizga bosilgan layklar"),
    guest: tr("Sign in to like", "Войдите, чтобы поставить лайк", "Layk bosish uchun kiring"),
    failed: tr("Could not save the like. Try again.", "Не удалось сохранить лайк. Попробуйте ещё раз.", "Laykni saqlab boʻlmadi. Qayta urinib koʻring."),
  };
}

export function likeButtonHtml({ liked, count, owner }, lang) {
  const labels = likeLabels(lang);
  const title = owner ? labels.own : liked ? labels.liked : labels.like;
  return '<button type="button" class="like-button" data-like aria-pressed="' + Boolean(liked) + '"' + (owner ? ' disabled' : '') +
    ' title="' + title + '" aria-label="' + title + ' · ' + nf(count) + '"><span aria-hidden="true">' + (liked ? "♥" : "♡") + '</span> ' + nf(count) + '</button>';
}

export async function mountLike(slot, { id, store, owner, lang }) {
  if (!slot) return;
  const labels = likeLabels(lang);
  let state;
  try {
    const user = store.load().user;
    const [count, liked] = await Promise.all([likeCount(id), user && !owner ? hasMyLike(id) : false]);
    state = { count, liked, owner };
  } catch { slot.remove(); return; }
  if (!slot.isConnected) return;
  const draw = () => { slot.innerHTML = likeButtonHtml(state, lang); bind(); };
  function bind() {
    const button = slot.querySelector("[data-like]");
    button.onclick = async () => {
      if (!store.load().user) { location.href = store.cabinetUrl("#login"); return; }
      button.disabled = true;
      try {
        state.liked = await toggleLike(id);
        state.count = await likeCount(id);
        draw();
      } catch {
        button.disabled = false;
        button.title = labels.failed;
      }
    };
    if (!store.load().user && !owner) button.title = labels.guest;
  }
  draw();
}
