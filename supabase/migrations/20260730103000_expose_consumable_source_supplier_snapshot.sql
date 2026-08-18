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
  p.updated_at,
  p.vendor_name_snapshot
from public.consumable_purchase_history p
left join public.vendors vendor on vendor.vendor_id = p.vendor_id
left join public.staff owner on owner.staff_id = p.owner_staff_id;

revoke all on public.inventory_consumable_purchases_v1 from public, anon;
grant select on public.inventory_consumable_purchases_v1 to authenticated;
