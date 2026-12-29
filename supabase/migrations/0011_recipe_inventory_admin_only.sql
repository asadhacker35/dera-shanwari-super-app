-- Dera Shanwari recipe + inventory Admin-only (27 Dec 2026)
-- Sirf file hai, live chalana Zahid ki haan aur staging role test ke baghair nahi.
-- Backward compatible: naya table, purana data delete nahi, purani policy
-- is file se nahi toot ti jab tak ye migration chalayi na jaye.
--
-- Rule: recipe, inventory stock aur stock movement record sirf Admin
-- (owner/admin/super_admin). Counter/Waiter/Kitchen/Cashier/Manager ko
-- inventory ya sale record nahi. Order minus unique order ID se aik dafa,
-- cancel wapas bhi aik dafa: dono par unique rok neeche hai.

create table if not exists public.menu_recipes (
  menu_item_id text primary key,
  menu_item_name text not null,
  ingredients jsonb not null default '[]'::jsonb,
  version integer not null default 1,
  source text not null default 'manual',
  updated_by text,
  updated_at timestamptz not null default now()
);

create table if not exists public.recipe_stock_movements (
  id text primary key,
  inventory_item_id text not null,
  item_name text not null,
  movement_type text not null check (movement_type in ('opening','purchase','consumption','wastage','adjustment','return')),
  quantity_delta numeric not null,
  unit text,
  order_id text,
  marker text,
  actor_email text,
  created_at timestamptz not null default now()
);

-- Aik order ka recipe minus aik dafa, cancel wapas aik dafa.
create unique index if not exists recipe_stock_movements_order_marker_uidx
  on public.recipe_stock_movements (order_id, inventory_item_id, marker)
  where order_id is not null and marker is not null;

create index if not exists recipe_stock_movements_created_idx
  on public.recipe_stock_movements (created_at desc);

alter table public.menu_recipes enable row level security;
alter table public.recipe_stock_movements enable row level security;

-- Admin pehchan maujooda helper public.has_staff_role (migration 0002) par
-- hai, jis mein super_admin hamesha shamil hai. Sirf 'admin' role, manager
-- cashier counter waiter kitchen nahi.
drop policy if exists menu_recipes_admin_all on public.menu_recipes;
create policy menu_recipes_admin_all on public.menu_recipes
  for all
  using (public.has_staff_role(array['admin']))
  with check (public.has_staff_role(array['admin']));

drop policy if exists recipe_stock_movements_admin_all on public.recipe_stock_movements;
create policy recipe_stock_movements_admin_all on public.recipe_stock_movements
  for all
  using (public.has_staff_role(array['admin']))
  with check (public.has_staff_role(array['admin']));
