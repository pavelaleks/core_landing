-- INSERT ... RETURNING must read the row before a STABLE helper's snapshot can see it.
-- Keep the owner's read predicate row-local; recipient access still checks stored state.
alter policy dataset_files_read on public.dataset_files to anon, authenticated
  using ((owner_id = (select auth.uid()) and core_files.owns_dataset(dataset_id))
    or core_files.can_read_file(id));
grant execute on function core_files.owns_dataset(text) to anon;
