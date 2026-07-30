alter table public.consumable_purchase_history
  add column updated_by uuid references public.profiles (id) on delete set null,
  add column updated_at timestamptz not null default now();

update public.consumable_purchase_history
set updated_by = created_by;

create trigger consumable_purchase_history_set_updated_at
before update on public.consumable_purchase_history
for each row execute function public.set_inventory_updated_at();

create or replace view public.inventory_consumable_purchases_v1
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
  p.created_at,
  private.profile_display_name(p.updated_by) as updated_by_name,
  p.updated_at
from public.consumable_purchase_history p
left join public.vendors vendor on vendor.vendor_id = p.vendor_id
left join public.staff owner on owner.staff_id = p.owner_staff_id;

alter table public.inventory_change_log
  drop constraint if exists inventory_change_log_action_check;
alter table public.inventory_change_log
  add constraint inventory_change_log_action_check check (
    action in ('create', 'update', 'archive', 'void', 'delete')
  );

create or replace function public.update_consumable_purchase_v1(
  p_purchase_history_id bigint,
  p_expected_updated_at timestamptz,
  p_record jsonb
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  existing public.consumable_purchase_history%rowtype;
  purchase_input public.consumable_purchase_history%rowtype;
  saved public.consumable_purchase_history%rowtype;
  actor uuid;
  before_record jsonb;
  normalized_record jsonb;
begin
  actor := (select auth.uid());

  if actor is null then
    raise exception 'Authentication required' using errcode = '28000';
  end if;

  if not private.inventory_has_capability('inventory.write')
     or not private.inventory_has_capability('financial.read') then
    raise exception 'Editor financial access required' using errcode = '42501';
  end if;

  if p_purchase_history_id is null or p_expected_updated_at is null then
    raise exception 'Source record and expected updated_at are required'
      using errcode = '22023';
  end if;

  perform private.assert_inventory_patch(
    p_record,
    array[
      'vendor_id', 'vendor_name_snapshot', 'source_document_type',
      'source_document_number', 'source_line_number', 'document_date',
      'purchased_on', 'received_on', 'quantity', 'purchase_uom',
      'stock_quantity_per_purchase_uom', 'stock_uom', 'unit_price',
      'line_subtotal', 'total_cost', 'currency_code', 'purchase_order',
      'vendor_item_code', 'owner_staff_id', 'funding_source', 'source_url',
      'notes'
    ],
    'consumable source record'
  );

  select * into existing
  from public.consumable_purchase_history p
  where p.purchase_history_id = p_purchase_history_id
  for update;

  if not found then
    raise exception 'Source record not found' using errcode = 'P0002';
  end if;

  if existing.updated_at is distinct from p_expected_updated_at then
    raise exception 'Source record changed after it was opened'
      using errcode = 'PT409';
  end if;

  before_record := private.consumable_purchase_json(p_purchase_history_id);
  purchase_input := jsonb_populate_record(existing, p_record);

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

  begin
    update public.consumable_purchase_history p
    set vendor_id = purchase_input.vendor_id,
        vendor_name_snapshot = purchase_input.vendor_name_snapshot,
        source_document_type = purchase_input.source_document_type,
        source_document_number = purchase_input.source_document_number,
        source_line_number = purchase_input.source_line_number,
        document_date = purchase_input.document_date,
        purchased_on = purchase_input.purchased_on,
        received_on = purchase_input.received_on,
        quantity = purchase_input.quantity,
        purchase_uom = purchase_input.purchase_uom,
        stock_quantity_per_purchase_uom =
          purchase_input.stock_quantity_per_purchase_uom,
        stock_uom = purchase_input.stock_uom,
        unit_price = purchase_input.unit_price,
        line_subtotal = purchase_input.line_subtotal,
        total_cost = purchase_input.total_cost,
        currency_code = purchase_input.currency_code,
        purchase_order = purchase_input.purchase_order,
        vendor_item_code = purchase_input.vendor_item_code,
        owner_staff_id = purchase_input.owner_staff_id,
        funding_source = purchase_input.funding_source,
        source_url = purchase_input.source_url,
        notes = purchase_input.notes,
        request_fingerprint = encode(
          extensions.digest(
            convert_to(normalized_record::text, 'UTF8'),
            'sha256'
          ),
          'hex'
        ),
        updated_by = actor
    where p.purchase_history_id = p_purchase_history_id
    returning * into saved;
  exception
    when unique_violation then
      raise exception 'This document line has already been recorded'
        using errcode = 'PT409';
  end;

  insert into public.inventory_change_log (
    entity_type, entity_id, action, changed_by, before_record, after_record
  ) values (
    'consumable_purchase',
    saved.purchase_history_id,
    'update',
    actor,
    before_record,
    private.consumable_purchase_json(saved.purchase_history_id)
  );

  return private.consumable_purchase_json(saved.purchase_history_id);
end;
$$;

revoke all on function public.update_consumable_purchase_v1(
  bigint, timestamptz, jsonb
) from public, anon;
grant execute on function public.update_consumable_purchase_v1(
  bigint, timestamptz, jsonb
) to authenticated;

create or replace function public.delete_consumable_purchase_v1(
  p_purchase_history_id bigint,
  p_expected_updated_at timestamptz
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  existing public.consumable_purchase_history%rowtype;
  actor uuid;
  before_record jsonb;
begin
  actor := (select auth.uid());

  if actor is null then
    raise exception 'Authentication required' using errcode = '28000';
  end if;

  if not private.inventory_has_capability('inventory.write')
     or not private.inventory_has_capability('financial.read') then
    raise exception 'Editor financial access required' using errcode = '42501';
  end if;

  if p_purchase_history_id is null or p_expected_updated_at is null then
    raise exception 'Source record and expected updated_at are required'
      using errcode = '22023';
  end if;

  select * into existing
  from public.consumable_purchase_history p
  where p.purchase_history_id = p_purchase_history_id
  for update;

  if not found then
    raise exception 'Source record not found' using errcode = 'P0002';
  end if;

  if existing.updated_at is distinct from p_expected_updated_at then
    raise exception 'Source record changed after it was opened'
      using errcode = 'PT409';
  end if;

  before_record := private.consumable_purchase_json(p_purchase_history_id);

  delete from public.consumable_purchase_history p
  where p.purchase_history_id = p_purchase_history_id;

  insert into public.inventory_change_log (
    entity_type, entity_id, action, changed_by, before_record, after_record
  ) values (
    'consumable_purchase',
    p_purchase_history_id,
    'delete',
    actor,
    before_record,
    null
  );

  return before_record;
end;
$$;

revoke all on function public.delete_consumable_purchase_v1(
  bigint, timestamptz
) from public, anon;
grant execute on function public.delete_consumable_purchase_v1(
  bigint, timestamptz
) to authenticated;
