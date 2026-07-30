import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

import { buildConsumablePurchasePatch } from '../js/purchase-history-model.js';

const migration = await readFile(
  new URL(
    '../supabase/migrations/20260729170000_create_consumable_purchase_history.sql',
    import.meta.url
  ),
  'utf8'
);
const mutationMigration = await readFile(
  new URL(
    '../supabase/migrations/20260730100000_edit_delete_consumable_source_records.sql',
    import.meta.url
  ),
  'utf8'
);
const supplierSnapshotMigration = await readFile(
  new URL(
    '../supabase/migrations/20260730103000_expose_consumable_source_supplier_snapshot.sql',
    import.meta.url
  ),
  'utf8'
);
const purchaseHistoryJs = await readFile(
  new URL('../js/purchase-history.js', import.meta.url),
  'utf8'
);
const storageJs = await readFile(new URL('../js/storage.js', import.meta.url), 'utf8');
const inventoryJs = await readFile(new URL('../js/inventory.js', import.meta.url), 'utf8');
const inventoryCss = await readFile(new URL('../css/inventory.css', import.meta.url), 'utf8');

function completePurchase(overrides = {}) {
  return {
    source_document_type: 'invoice',
    source_document_number: 'INV-22',
    source_line_number: '4',
    document_date: '2026-07-20',
    purchased_on: '2026-07-20',
    received_on: '2026-07-22',
    vendor_id: '8',
    vendor_name_snapshot: 'Vendor source name',
    quantity: '12.500',
    purchase_uom: 'box',
    stock_quantity_per_purchase_uom: '24',
    stock_uom: 'piece',
    unit_price: '14.2375',
    line_subtotal: '177.97',
    total_cost: '193.84',
    currency_code: 'usd',
    purchase_order: 'PO-18',
    vendor_item_code: 'T-01',
    owner_staff_id: '12',
    funding_source: 'ACA',
    source_url: 'https://vendor.example/orders/INV-22',
    notes: 'Second source',
    ...overrides,
  };
}

test('purchase values are preserved independently and are not recalculated', () => {
  const patch = buildConsumablePurchasePatch(completePurchase());

  assert.equal(patch.quantity, 12.5);
  assert.equal(patch.unit_price, 14.2375);
  assert.equal(patch.line_subtotal, 177.97);
  assert.equal(patch.total_cost, 193.84);
  assert.equal(patch.currency_code, 'USD');
  assert.equal(patch.stock_quantity_per_purchase_uom, 24);
  assert.equal(patch.stock_uom, 'piece');
});

test('optional purchase values clear to null without changing required values', () => {
  const patch = buildConsumablePurchasePatch(completePurchase({
    source_line_number: '',
    purchased_on: '',
    received_on: '',
    vendor_id: '',
    vendor_name_snapshot: '',
    stock_quantity_per_purchase_uom: '',
    stock_uom: '',
    unit_price: '',
    line_subtotal: '',
    total_cost: '',
    purchase_order: '',
    vendor_item_code: '',
    owner_staff_id: '',
    funding_source: '',
    source_url: '',
    notes: '',
  }));

  assert.equal(patch.purchased_on, null);
  assert.equal(patch.received_on, null);
  assert.equal(patch.vendor_id, null);
  assert.equal(patch.vendor_name_snapshot, null);
  assert.equal(patch.unit_price, null);
  assert.equal(patch.total_cost, null);
  assert.equal(patch.source_document_number, 'INV-22');
});

test('purchase validation rejects invalid sources, quantities, dates, units, and currencies', () => {
  assert.throws(
    () => buildConsumablePurchasePatch(completePurchase({ source_document_type: 'email' })),
    /Source type selection/
  );
  assert.throws(
    () => buildConsumablePurchasePatch(completePurchase({ quantity: '0' })),
    /greater than 0/
  );
  assert.throws(
    () => buildConsumablePurchasePatch(completePurchase({ unit_price: '-1' })),
    /0 or greater/
  );
  assert.throws(
    () => buildConsumablePurchasePatch(completePurchase({
      purchased_on: '2026-07-25',
      received_on: '2026-07-20',
    })),
    /cannot be before/
  );
  assert.throws(
    () => buildConsumablePurchasePatch(completePurchase({ currency_code: 'US' })),
    /three-letter/
  );
  assert.throws(
    () => buildConsumablePurchasePatch(completePurchase({ stock_uom: '' })),
    /provided together/
  );
  assert.throws(
    () => buildConsumablePurchasePatch(completePurchase({ source_url: 'http://vendor.example' })),
    /https URL/
  );
});

test('purchase history is a separate audited table with capability-based RLS', () => {
  assert.match(migration, /create table public\.consumable_purchase_history/);
  assert.match(migration, /references public\.vendors \(vendor_id\) on delete set null/);
  assert.match(migration, /private\.inventory_has_capability\('financial\.read'\)/);
  assert.match(migration, /private\.inventory_has_capability\('inventory\.write'\)/);
  assert.match(migration, /revoke all on public\.consumable_purchase_history from public, anon, authenticated/);
  assert.match(migration, /source_document_type text not null/);
  assert.match(migration, /source_document_number text not null/);
  assert.match(migration, /source_line_number text/);
  assert.match(migration, /vendor_name_snapshot text/);
  assert.match(migration, /stock_quantity_per_purchase_uom numeric/);
  assert.match(migration, /owner_staff_id bigint references public\.staff/);
  assert.match(migration, /funding_source text/);
  assert.match(migration, /unit_price numeric\(14, 4\),/);
  assert.match(migration, /on conflict do nothing/);
  assert.match(migration, /existing\.request_fingerprint <> request_fingerprint/);
  assert.match(migration, /'consumable_purchase',\s*\n\s*saved\.purchase_history_id,\s*\n\s*'create'/);
  assert.match(migration, /client_request_id uuid not null unique/);
  assert.doesNotMatch(migration, /alter table public\.vendors\s+add column/i);
});

test('the same consumable can retain separate lines from separate source documents', () => {
  const first = buildConsumablePurchasePatch(completePurchase({
    source_document_type: 'shipment_notice',
    source_document_number: 'us718553433588813825',
    source_line_number: '2',
    unit_price: '',
  }));
  const second = buildConsumablePurchasePatch(completePurchase({
    source_document_type: 'shipment_notice',
    source_document_number: 'us718533707815137281',
    source_line_number: '2',
    unit_price: '',
  }));

  assert.notEqual(first.source_document_number, second.source_document_number);
  assert.equal(first.unit_price, null);
  assert.equal(second.unit_price, null);
  assert.match(
    migration,
    /consumable_id,\s*\n\s*source_document_type,\s*\n\s*source_document_number,\s*\n\s*source_line_number/
  );
});

test('history is loaded on disclosure expansion instead of in the workspace payload', () => {
  assert.match(
    purchaseHistoryJs,
    /if \(opening && !history\.loaded\) await loadPage\(history, null\)/
  );
  assert.match(storageJs, /get_consumable_purchase_history_v1/);
  assert.doesNotMatch(inventoryJs, /purchase_history.*get_inventory_workspace_v1/);
  assert.match(purchaseHistoryJs, /aria-expanded/);
  assert.match(purchaseHistoryJs, /createPurchaseTable/);
  assert.match(purchaseHistoryJs, /purchase-form-details/);
});

test('the source-record interface contains no graph implementation or graph styling', () => {
  assert.doesNotMatch(
    purchaseHistoryJs,
    /createPriceChart|comparablePurchases|priceObservation|trendValue|createElementNS/
  );
  assert.doesNotMatch(inventoryCss, /\.purchase-(?:chart|trend)/);
  assert.match(purchaseHistoryJs, /'Source records'/);
  assert.match(purchaseHistoryJs, /'Consumable source records'/);
  assert.match(
    purchaseHistoryJs,
    /Invoices, receipts, purchase orders, and shipment notices/
  );
});

test('admin and editor source-record changes use scoped audited RPCs', () => {
  assert.match(mutationMigration, /add column updated_by uuid references public\.profiles/);
  assert.match(mutationMigration, /add column updated_at timestamptz not null default now\(\)/);
  assert.match(
    mutationMigration,
    /create or replace function public\.update_consumable_purchase_v1/
  );
  assert.match(
    mutationMigration,
    /create or replace function public\.delete_consumable_purchase_v1/
  );
  assert.equal(
    (mutationMigration.match(/private\.inventory_has_capability\('inventory\.write'\)/g) ?? []).length,
    2
  );
  assert.equal(
    (mutationMigration.match(/private\.inventory_has_capability\('financial\.read'\)/g) ?? []).length,
    2
  );
  assert.equal(
    (mutationMigration.match(/for update;/g) ?? []).length,
    2
  );
  assert.match(mutationMigration, /existing\.updated_at is distinct from p_expected_updated_at/);
  assert.match(
    mutationMigration,
    /'consumable_purchase',\s*\n\s*saved\.purchase_history_id,\s*\n\s*'update'/
  );
  assert.match(
    mutationMigration,
    /'consumable_purchase',\s*\n\s*p_purchase_history_id,\s*\n\s*'delete'/
  );
  assert.match(mutationMigration, /before_record,\s*\n\s*null/);
  assert.match(
    mutationMigration,
    /grant execute on function public\.update_consumable_purchase_v1/
  );
  assert.match(
    mutationMigration,
    /grant execute on function public\.delete_consumable_purchase_v1/
  );
  assert.doesNotMatch(mutationMigration, /grant (?:update|delete) on public\.consumable_purchase_history/i);
});

test('authorized users receive row-level edit and delete controls', () => {
  assert.match(purchaseHistoryJs, /getWorkspace\(\)\.capabilities\.inventoryWrite/);
  assert.match(purchaseHistoryJs, /'purchase-row-action', 'Edit'/);
  assert.match(purchaseHistoryJs, /'purchase-row-action purchase-row-delete', 'Delete'/);
  assert.match(purchaseHistoryJs, /updateConsumablePurchase\(/);
  assert.match(purchaseHistoryJs, /deleteConsumablePurchase\(/);
  assert.match(purchaseHistoryJs, /typeof history\.confirmAction !== 'function'/);
  assert.match(inventoryJs, /\{ confirmAction \}/);
  assert.match(storageJs, /update_consumable_purchase_v1/);
  assert.match(storageJs, /delete_consumable_purchase_v1/);
});

test('editing preserves the supplier name captured from the source document', () => {
  assert.match(supplierSnapshotMigration, /p\.vendor_name_snapshot/);
  assert.match(
    purchaseHistoryJs,
    /sourceRecord\?\.vendor_name_snapshot \?\? sourceRecord\?\.vendor_name/
  );
});
