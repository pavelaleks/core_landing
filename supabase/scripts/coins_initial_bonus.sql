-- One-off: coins for accounts and publications that existed before coins (task 001-refactor).
-- Run by hand in the Supabase SQL Editor after migration 20261205120000_scientist_cabinet.sql.
-- Safe to repeat: coin_transactions accepts one bonus per profile and one per product.
begin;
select count(*) filter (where public.coin_apply(user_id, 50, 'profile_bonus')) as profile_bonuses
from public.profiles;
select count(*) filter (where public.coin_apply(owner_id, 50, 'first_publication', id)) as publication_bonuses
from public.datasets
where owner_id is not null and publication_status = 'published';
commit;
