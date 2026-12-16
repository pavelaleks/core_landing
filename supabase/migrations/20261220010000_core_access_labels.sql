-- Task 011: CORE's own sets are not sold. Their public part is a sample; the rest is by request.
-- Only the access label changes; no rows are deleted.
update public.datasets
set access_type = 'request'
where id in ('CORE-DS-0001', 'CORE-DS-0002', 'CORE-DS-0003', 'regions')
  and access_type = 'buy';
