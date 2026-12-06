# Модули

Отдельный файл спецификации создаётся, когда модуль снова меняют. До этого контракт указан в таблице. Связанный раздел открывать, только если текущая задача касается этого модуля и своего файла спецификации ещё нет.

| Модуль | Код | Где контракт сейчас |
| --- | --- | --- |
| auth | `assets/js/api/auth.js`, `assets/js/pages/auth-account.js` | [регистрация](../architecture-supabase.md#регистрация-и-верификация-анкеты) |
| profiles | `assets/js/api/profiles.js` | [сущности](../architecture-supabase.md#значение-сущностей) |
| organizations | `assets/js/api/organizations.js`, `assets/js/pages/organization.js` | [организации](../architecture-supabase.md#этап-2-публичные-организации-и-масштаб-каталога) |
| datasets | `assets/js/api/datasets.js`, `assets/js/pages/cabinet.js` | [карточки](../architecture-supabase.md#собственные-карточки-статусы-и-публикация); тип продукта `product_type` — [ratings.md](ratings.md) |
| licenses | `assets/js/api/licenses.js` | [лицензии](../architecture-supabase.md#документы-и-условия-публикации) |
| catalog | `assets/js/pages/catalog.js` | [точки подключения](../architecture-supabase.md#техническая-структура-и-точки-подключения) |
| build | `tools/build_site.py`, `tools/public_data.py` | [сборка](../architecture-supabase.md#источники-импорт-и-сборка) |
| mcp | `mcp/` | [mcp/README.md](../../mcp/README.md) |
| ratings | `assets/js/api/ratings.js`, `assets/js/ui/account-ratings.js` | [ratings.md](ratings.md) |
| access | `assets/js/api/access.js`, `assets/js/pages/access-requests.js` | [access.md](access.md) |

Спецификация — до 60 строк: назначение, границы, файлы, что модуль не делает.
