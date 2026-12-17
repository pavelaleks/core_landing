-- Scientist interests for the cabinet's "For you" block (stage 1 of the research workspace).
-- null = the scientist has not edited them: the cabinet shows topics from OpenAlex instead.
-- An array = the scientist's own list (topics kept, removed or typed in), remembered as is.
alter table public.scientist_profiles
  add column if not exists interests text[]
    check (interests is null or (
      cardinality(interests) <= 20
      and array_position(interests, null) is null
      and length(array_to_string(interests, '')) <= 1200
    ));
comment on column public.scientist_profiles.interests is
  'Research interests the scientist chose (at most 20 short labels). null: not edited, OpenAlex topics are shown.';
