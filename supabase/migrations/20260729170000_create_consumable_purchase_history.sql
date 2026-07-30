-- A source line is the historical fact. It stays separate from the consumable's
-- current sourcing defaults so a later vendor or offer cannot rewrite it.
-- Shipment notices are valid source records even when they do not state a
-- price, and that missing price remains null.

create table public.consumable_purchase_history (
  purchase_history_id bigint generated always as identity primary key,
  consumable_id bigint not null
    references public.consumables (consumable_id) on delete restrict,
  vendor_id bigint references public.vendors (vendor_id) on delete set null,
  vendor_name_snapshot text,
  source_document_type text not null,
  source_document_number text not null,
  source_line_number text,
  document_date date not null,
  purchased_on date,
  received_on date,
  quantity numeric(14, 3) not null,
  purchase_uom text not null,
  stock_quantity_per_purchase_uom numeric(14, 3),
  stock_uom text,
  unit_price numeric(14, 4),
  line_subtotal numeric(14, 2),
  total_cost numeric(14, 2),
  currency_code text not null default 'USD',
  purchase_order text,
  vendor_item_code text,
  owner_staff_id bigint references public.staff (staff_id) on delete set null,
  funding_source text,
  source_url text,
  notes text,
  client_request_id uuid not null unique,
  request_fingerprint text not null,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  constraint consumable_purchase_history_source_type_check check (
    source_document_type in (
      'invoice',
      'receipt',
      'purchase_order',
      'shipment_notice',
      'manual'
    )
  ),
  constraint consumable_purchase_history_values_check check (
    quantity > 0
    and (stock_quantity_per_purchase_uom is null or stock_quantity_per_purchase_uom > 0)
    and ((stock_quantity_per_purchase_uom is null) = (stock_uom is null))
    and (unit_price is null or unit_price >= 0)
    and (line_subtotal is null or line_subtotal >= 0)
    and (total_cost is null or total_cost >= 0)
    and currency_code ~ '^[A-Z]{3}$'
    and (received_on is null or purchased_on is null or received_on >= purchased_on)
  ),
  constraint consumable_purchase_history_lengths_check check (
    char_length(btrim(source_document_number)) between 1 and 200
    and coalesce(char_length(source_line_number), 0) <= 100
    and char_length(btrim(purchase_uom)) between 1 and 50
    and coalesce(char_length(stock_uom), 0) <= 50
    and char_length(currency_code) = 3
    and coalesce(char_length(purchase_order), 0) <= 100
    and coalesce(char_length(vendor_name_snapshot), 0) <= 250
    and coalesce(char_length(vendor_item_code), 0) <= 200
    and coalesce(char_length(funding_source), 0) <= 200
    and coalesce(char_length(source_url), 0) <= 2048
    and coalesce(char_length(notes), 0) <= 2000
    and char_length(request_fingerprint) = 64
  ),
  constraint consumable_purchase_history_source_url_check check (
    source_url is null or source_url ~* '^https://[^[:space:]]+$'
  )
);

create index consumable_purchase_history_timeline_idx
  on public.consumable_purchase_history (
    consumable_id,
    document_date desc,
    purchase_history_id desc
  );
create index consumable_purchase_history_vendor_id_idx
  on public.consumable_purchase_history (vendor_id);
create index consumable_purchase_history_owner_staff_id_idx
  on public.consumable_purchase_history (owner_staff_id);

-- A stable source line prevents an import retry from silently duplicating the
-- same evidence. Separate documents still produce separate history rows.
create unique index consumable_purchase_history_source_line_idx
  on public.consumable_purchase_history (
    consumable_id,
    source_document_type,
    source_document_number,
    source_line_number
  )
  where source_line_number is not null;

alter table public.consumable_purchase_history enable row level security;

create policy "Authorized users read consumable purchase history"
on public.consumable_purchase_history for select
to authenticated
using ((select private.inventory_has_capability('financial.read')));

revoke all on public.consumable_purchase_history from public, anon, authenticated;
grant select on public.consumable_purchase_history to authenticated;
revoke all on sequence public.consumable_purchase_history_purchase_history_id_seq
  from public, anon, authenticated;

alter table public.inventory_change_log
  drop constraint if exists inventory_change_log_entity_type_check;
alter table public.inventory_change_log
  add constraint inventory_change_log_entity_type_check check (
    entity_type in (
      'equipment',
      'accessory',
      'consumable',
      'equipment_service_record',
      'consumable_purchase'
    )
  );

create view public.inventory_consumable_purchases_v1
with (security_invoker = true) as
select
  p.purchase_history_id,
  p.consumable_id,
  p.vendor_id,
  coalesce(p.vendor_name_snapshot, vendor.name) as vendor_name,
  p.source_document_type,
  p.source_document_number,
  p.source_line_number,
  p.document_date,
  p.purchased_on,
  p.received_on,
  p.quantity,
  p.purchase_uom,
  p.stock_quantity_per_purchase_uom,
  p.stock_uom,
  p.unit_price,
  p.line_subtotal,
  p.total_cost,
  p.currency_code,
  p.purchase_order,
  p.vendor_item_code,
  p.owner_staff_id,
  owner.name as owner_name,
  p.funding_source,
  p.source_url,
  p.notes,
  private.profile_display_name(p.created_by) as created_by_name,
  p.created_at
from public.consumable_purchase_history p
left join public.vendors vendor on vendor.vendor_id = p.vendor_id
left join public.staff owner on owner.staff_id = p.owner_staff_id;

revoke all on public.inventory_consumable_purchases_v1 from public, anon;
grant select on public.inventory_consumable_purchases_v1 to authenticated;

create or replace function private.consumable_purchase_json(
  p_purchase_history_id bigint
)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select to_jsonb(p)
  from public.inventory_consumable_purchases_v1 p
  where p.purchase_history_id = p_purchase_history_id;
$$;

revoke all on function private.consumable_purchase_json(bigint)
  from public, anon, authenticated;

create or replace function public.save_consumable_purchase_v1(
  p_consumable_id bigint,
  p_client_request_id uuid,
  p_record jsonb
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  purchase_input public.consumable_purchase_history%rowtype;
  existing public.consumable_purchase_history%rowtype;
  saved public.consumable_purchase_history%rowtype;
  actor uuid;
  normalized_record jsonb;
  request_fingerprint text;
begin
  actor := (select auth.uid());

  if actor is null then
    raise exception 'Authentication required' using errcode = '28000';
  end if;

  if not private.inventory_has_capability('inventory.write')
     or not private.inventory_has_capability('financial.read') then
    raise exception 'Editor financial access required' using errcode = '42501';
  end if;

  if p_client_request_id is null then
    raise exception 'Client request id is required' using errcode = '22023';
  end if;

  perform private.assert_inventory_patch(
    p_record,
    array[
      'vendor_id', 'vendor_name_snapshot', 'source_document_type',
      'source_document_number',
      'source_line_number', 'document_date', 'purchased_on', 'received_on',
      'quantity', 'purchase_uom', 'stock_quantity_per_purchase_uom',
      'stock_uom', 'unit_price', 'line_subtotal', 'total_cost',
      'currency_code', 'purchase_order', 'vendor_item_code', 'owner_staff_id',
      'funding_source', 'source_url', 'notes'
    ],
    'consumable purchase source record'
  );

  if not exists (
    select 1
    from public.consumables c
    where c.consumable_id = p_consumable_id
      and c.archived_at is null
  ) then
    raise exception 'Consumable record not found' using errcode = 'P0002';
  end if;

  if not (p_record ? 'source_document_type')
     or not (p_record ? 'source_document_number')
     or not (p_record ? 'document_date')
     or not (p_record ? 'quantity')
     or not (p_record ? 'purchase_uom')
     or not (p_record ? 'currency_code') then
    raise exception
      'Source type, document number, document date, quantity, unit, and currency are required'
      using errcode = '22023';
  end if;

  purchase_input := jsonb_populate_record(
    null::public.consumable_purchase_history,
    p_record
  );
  purchase_input.source_document_type :=
    nullif(btrim(purchase_input.source_document_type), '');
  purchase_input.vendor_name_snapshot :=
    nullif(btrim(purchase_input.vendor_name_snapshot), '');
  purchase_input.source_document_number :=
    nullif(btrim(purchase_input.source_document_number), '');
  purchase_input.source_line_number :=
    nullif(btrim(purchase_input.source_line_number), '');
  purchase_input.purchase_uom := nullif(btrim(purchase_input.purchase_uom), '');
  purchase_input.stock_uom := nullif(btrim(purchase_input.stock_uom), '');
  purchase_input.currency_code :=
    upper(nullif(btrim(purchase_input.currency_code), ''));
  purchase_input.purchase_order := nullif(btrim(purchase_input.purchase_order), '');
  purchase_input.vendor_item_code :=
    nullif(btrim(purchase_input.vendor_item_code), '');
  purchase_input.funding_source :=
    nullif(btrim(purchase_input.funding_source), '');
  purchase_input.source_url := nullif(btrim(purchase_input.source_url), '');
  purchase_input.notes := nullif(btrim(purchase_input.notes), '');

  if purchase_input.source_document_type is null
     or purchase_input.source_document_number is null
     or purchase_input.document_date is null
     or purchase_input.quantity is null
     or purchase_input.purchase_uom is null
     or purchase_input.currency_code is null then
    raise exception
      'Source type, document number, document date, quantity, unit, and currency are required'
      using errcode = '22023';
  end if;

  if purchase_input.source_document_type not in (
    'invoice',
    'receipt',
    'purchase_order',
    'shipment_notice',
    'manual'
  ) then
    raise exception 'Source type is invalid' using errcode = '22023';
  end if;

  if purchase_input.quantity <= 0 then
    raise exception 'Purchased quantity must be greater than zero'
      using errcode = '22023';
  end if;

  if purchase_input.stock_quantity_per_purchase_uom is not null
     and purchase_input.stock_quantity_per_purchase_uom <= 0 then
    raise exception 'Stock quantity per purchase unit must be greater than zero'
      using errcode = '22023';
  end if;

  if (
    (purchase_input.stock_quantity_per_purchase_uom is null)
    <> (purchase_input.stock_uom is null)
  ) then
    raise exception 'Stock quantity and stock unit must be provided together'
      using errcode = '22023';
  end if;

  if coalesce(purchase_input.unit_price, 0) < 0
     or coalesce(purchase_input.line_subtotal, 0) < 0
     or coalesce(purchase_input.total_cost, 0) < 0 then
    raise exception 'Purchase costs cannot be negative'
      using errcode = '22023';
  end if;

  if purchase_input.currency_code !~ '^[A-Z]{3}$' then
    raise exception 'Currency must be a three-letter code'
      using errcode = '22023';
  end if;

  if purchase_input.document_date > current_date
     or purchase_input.purchased_on > current_date
     or purchase_input.received_on > current_date then
    raise exception 'Purchase source dates cannot be in the future'
      using errcode = '22023';
  end if;

  if purchase_input.received_on is not null
     and purchase_input.purchased_on is not null
     and purchase_input.received_on < purchase_input.purchased_on then
    raise exception 'Received date cannot be before the purchase date'
      using errcode = '22023';
  end if;

  if purchase_input.source_url is not null
     and purchase_input.source_url !~* '^https://[^[:space:]]+$' then
    raise exception 'Source URL must use https' using errcode = '22023';
  end if;

  if purchase_input.vendor_id is not null and not exists (
    select 1 from public.vendors v where v.vendor_id = purchase_input.vendor_id
  ) then
    raise exception 'Unknown vendor' using errcode = '22023';
  end if;

  if purchase_input.vendor_id is not null
     and purchase_input.vendor_name_snapshot is null then
    select v.name into purchase_input.vendor_name_snapshot
    from public.vendors v
    where v.vendor_id = purchase_input.vendor_id;
  end if;

  if purchase_input.owner_staff_id is not null and not exists (
    select 1 from public.staff s where s.staff_id = purchase_input.owner_staff_id
  ) then
    raise exception 'Unknown purchase owner' using errcode = '22023';
  end if;

  normalized_record := jsonb_strip_nulls(jsonb_build_object(
    'vendor_id', purchase_input.vendor_id,
    'vendor_name_snapshot', purchase_input.vendor_name_snapshot,
    'source_document_type', purchase_input.source_document_type,
    'source_document_number', purchase_input.source_document_number,
    'source_line_number', purchase_input.source_line_number,
    'document_date', purchase_input.document_date,
    'purchased_on', purchase_input.purchased_on,
    'received_on', purchase_input.received_on,
    'quantity', purchase_input.quantity,
    'purchase_uom', purchase_input.purchase_uom,
    'stock_quantity_per_purchase_uom',
      purchase_input.stock_quantity_per_purchase_uom,
    'stock_uom', purchase_input.stock_uom,
    'unit_price', purchase_input.unit_price,
    'line_subtotal', purchase_input.line_subtotal,
    'total_cost', purchase_input.total_cost,
    'currency_code', purchase_input.currency_code,
    'purchase_order', purchase_input.purchase_order,
    'vendor_item_code', purchase_input.vendor_item_code,
    'owner_staff_id', purchase_input.owner_staff_id,
    'funding_source', purchase_input.funding_source,
    'source_url', purchase_input.source_url,
    'notes', purchase_input.notes
  ));
  request_fingerprint := encode(
    extensions.digest(
      convert_to(normalized_record::text, 'UTF8'),
      'sha256'
    ),
    'hex'
  );

  select * into existing
  from public.consumable_purchase_history p
  where p.client_request_id = p_client_request_id;

  if found then
    if existing.consumable_id <> p_consumable_id
       or existing.created_by is distinct from actor
       or existing.request_fingerprint <> request_fingerprint then
      raise exception 'Request id already used for a different source record'
        using errcode = 'PT409';
    end if;
    return private.consumable_purchase_json(existing.purchase_history_id);
  end if;

  insert into public.consumable_purchase_history (
    consumable_id,
    vendor_id,
    vendor_name_snapshot,
    source_document_type,
    source_document_number,
    source_line_number,
    document_date,
    purchased_on,
    received_on,
    quantity,
    purchase_uom,
    stock_quantity_per_purchase_uom,
    stock_uom,
    unit_price,
    line_subtotal,
    total_cost,
    currency_code,
    purchase_order,
    vendor_item_code,
    owner_staff_id,
    funding_source,
    source_url,
    notes,
    client_request_id,
    request_fingerprint,
    created_by
  ) values (
    p_consumable_id,
    purchase_input.vendor_id,
    purchase_input.vendor_name_snapshot,
    purchase_input.source_document_type,
    purchase_input.source_document_number,
    purchase_input.source_line_number,
    purchase_input.document_date,
    purchase_input.purchased_on,
    purchase_input.received_on,
    purchase_input.quantity,
    purchase_input.purchase_uom,
    purchase_input.stock_quantity_per_purchase_uom,
    purchase_input.stock_uom,
    purchase_input.unit_price,
    purchase_input.line_subtotal,
    purchase_input.total_cost,
    purchase_input.currency_code,
    purchase_input.purchase_order,
    purchase_input.vendor_item_code,
    purchase_input.owner_staff_id,
    purchase_input.funding_source,
    purchase_input.source_url,
    purchase_input.notes,
    p_client_request_id,
    request_fingerprint,
    actor
  )
  on conflict do nothing
  returning * into saved;

  if saved.purchase_history_id is null then
    select * into existing
    from public.consumable_purchase_history p
    where p.client_request_id = p_client_request_id;

    if found then
      if existing.consumable_id <> p_consumable_id
         or existing.created_by is distinct from actor
         or existing.request_fingerprint <> request_fingerprint then
        raise exception 'Request id already used for a different source record'
          using errcode = 'PT409';
      end if;
      return private.consumable_purchase_json(existing.purchase_history_id);
    end if;

    raise exception 'This document line has already been recorded'
      using errcode = 'PT409';
  end if;

  insert into public.inventory_change_log (
    entity_type, entity_id, action, changed_by, before_record, after_record
  ) values (
    'consumable_purchase',
    saved.purchase_history_id,
    'create',
    actor,
    null,
    private.consumable_purchase_json(saved.purchase_history_id)
  );

  return private.consumable_purchase_json(saved.purchase_history_id);
end;
$$;

revoke all on function public.save_consumable_purchase_v1(bigint, uuid, jsonb)
  from public, anon;
grant execute on function public.save_consumable_purchase_v1(bigint, uuid, jsonb)
  to authenticated;

create or replace function public.get_consumable_purchase_history_v1(
  p_consumable_id bigint,
  p_before_date date default null,
  p_before_id bigint default null,
  p_limit integer default 25
)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  page_size integer;
  records jsonb;
begin
  if (select auth.uid()) is null then
    raise exception 'Authentication required' using errcode = '28000';
  end if;

  if not private.inventory_has_capability('financial.read') then
    raise exception 'Financial access required' using errcode = '42501';
  end if;

  page_size := least(greatest(coalesce(p_limit, 25), 1), 100);

  select coalesce(jsonb_agg(to_jsonb(page)), '[]'::jsonb)
  into records
  from (
    select p.*
    from public.inventory_consumable_purchases_v1 p
    where p.consumable_id = p_consumable_id
      and (
        p_before_date is null
        or p_before_id is null
        or (p.document_date, p.purchase_history_id) < (p_before_date, p_before_id)
      )
    order by p.document_date desc, p.purchase_history_id desc
    limit page_size
  ) page;

  return jsonb_build_object(
    'records', records,
    'purchase_count', (
      select count(*)
      from public.inventory_consumable_purchases_v1 p
      where p.consumable_id = p_consumable_id
    ),
    'next_cursor', case
      when jsonb_array_length(records) < page_size then null
      else jsonb_build_object(
        'before_date',
        records -> (jsonb_array_length(records) - 1) ->> 'document_date',
        'before_id',
        (
          records -> (jsonb_array_length(records) - 1)
          ->> 'purchase_history_id'
        )::bigint
      )
    end
  );
end;
$$;

revoke all on function public.get_consumable_purchase_history_v1(
  bigint, date, bigint, integer
) from public, anon;
grant execute on function public.get_consumable_purchase_history_v1(
  bigint, date, bigint, integer
) to authenticated;
