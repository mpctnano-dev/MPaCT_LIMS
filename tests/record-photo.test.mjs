import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test, { afterEach } from 'node:test';

import { PHOTO_ACCEPT_ATTRIBUTE, compressRecordPhoto } from '../js/record-photo.js';

const storageJs = await readFile(new URL('../js/storage.js', import.meta.url), 'utf8');
const inventoryJs = await readFile(new URL('../js/inventory.js', import.meta.url), 'utf8');
const inventoryCss = await readFile(new URL('../css/inventory.css', import.meta.url), 'utf8');
const indexHtml = await readFile(new URL('../index.html', import.meta.url), 'utf8');
const bucketMigration = await readFile(
  new URL('../supabase/migrations/20260729150000_create_record_photo_storage.sql', import.meta.url),
  'utf8'
);

const originalCreateImageBitmap = globalThis.createImageBitmap;
const originalDocument = globalThis.document;

function fileOfSize(bytes, type) {
  return new File([new Uint8Array(bytes)], 'photo', { type });
}

function installImagePipeline({
  width = 4032,
  height = 3024,
  encodedSize = () => 700 * 1024,
  encodedType = (requestedType) => requestedType,
} = {}) {
  const drawCalls = [];
  const encodeCalls = [];
  let bitmapClosed = false;
  let canvas;

  globalThis.createImageBitmap = async () => ({
    width,
    height,
    close() {
      bitmapClosed = true;
    },
  });
  globalThis.document = {
    createElement(tagName) {
      assert.equal(tagName, 'canvas');
      const context = {
        drawImage(...args) {
          drawCalls.push(args);
        },
        fillRect() {},
        restore() {},
        save() {},
      };
      canvas = {
        width: 0,
        height: 0,
        getContext(type, options) {
          assert.equal(type, '2d');
          assert.deepEqual(options, { alpha: false });
          return context;
        },
        toBlob(callback, requestedType, quality) {
          encodeCalls.push({ requestedType, quality });
          callback({
            size: encodedSize({ requestedType, quality }),
            type: encodedType(requestedType),
          });
        },
      };
      return canvas;
    },
  };

  return {
    drawCalls,
    encodeCalls,
    get bitmapClosed() {
      return bitmapClosed;
    },
    get canvas() {
      return canvas;
    },
  };
}

afterEach(() => {
  if (originalCreateImageBitmap === undefined) delete globalThis.createImageBitmap;
  else globalThis.createImageBitmap = originalCreateImageBitmap;
  if (originalDocument === undefined) delete globalThis.document;
  else globalThis.document = originalDocument;
});

test('only the three bucket-approved image types are offered and accepted', async () => {
  assert.equal(PHOTO_ACCEPT_ATTRIBUTE, 'image/webp,image/jpeg,image/png');
  await assert.rejects(
    () => compressRecordPhoto(fileOfSize(16, 'image/gif')),
    /WebP, JPEG, or PNG/
  );
  await assert.rejects(
    () => compressRecordPhoto(fileOfSize(16, 'application/pdf')),
    /WebP, JPEG, or PNG/
  );
});

test('a file too large to decode is refused before it is decoded', async () => {
  await assert.rejects(
    () => compressRecordPhoto(fileOfSize(26 * 1024 * 1024, 'image/jpeg')),
    /under 25 MB/
  );
});

test('a landscape phone photo becomes a compact square WebP without cropping', async () => {
  const pipeline = installImagePipeline();
  const result = await compressRecordPhoto(fileOfSize(2 * 1024 * 1024, 'image/jpeg'));

  assert.equal(result.extension, 'webp');
  assert.equal(result.blob.size, 700 * 1024);
  assert.equal(pipeline.canvas.width, 1200);
  assert.equal(pipeline.canvas.height, 1200);
  assert.equal(pipeline.drawCalls.length, 2);
  assert.deepEqual(pipeline.drawCalls.at(-1).slice(1), [0, 150, 1200, 900]);
  assert.deepEqual(pipeline.encodeCalls, [{ requestedType: 'image/webp', quality: 0.82 }]);
  assert.equal(pipeline.bitmapClosed, true);
});

test('a portrait phone photo is fitted inside the square with side borders', async () => {
  const pipeline = installImagePipeline({ width: 3024, height: 4032 });
  await compressRecordPhoto(fileOfSize(2 * 1024 * 1024, 'image/jpeg'));

  assert.deepEqual(pipeline.drawCalls.at(-1).slice(1), [150, 0, 900, 1200]);
});

test('a smaller source image is normalized without being enlarged', async () => {
  const pipeline = installImagePipeline({ width: 1024, height: 768 });
  await compressRecordPhoto(fileOfSize(180325, 'image/jpeg'));

  assert.equal(pipeline.canvas.width, 1024);
  assert.equal(pipeline.canvas.height, 1024);
  assert.deepEqual(pipeline.drawCalls.at(-1).slice(1), [0, 128, 1024, 768]);
});

test('quality is reduced before dimensions when the first WebP misses the byte target', async () => {
  const pipeline = installImagePipeline({
    encodedSize: ({ quality }) => quality === 0.82 ? 900 * 1024 : 760 * 1024,
  });
  const result = await compressRecordPhoto(fileOfSize(2 * 1024 * 1024, 'image/jpeg'));

  assert.equal(result.blob.size, 760 * 1024);
  assert.deepEqual(
    pipeline.encodeCalls.map(({ quality }) => quality),
    [0.82, 0.74]
  );
  assert.equal(pipeline.canvas.width, 1200);
});

test('an image that cannot be decoded is not uploaded without normalization', async () => {
  await assert.rejects(
    () => compressRecordPhoto(fileOfSize(1024, 'image/png')),
    /could not process/
  );
});

test('an image that survives compression still has to fit the bucket', async () => {
  installImagePipeline({ encodedSize: () => 4 * 1024 * 1024 });
  await assert.rejects(
    () => compressRecordPhoto(fileOfSize(1024, 'image/jpeg')),
    /too large to store/
  );
});

test('photos are stored privately and read through expiring signed URLs', () => {
  assert.match(bucketMigration, /'record-photos',\s*\n\s*false,/);
  assert.match(storageJs, /createSignedUrl\(path, PHOTO_URL_TTL_SECONDS\)/);
  assert.doesNotMatch(storageJs, /getPublicUrl/);
});

test('the bucket refuses anything the browser was not allowed to produce', () => {
  assert.match(bucketMigration, /array\['image\/webp', 'image\/jpeg', 'image\/png'\]/);
  assert.match(bucketMigration, /^\s*3145728,$/m);
});

test('reading a photo needs inventory.read and changing one needs inventory.write', () => {
  assert.match(bucketMigration, /private\.inventory_has_capability\('inventory\.read'\)/);
  for (const command of ['select', 'insert', 'update', 'delete']) {
    assert.match(bucketMigration, new RegExp(`on storage\\.objects for ${command} to authenticated`));
  }
  // insert, delete, and both sides of update.
  const editorGated = bucketMigration.match(/public\.is_inventory_editor\(\)/g) ?? [];
  assert.equal(editorGated.length, 4);
});

test('every upload lands on a fresh path so no cache can serve a stale photo', () => {
  assert.match(storageJs, /crypto\.randomUUID\(\)/);
  assert.match(inventoryJs, /if \(previousPath\) removeRecordPhoto\(previousPath\)/);
  // A save that fails after the upload has to take the orphan with it.
  assert.match(inventoryJs, /if \(uploadedPath\) removeRecordPhoto\(uploadedPath\)/);
});

test('the photo replaces the key facts in the record masthead', () => {
  assert.match(inventoryJs, /header\.append\(createRecordPhoto\(category, record, schema\)\)/);
  assert.doesNotMatch(inventoryJs, /createKeyFacts|record-keyfact/);
  assert.doesNotMatch(inventoryCss, /record-keyfact/);
});

test('only editors are shown the photo controls, and the file input keeps a label', () => {
  assert.match(inventoryJs, /getWorkspace\(\)\.capabilities\.inventoryWrite/);
  assert.match(inventoryJs, /chooser\.setAttribute\('for', input\.id\)/);
  // Clipped rather than display:none, which would drop it out of the tab order.
  assert.match(inventoryCss, /\.record-photo-input \{[^}]*clip-path: inset\(50%\)/);
  assert.doesNotMatch(inventoryCss, /\.record-photo-input \{[^}]*display: none/);
});

test('removing a photo is confirmed, and its warning colour stays off the label', () => {
  assert.match(inventoryJs, /confirmAction\(\{\s*title: 'Remove this photo\?'/);
  assert.match(inventoryJs, /danger: true,/);
  // Rust reaches 3:1 as a border but not the 4.5:1 that text needs at 0.8rem,
  // so the rule carries the border declaration and nothing else.
  assert.match(inventoryCss, /\.record-photo-remove \{\s*border-color: var\(--color-secondary-rust\);\s*\}/);
});

test('the square frame holds its shape before and after a signed URL resolves', () => {
  assert.match(inventoryCss, /\.record-photo-frame \{[^}]*aspect-ratio: 1;/);
  assert.doesNotMatch(inventoryCss, /\.record-photo-frame \{[^}]*aspect-ratio: (4 \/ 3|16 \/ 9)/);
  assert.match(inventoryJs, /if \(!image\.isConnected\) return;/);
});

test('replace and remove use equal control sizing with a mobile touch target', () => {
  assert.match(inventoryCss, /\.record-photo-action \{[^}]*display: inline-flex;/);
  assert.match(inventoryCss, /\.record-photo-action \{[^}]*height: 40px;/);
  assert.match(inventoryCss, /\.record-photo-action \{[^}]*min-height: 40px;/);
  assert.match(inventoryCss, /\.record-photo-action \{[^}]*flex: 1 1 0;/);
  assert.match(inventoryCss, /@media \(max-width: 640px\)[\s\S]*?\.record-photo-action \{\s*height: 44px;\s*min-height: 44px;/);
});

test('the primary mobile photo stays compact instead of filling the record width', () => {
  assert.match(inventoryCss, /@media \(max-width: 640px\)[\s\S]*?\.record-photo \{[^}]*width: min\(72vw, 260px\);/);
  assert.doesNotMatch(inventoryCss, /\.record-photo \{[^}]*width: min\(100%, 360px\);/);
});

test('linked records resolve private photos without exposing them in relationship data', () => {
  assert.match(inventoryJs, /tile\.append\(createRelatedThumb\(fullRecord \?\? related, schema\), info\)/);
  assert.match(inventoryJs, /const path = readPath\(record, schema\.photoPath\);/);
  assert.match(inventoryJs, /recordPhotoUrl\(path\)\.then\(\(url\) =>/);
  assert.match(inventoryJs, /image\.loading = 'lazy';/);
  assert.match(inventoryJs, /image\.decoding = 'async';/);
  assert.match(inventoryCss, /\.related-thumb \{[^}]*aspect-ratio: 1;/);
  assert.match(inventoryCss, /\.related-thumb-image \{[^}]*object-fit: cover;/);
});

test('canceling the file picker does not close the record dialog', () => {
  assert.match(
    inventoryJs,
    /recordDialog\.addEventListener\('cancel', \(event\) => \{\s*if \(event\.target !== recordDialog\) return;/
  );
});

test('new records use the same compressed photo flow before uploading', () => {
  assert.match(inventoryJs, /masthead\.append\(createPendingRecordPhoto\(category, schema\)\)/);
  assert.match(inventoryJs, /const photo = await compressRecordPhoto\(file\)/);
  assert.match(inventoryJs, /URL\.createObjectURL\(photo\.blob\)/);
  assert.match(inventoryJs, /URL\.revokeObjectURL\(state\.pendingPhotoUrl\)/);
  assert.match(
    inventoryJs,
    /let savedRecord = await saveInventoryRecord[\s\S]*?uploadedPath = await uploadRecordPhoto/
  );
  assert.match(inventoryJs, /if \(state\.pendingPhoto\) return true;/);
});

test('relationship and linked-item cards keep stable geometry', () => {
  assert.match(inventoryCss, /\.relationship-option \{[^}]*min-height: 72px;/);
  assert.match(inventoryCss, /\.related-list \{[^}]*grid-auto-rows: 1fr;/);
  assert.match(inventoryCss, /\.related-tile \{[^}]*height: 100%;/);
  assert.match(inventoryCss, /\.related-tile-name \{[^}]*-webkit-line-clamp: 2;/);
});

test('the page requests the matching photo UI asset version', () => {
  assert.match(indexHtml, /css\/inventory\.css\?v=20260730-source-records-8/);
  assert.match(indexHtml, /js\/inventory\.js\?v=20260730-source-records-8/);
  assert.match(inventoryJs, /storage\.js\?v=20260730-source-records-8/);
  assert.match(inventoryJs, /inventory-editor\.js\?v=20260729-photo-ui-4/);
  assert.match(inventoryJs, /record-photo\.js\?v=20260729-photo-ui-4/);
});
