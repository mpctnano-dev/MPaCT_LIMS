import { getItems, setItems } from './storage.js';

const SAMPLE_ITEMS = {
  equipment: [
    { name: 'Transmission Electron Microscope', assetTag: 'MPACT-EQ-001', status: 'Operational', catalogCategory: 'Metrology', location: 'Cleanroom Bay 1', equipmentType: 'Microscope', manufacturer: 'JEOL', model: 'JEM-F200', deliveryDate: '2023-09-12', photo: 'assets/equipment/tem.webp' },
    { name: 'Cryogenic Test System', assetTag: 'MPACT-EQ-002', status: 'Operational', catalogCategory: 'Electrical', location: 'Lab Room 210', equipmentType: 'Cryostat', manufacturer: 'Montana Instruments', model: 'CryoAdvance 50', deliveryDate: '2022-11-03', photo: 'assets/equipment/cryoadvance-50.webp' },
    { name: 'Impedance Analyzer', assetTag: 'MPACT-EQ-003', status: 'Stored in Crate', catalogCategory: 'Electrical', location: 'Storage Closet A', equipmentType: 'LCR Analyzer', manufacturer: 'Keysight', model: 'E4990A', deliveryDate: '2024-02-18', photo: 'assets/equipment/impedance-analyzer.webp' },
    { name: 'Mask Aligner', assetTag: 'MPACT-EQ-004', status: 'Operational', catalogCategory: 'Fabrication', location: 'Cleanroom Bay 2', equipmentType: 'Photolithography', manufacturer: 'SUSS MicroTec', model: 'MA6', deliveryDate: '2021-05-27', photo: 'assets/equipment/mask-aligner.webp' },
    { name: 'Vector Network Analyzer', assetTag: 'MPACT-EQ-005', status: 'Ordered / In Progress', catalogCategory: 'Electrical', location: 'Lab Room 210', equipmentType: 'Network Analyzer', manufacturer: 'Keysight', model: 'E5063A ENA', deliveryDate: '2026-08-01', photo: 'assets/equipment/vector-network-analyzer.webp' },
  ],
  consumable: [
    { name: 'Nitrile Gloves (M)', quantityOnHand: '18', unit: 'boxes', supplier: 'Fisher Scientific', status: 'Operational' },
    { name: 'Silicon Wafers 4in', quantityOnHand: '40', unit: 'wafers', supplier: 'University Wafer', status: 'Operational' },
    { name: 'Isopropyl Alcohol', quantityOnHand: '3', unit: 'gallons', supplier: 'VWR', status: 'Stored in Crate' },
    { name: 'Liquid Nitrogen', quantityOnHand: '0', unit: 'dewars', supplier: 'Airgas', status: 'Ordered / In Progress' },
  ],
  accessory: [
    { name: 'TEM Sample Holder', manufacturer: 'JEOL', model: 'EM-21311HTR', status: 'Operational' },
    { name: 'Probe Station Tips', manufacturer: 'Keysight', model: 'PS-08', status: 'Operational' },
    { name: 'Cryostat Vacuum Pump', manufacturer: 'Pfeiffer', model: 'HiCube 80', status: 'Stored in Crate' },
  ],
};

// Demo content for presenting the app with data already on screen. Mirrors
// ensureFieldsSeeded's "only fill in if nothing's there yet" behavior in
// fields.js, so a user's real inventory is never overwritten.
export function ensureItemsSeeded() {
  const items = getItems();
  let changed = false;

  for (const category of Object.keys(SAMPLE_ITEMS)) {
    items[category] = items[category] ?? [];
    if (items[category].length === 0) {
      items[category] = SAMPLE_ITEMS[category].map((values) => ({
        id: crypto.randomUUID(),
        category,
        values,
        links: [],
      }));
      changed = true;
      continue;
    }

    items[category] = items[category].map((item) => {
      const sample = SAMPLE_ITEMS[category].find((values) => values.name === item.values.name);
      if (!sample) return item;
      const values = { ...sample, ...item.values };
      if (JSON.stringify(values) === JSON.stringify(item.values)) return item;
      changed = true;
      return { ...item, values };
    });
  }

  if (changed) {
    setItems(items);
  }
}

export function getItemsForCategory(category) {
  return getItems()[category] ?? [];
}

export function getItem(category, id) {
  return getItemsForCategory(category).find((item) => item.id === id);
}

// De-duplicates a links array by (id, category) pair. The same two items
// should never be linked twice, and the popup's picker can call this
// defensively on whatever the user selected before it ever reaches storage.
export function dedupeLinks(links) {
  const seen = new Set();
  return links.filter((link) => {
    const key = `${link.category}:${link.id}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function saveItem(category, { id, values, links = [] }) {
  const items = getItems();
  items[category] = items[category] ?? [];
  const isNew = !id;
  const itemId = id ?? crypto.randomUUID();
  const cleanLinks = dedupeLinks(links).filter(
    (link) => !(link.category === category && link.id === itemId)
  );
  const item = { id: itemId, category, values, links: cleanLinks };

  items[category] = isNew
    ? [...items[category], item]
    : items[category].map((existing) => (existing.id === itemId ? item : existing));
  setItems(items);

  syncLinks(itemId, category, item.links);
  return item;
}

export function addLink(category, id, targetCategory, targetId) {
  if (category === targetCategory && id === targetId) {
    throw new Error('An item cannot link to itself');
  }

  const item = getItem(category, id);
  if (!item) {
    throw new Error(`Item "${id}" was not found in ${category}`);
  }

  return saveItem(category, {
    id,
    values: item.values,
    links: [...(item.links ?? []), { id: targetId, category: targetCategory }],
  });
}

// Keeps links bidirectional: if A links to B, B must link back to A, without
// a separate relations table. Re-read storage after the initial write so this
// always mirrors onto the just-saved state.
function syncLinks(itemId, category, links) {
  const items = getItems();
  const self = { id: itemId, category };

  for (const link of links) {
    items[link.category] = items[link.category].map((other) => {
      if (other.id !== link.id) return other;
      const otherLinks = other.links ?? [];
      const alreadyLinked = otherLinks.some((l) => l.id === self.id && l.category === self.category);
      return alreadyLinked ? other : { ...other, links: dedupeLinks([...otherLinks, self]) };
    });
  }

  setItems(items);
}
