-- 012+: the scientist's own Scopus Author ID (optional; found by ORCID otherwise).
-- Scopus data itself is not stored: the function fetches it for the signed-in scientist and keeps a 24-hour cache.
-- public_profile() lists its columns explicitly, so nothing from Scopus reaches the public page.
alter table public.scientist_profiles
  add column scopus_author_id text check (scopus_author_id is null or scopus_author_id ~ '^\d{6,14}$');
comment on column public.scientist_profiles.scopus_author_id is 'Scopus Author ID the scientist entered; used only to show them their own Scopus metrics.';
