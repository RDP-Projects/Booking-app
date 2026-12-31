-- Old samples: what the team wrote on the Shopify timeline, matched to product codes. Run once, after file 6.
-- This also holds everything of file 7, so file 7 is not needed.
begin;

-- 1. The comments, as written in Shopify
create table if not exists public.order_comments (
  id text primary key, shopify_order_id text not null, order_no text not null, author text, message text not null,
  edited boolean not null default false, commented_at timestamptz not null, saved_at timestamptz not null default now()
);
create index if not exists order_comments_order_no on public.order_comments (order_no);
create index if not exists order_comments_order_id on public.order_comments (shopify_order_id);

create or replace function public.save_comments(p_orders text[], p_comments jsonb)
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

-- 2. A mobile number is never saved here, only a code made from it. The key for the code is kept encrypted in Supabase Vault.
do $$ begin
  if not exists (select 1 from vault.secrets where name = 'phone_code_key') then
    perform vault.create_secret(replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''), 'phone_code_key', 'Makes the codes for mobile numbers. Never delete this.');
  end if;
end $$;
create or replace function public.phone_code(p_phone text) returns text language plpgsql stable security definer set search_path = '' as $$
declare d text := regexp_replace(coalesce(p_phone, ''), '[^0-9]', '', 'g'); k text;
begin
  if length(d) < 10 then return null; end if;
  select decrypted_secret into k from vault.decrypted_secrets where name = 'phone_code_key';
  if k is null then raise exception 'phone_code_key is missing in Vault'; end if;
  return left(encode(sha256(convert_to(k || ':' || right(d, 10) || ':' || k, 'UTF8')), 'hex'), 32);
end $$;

-- 3. One row for each order that has a comment: the samples given and the courier named
create table public.sample_history (
  shopify_order_id text primary key,
  order_no   text not null,
  phone_code text,
  ordered_on date not null,
  samples    text[] not null default '{}',     -- first 5 letters of the SKU, such as SNBNK
  courier    text
);
create index sample_history_phone on public.sample_history (phone_code, ordered_on desc);

-- 4. The products of the SKU master (first 5 letters of the SKU), and the short names the team uses for them
create table public.products (code text primary key check (code ~ '^[A-Z]{5}$'), name text not null);
create table public.short_names (
  short text primary key,                      -- as the app compares it
  label text not null,                         -- as the team wrote it
  code  text references public.products(code)  -- empty: this is not a sample
);
insert into public.products (code, name) values
  ('CBARS', 'Ariselu Special Combo'),
  ('CBASC', 'Assorted Chikki Box'),
  ('CBBAH', 'Bahubali Mega Combo Pack – 55+ Best Sellers'),
  ('CBBGF', 'Best Gifting Combo'),
  ('CBCLB', 'Celebrations Box'),
  ('CBDBS', 'Diwali Best Sellers Combo'),
  ('CBDCH', 'Diwali Celebration Hamper'),
  ('CBDGH', 'Diwali Gift Box Hamper'),
  ('CBDLB', 'Diwali Laddu Box (Assorted)'),
  ('CBDOS', 'Dosa Podis Combo - 6 Types of Podis'),
  ('CBDPB', 'Diwali Paper Bag Hamper'),
  ('CBDSC', 'Diwali Special Combo'),
  ('CBFDG', 'Fathers Day Gift Box'),
  ('CBFSC', 'Festive Spl Combo - 26 Best Sellers'),
  ('CBGFO', 'Ganesha Festival Combo Offer'),
  ('CBGLP', 'Grandeur Legacy – Premium Heritage Hamper'),
  ('CBGRK', 'The Grand Rakhi Hamper'),
  ('CBHPD', 'Healthiest podis combo - 5 types of podis'),
  ('CBIDL', 'Idli Podis Combo - 3 Types of Podis'),
  ('CBMMC', 'Meals in minutes - Curated for Bachelors/ working professionals'),
  ('CBMMN', 'Mango Mania - 3 Types of Mango Pickles (200g Each)'),
  ('CBMMW', 'Mango Mania without Garlic version - 3 Types of Mango Pickles (200g Each)'),
  ('CBMTP', 'Ramadevi Foods Must-Try Pickles - 3 Types of Pickles'),
  ('CBNBS', 'Nutri Bliss – Sweets & Dry Fruits Hamper'),
  ('CBPKL', 'Pickles love'),
  ('CBPLB', 'Podi Lovers Box - 16 Types of Podis (100g Each)'),
  ('CBPPC', 'Pickles and Podis Combo to USA'),
  ('CBRFC', 'Royal Feast – Celebration Hamper'),
  ('CBRGH', 'Rakhi Gift Hamper'),
  ('CBRKG', 'Rakhi Gifting Box'),
  ('CBRKH', 'Rakhi Hamper'),
  ('CBRMF', 'Ramadevi Foods (RDP) in a box'),
  ('CBRSH', 'Rakhi Special Hamper'),
  ('CBSCB', 'Snacks combo pack - 11 or 22 types of snacks - 100gm each'),
  ('CBSHF', 'Sweet Harmony – Festive Mithai Box'),
  ('CBTTR', 'Tradition Treasure – Authentic Andhra Festive Pack'),
  ('FRJTB', 'Free Jute Bag'),
  ('FRPDS', 'Free Best Selling Podi Sample'),
  ('FRPKS', 'Free Pickle Sample'),
  ('FRSMG', 'FREE Summer Goodies'),
  ('FRSNS', 'Free Best Selling Snack'),
  ('FRSVG', 'Surprise Valentine Gift worth 99/-'),
  ('FRSWB', 'Sweets Box'),
  ('FRSWS', 'Free Best Selling Sweet'),
  ('FYMJG', 'Majjiga Merapakayalu / Curd Chillies'),
  ('FYSBV', 'Sabbiyam vadiyalu / Sabudana fryums'),
  ('HBCHN', 'Chintaku / Dried Tamarind leaves'),
  ('IMRUP', 'Rice Upma - Instant Upma mix - Ready in 5 min'),
  ('OLCOC', 'Wood Pressed Coconut Oil'),
  ('OLGRN', 'Wood Pressed Groundnut Oil'),
  ('OLSES', 'Wood Pressed Sesame Oil'),
  ('PDBLP', 'Black pepper powder'),
  ('PDBTG', 'Bitter gourd spicy powder/ karela powder'),
  ('PDCGP', 'Coconut & garlic spicy powder (Kobbera karam)'),
  ('PDCHL', 'Spicy Chitlam podi (Mixed gram spicy powder)'),
  ('PDCHN', 'Chintaku podi (chinta chiguru podi or Tamarind leaves powder)'),
  ('PDCLP', 'Curry Leaves Powder / Karivepaku Podi'),
  ('PDDHN', 'Dhaniya powder/ Coriander seeds powder'),
  ('PDDRL', 'Drumstick leaves Spicy Podi | Moringa Powder | Munagaku karam'),
  ('PDFLS', 'Flax seed spicy podi/ Avisaginjala karam'),
  ('PDGRN', 'Groundnut Spicy Powder / Chenikaya / Shenga podi'),
  ('PDIDP', 'Idli & Dosa Powder/ Milagai podi'),
  ('PDKND', 'Kandi Podi/ Redgram Karam Powder'),
  ('PDMOR', 'Plain Drumstick / Moringa Leaves Powder'),
  ('PDNLK', 'Nalla karam'),
  ('PDNVV', 'Nuvvula Podi/ Sesame Spicy Powder/Ellu Podi'),
  ('PDPCH', 'Podi chutney'),
  ('PDPTN', 'Putna spicy powder/ Pappula podi ( Paruppu podi )'),
  ('PDRAS', 'Rasam Powder'),
  ('PDSAM', 'Sambar Powder'),
  ('PDSRG', 'Sprouted Ragi malt powder'),
  ('PDTRM', 'Homemade Turmeric Powder'),
  ('PDVLK', 'Velluli Karam (Very Very Spicy Garlic Powder)'),
  ('PDVNG', 'Vangibath powder'),
  ('PKAML', 'Amla Pickle'),
  ('PKAVK', 'Mango Avakaya'),
  ('PKBTG', 'Bitter gourd pickle/ karela pickle'),
  ('PKCTM', 'Cut Mango / Aam ka Achar'),
  ('PKGIN', 'Ginger Pickle'),
  ('PKGON', 'Gongura Pickle'),
  ('PKGRL', 'Garlic Pickle'),
  ('PKLMN', 'Lemon Pickle'),
  ('PKLRP', 'Lemon Rice Paste ~ Granny''s innovative Instant rice mix'),
  ('PKPLP', 'Pulihora Paste ~ Tamarind Rice Paste'),
  ('PKRCH', 'Red Chilli Pickle'),
  ('PKTAM', 'Tamarind Pickle'),
  ('PKTMT', 'Tomato Pickle'),
  ('PKTUR', 'Mango Turumu / Grated Mango pickle'),
  ('SNATK', 'Atukulu mixture (Poha chivda namkeen)'),
  ('SNBNK', 'Boondi khara'),
  ('SNBTC', 'Beetroot Chekkalu'),
  ('SNBTM', 'Beetroot Murukulu'),
  ('SNCFM', 'Cornflakes-Mixture'),
  ('SNCFX', 'Corn-Flakes-Mixture'),
  ('SNCHK', 'Chakralu / Madugulu / Chakli'),
  ('SNCHV', 'Chekkalu Combo – 4 Varieties'),
  ('SNCRG', 'Crispy ring murukku/ Chegodilu'),
  ('SNDLC', 'Delhi chips'),
  ('SNDRT', 'Dry Tappilentu/Onion Nipattu'),
  ('SNFGM', 'Finger Millet Murukku/ Ragi Murukku'),
  ('SNFNC', 'Finger chips'),
  ('SNFXM', 'Foxtail Millet Murukku/ Korra Murukku'),
  ('SNGMV', 'Raw Gummadi Vadiyalu / Pumpkin Fryums'),
  ('SNJNT', 'Janthikalu'),
  ('SNKRL', 'Karela / Pavakkai Chips'),
  ('SNKRM', 'Karam / Hot Gavvalu (Spicy shells)'),
  ('SNMCN', 'Masala Cashew Nuts'),
  ('SNMJP', 'Masala Jowar Puff / Masala Pelalu'),
  ('SNMLT', 'Multigrain Tappilentu / Nipattu'),
  ('SNMRK', 'Murukku'),
  ('SNMSB', 'Masala Bhel / Churmuri Bhel'),
  ('SNMSM', 'Masala Makhana / Lotus Seeds'),
  ('SNPLC', 'Palak Chekkalu'),
  ('SNPLK', 'Palakayalu/ Tangy Crispy Balls'),
  ('SNPPM', 'Pepper Murukku'),
  ('SNRBM', 'Ribbon-Murukku'),
  ('SNRGC', 'Ragi / Finger Millet Chekkalu'),
  ('SNRGV', 'Regi Vadiyalu / Elantha Vadai / Jujube Vada'),
  ('SNSGP', 'Saggubiyyam Pabella/Chekkalu'),
  ('SNSNG', 'Senigaballu/Roasted Masala Channa'),
  ('SNSNK', 'Sanna khara (Bhujia)'),
  ('SNTSM', 'Tangy Sago Murukku'),
  ('SNVDY', 'Vadiyalu/Fryums'),
  ('SNVMK', 'Vom khara (Aijwain khara)'),
  ('SPHRG', 'Horse Gram Powder/Ulavala Karam Podi/Kulthi Dal Podi'),
  ('SPKRK', 'Koora Karam / Curry Spice Powder'),
  ('SWAVS', 'Avisaginjala/Flaxseed Laddu'),
  ('SWBLG', 'Bellam gavvalu (jaggery dipped shells)'),
  ('SWBNC', 'Boondi Chikki'),
  ('SWBNL', 'Boondi laddu'),
  ('SWBSC', 'Black Sesame Chikki'),
  ('SWBSL', 'Black Sesame laddu'),
  ('SWBSN', 'Besan-Laddu'),
  ('SWCNC', 'Cashew nut chikki'),
  ('SWCSM', 'Cashew Mysorepak'),
  ('SWDFC', 'Dry Fruit Chikki'),
  ('SWDFL', 'Dry fruit laddu'),
  ('SWGHA', 'Ghee Ariselu / Adhirasam / Kajjaya'),
  ('SWGHM', 'Ghee Mysorepak'),
  ('SWGSA', 'Gasala Attarasalu/ Poppy Seeds Adhirasam'),
  ('SWJDP', 'Jaggery Dipped Peanut / Shengdana Laddu'),
  ('SWJNL', 'Jonna/Jowar Laddu'),
  ('SWKJK', 'Kajjikayalu / Karjikai / Gujiya'),
  ('SWKVK', 'Kova Kajjikaya / Chandrakala'),
  ('SWLDD', 'Laddu box'),
  ('SWMLL', 'Malai Laddu'),
  ('SWMLM', 'Milk Mysorepak'),
  ('SWMYP', 'mysore-Pak'),
  ('SWMYS', 'Mysorepak'),
  ('SWPJL', 'Popped jowar laddu - Jonna Pelala muddalu'),
  ('SWPNC', 'Peanut Chikki'),
  ('SWPSC', 'Pumpkin seeds chikki'),
  ('SWPSL', 'Pesara Laddu/ Moong dal laddu'),
  ('SWPTH', 'Pootharekulu'),
  ('SWRGL', 'Ragi laddu/ Finger millet laddu'),
  ('SWSSA', 'Sesame Ariselu / Adhirasam / Kajjaya / Anarsa'),
  ('SWSUN', 'Sunnundalu/ Urad dal Laddu'),
  ('SWWSL', 'White Sesame / Til ke laddu');

create or replace function public.save_old_orders(p_orders jsonb, p_comments jsonb)
returns integer language plpgsql security definer set search_path = '' as $$
begin
  insert into public.sample_history (shopify_order_id, order_no, phone_code, ordered_on)
    select x->>'id', x->>'no', public.phone_code(x->>'phone'), (x->>'on')::date from jsonb_array_elements(p_orders) x
  on conflict (shopify_order_id) do update set order_no = excluded.order_no, phone_code = coalesce(excluded.phone_code, public.sample_history.phone_code), ordered_on = excluded.ordered_on;
  return public.save_comments(array(select x->>'id' from jsonb_array_elements(p_orders) x), p_comments);
end $$;
create or replace function public.save_old_samples(p jsonb)
returns integer language plpgsql security definer set search_path = '' as $$
declare n integer;
begin
  update public.sample_history h set samples = array(select jsonb_array_elements_text(x->'samples')), courier = nullif(x->>'courier', '')
    from jsonb_array_elements(p) x where h.shopify_order_id = x->>'id';
  get diagnostics n = row_count;
  return n;
end $$;

-- 5. Only the app's server reads and writes these
alter table public.order_comments enable row level security;
alter table public.sample_history enable row level security;
alter table public.products enable row level security;
alter table public.short_names enable row level security;
revoke all on public.order_comments, public.sample_history, public.products, public.short_names from anon, authenticated;
grant all on public.order_comments, public.sample_history, public.products, public.short_names to service_role;
revoke all on function public.save_comments(text[], jsonb), public.phone_code(text), public.save_old_orders(jsonb, jsonb), public.save_old_samples(jsonb) from public, anon, authenticated;
grant execute on function public.save_comments(text[], jsonb), public.phone_code(text), public.save_old_orders(jsonb, jsonb), public.save_old_samples(jsonb) to service_role;
commit;
