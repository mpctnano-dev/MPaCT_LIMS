import { getItems, setItems } from './storage.js';

const SAMPLE_ITEMS = {
  equipment: [
    { name: 'Transmission Electron Microscope', description: '200 kV field-emission TEM for atomic-resolution imaging, electron diffraction, and EDS elemental mapping of thin-film and nanostructured samples.', assetTag: 'MPACT-EQ-001', status: 'Operational', catalogCategory: 'Metrology', location: 'Cleanroom Bay 1', equipmentType: 'Microscope', manufacturer: 'JEOL', model: 'JEM-F200', deliveryDate: '2023-09-12', photo: 'assets/equipment/tem.webp' },
    { name: 'Cryogenic Test System', description: 'Closed-cycle optical cryostat reaching 3.2 K for low-temperature electrical and optical characterization without a continuous liquid-helium supply.', assetTag: 'MPACT-EQ-002', status: 'Operational', catalogCategory: 'Electrical', location: 'Lab Room 210', equipmentType: 'Cryostat', manufacturer: 'Montana Instruments', model: 'CryoAdvance 50', deliveryDate: '2022-11-03', photo: 'assets/equipment/cryoadvance-50.webp' },
    { name: 'Impedance Analyzer', description: '20 Hz to 120 MHz precision LCR and impedance analyzer for dielectric, capacitor, and materials characterization.', assetTag: 'MPACT-EQ-003', status: 'Stored in Crate', catalogCategory: 'Electrical', location: 'Storage Closet A', equipmentType: 'LCR Analyzer', manufacturer: 'Keysight', model: 'E4990A', deliveryDate: '2024-02-18', photo: 'assets/equipment/impedance-analyzer.webp' },
    { name: 'Mask Aligner', description: 'Double-side UV contact mask aligner for photolithography down to roughly 0.5 µm on wafers up to 6 inches.', assetTag: 'MPACT-EQ-004', status: 'Operational', catalogCategory: 'Fabrication', location: 'Cleanroom Bay 2', equipmentType: 'Photolithography', manufacturer: 'SUSS MicroTec', model: 'MA6', deliveryDate: '2021-05-27', photo: 'assets/equipment/mask-aligner.webp' },
    { name: 'Vector Network Analyzer', description: '2-port 100 kHz to 18 GHz vector network analyzer for S-parameter, impedance, and RF/microwave device characterization.', assetTag: 'MPACT-EQ-005', status: 'Ordered / In Progress', catalogCategory: 'Electrical', location: 'Lab Room 210', equipmentType: 'Network Analyzer', manufacturer: 'Keysight', model: 'E5063A ENA', deliveryDate: '2026-08-01', photo: 'assets/equipment/vector-network-analyzer.webp' },
  ],
  consumable: [
    { name: 'Nitrile Gloves (M)', description: 'Powder-free medium nitrile gloves for cleanroom sample handling.', quantityOnHand: '18', unit: 'boxes', supplier: 'Fisher Scientific', status: 'Operational' },
    { name: 'Silicon Wafers 4in', description: 'Prime-grade 100 mm single-side-polished silicon wafers, <100> orientation.', quantityOnHand: '40', unit: 'wafers', supplier: 'University Wafer', status: 'Operational' },
    { name: 'Isopropyl Alcohol', description: 'Semiconductor-grade IPA for wafer and tool cleaning.', quantityOnHand: '3', unit: 'gallons', supplier: 'VWR', status: 'Stored in Crate' },
    { name: 'Liquid Nitrogen', description: 'Bulk LN2 dewars for cryostat cooldown and cold traps.', quantityOnHand: '0', unit: 'dewars', supplier: 'Airgas', status: 'Ordered / In Progress' },
  ],
  accessory: [
    { name: 'TEM Sample Holder', description: 'Single-tilt heating holder for in-situ TEM experiments up to 1000 °C.', manufacturer: 'JEOL', model: 'EM-21311HTR', status: 'Operational' },
    { name: 'Probe Station Tips', description: 'Tungsten micro-probe tips for on-wafer electrical contact.', manufacturer: 'Keysight', model: 'PS-08', status: 'Operational' },
    { name: 'Cryostat Vacuum Pump', description: 'Turbomolecular pumping station for cryostat vacuum-jacket evacuation.', manufacturer: 'Pfeiffer', model: 'HiCube 80', status: 'Stored in Crate' },
  ],
};

// Demo relationships so a freshly seeded item view shows populated Consumables
// and Accessories sections. Declared one-directional and by name; seedSampleLinks
// resolves names to ids and mirrors each link, matching syncLinks' invariant.
const SAMPLE_LINKS = [
  ['equipment', 'Transmission Electron Microscope', 'accessory', 'TEM Sample Holder'],
  ['equipment', 'Transmission Electron Microscope', 'consumable', 'Silicon Wafers 4in'],
  ['equipment', 'Transmission Electron Microscope', 'consumable', 'Nitrile Gloves (M)'],
  ['equipment', 'Cryogenic Test System', 'accessory', 'Cryostat Vacuum Pump'],
  ['equipment', 'Cryogenic Test System', 'consumable', 'Liquid Nitrogen'],
  ['equipment', 'Mask Aligner', 'consumable', 'Isopropyl Alcohol'],
  ['equipment', 'Mask Aligner', 'consumable', 'Silicon Wafers 4in'],
  ['equipment', 'Vector Network Analyzer', 'accessory', 'Probe Station Tips'],
  ['equipment', 'Impedance Analyzer', 'accessory', 'Probe Station Tips'],
];

// Demo content for presenting the app with data already on screen. Mirrors
// ensureFieldsSeeded's "only fill in if nothing's there yet" behavior in
// fields.js, so a user's real inventory is never overwritten.
export function ensureItemsSeeded() {
  const items = getItems();
  let changed = false;
  let freshCategories = 0;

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
      freshCategories += 1;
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

  // Only on a clean first install (every category was empty), so re-linking or
  // unlinking later is never silently undone on the next reload.
  if (freshCategories === Object.keys(SAMPLE_ITEMS).length) {
    seedSampleLinks(items);
  }

  if (changed) {
    setItems(items);
  }
}

function seedSampleLinks(items) {
  const findByName = (category, name) => items[category].find((item) => item.values.name === name);
  for (const [aCat, aName, bCat, bName] of SAMPLE_LINKS) {
    const a = findByName(aCat, aName);
    const b = findByName(bCat, bName);
    if (!a || !b) continue;
    a.links = dedupeLinks([...a.links, { id: b.id, category: bCat }]);
    b.links = dedupeLinks([...b.links, { id: a.id, category: aCat }]);
  }
}

export function getItemsForCategory(category) {
  return getItems()[category] ?? [];
}

export function getItem(category, id) {
  return getItemsForCategory(category).find((item) => item.id === id);
}

// Row height is stored on the row itself so a resized row persists without
// introducing a new storage key.
export function setItemRowHeight(category, id, rowHeight) {
  const items = getItems();
  items[category] = (items[category] ?? []).map((item) =>
    item.id === id ? { ...item, rowHeight } : item
  );
  setItems(items);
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
