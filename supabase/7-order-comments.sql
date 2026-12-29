-- Comments that your team writes on the Timeline of an order in Shopify. Run once, after file 6.
begin;
create table public.order_comments (
  id               text primary key,          -- the comment's ID in Shopify, so it is never saved twice
  shopify_order_id text not null,
  order_no         text not null,
  author           text,                      -- empty when Shopify does not share staff names with the app
  message          text not null,
  edited           boolean not null default false,
  commented_at     timestamptz not null,      -- when it was written in Shopify
  saved_at         timestamptz not null default now()
);
create index order_comments_order_no on public.order_comments (order_no);
create index order_comments_order_id on public.order_comments (shopify_order_id);

alter table public.order_comments enable row level security;
revoke all on public.order_comments from anon, authenticated;   -- only the app's server reads and writes this
grant all on public.order_comments to service_role;

-- Makes the saved comments of these orders the same as in Shopify: new ones are added, edited ones changed, deleted ones removed.
create function public.save_comments(p_orders text[], p_comments jsonb)
returns integer language plpgsql security definer set search_path = '' as $$
declare n integer;
begin
  delete from public.order_comments
    where shopify_order_id = any (p_orders) and id not in (select x->>'id' from jsonb_array_elements(p_comments) x);
  insert into public.order_comments (id, shopify_order_id, order_no, author, message, edited, commented_at)
    select x->>'id', x->>'order_id', x->>'no', nullif(x->>'author', ''), x->>'message', (x->>'edited')::boolean, (x->>'at')::timestamptz
    from jsonb_array_elements(p_comments) x
  on conflict (id) do update set order_no = excluded.order_no, author = coalesce(excluded.author, public.order_comments.author),
    message = excluded.message, edited = excluded.edited, saved_at = now();
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.save_comments(text[], jsonb) from public, anon, authenticated;
grant execute on function public.save_comments(text[], jsonb) to service_role;
commit;
