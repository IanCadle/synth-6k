import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

test('F1 & F3: All benchmark PBR scans have public CC0-1.0 URLs, SHA-256 checksums, zero private paths, and audited Tier-1 suitability ratings', () => {
  const fetchScript = readFileSync(path.join(ROOT, 'tools', 'fetch-pbr-bench.py'), 'utf8');
  assert.ok(!fetchScript.includes('local:cc0-4k'), 'tools/fetch-pbr-bench.py must not reference local:cc0-4k');
  assert.ok(!fetchScript.includes('.gemini'), 'tools/fetch-pbr-bench.py must not reference any private home folder');

  const manifestRaw = readFileSync(path.join(ROOT, 'datasets', 'pbr-bench', 'manifest.json'), 'utf8');
  assert.ok(!manifestRaw.includes('local:cc0-4k'), 'manifest.json must not contain local:cc0-4k');
  assert.ok(!manifestRaw.includes('.gemini'), 'manifest.json must not contain private folder paths');

  const manifest = JSON.parse(manifestRaw);
  assert.equal(manifest.materials.length, 34, 'Expected 34 core/torture benchmark materials');
  assert.ok(manifest.v6HeroMaterials.length >= 1, 'Expected >= 1 v6HeroMaterials entry');

  const allEntries = [
    ...manifest.materials,
    ...(manifest.v6HeroMaterials ?? []),
    ...(manifest.uwV6Materials ?? []),
  ];

  const validRatings = new Set(['good', 'usable', 'unsuitable']);
  for (const m of allEntries) {
    assert.equal(m.license, 'CC0-1.0', `${m.id}: license must be CC0-1.0`);
    assert.match(m.source, /^(polyhaven|ambientcg):[A-Za-z0-9_-]+$/, `${m.id}: invalid public source '${m.source}'`);
    assert.match(m.sourcePageUrl ?? '', /^https:\/\/(polyhaven\.com\/a\/|ambientcg\.com\/view\?id=)[A-Za-z0-9_-]+$/, `${m.id}: missing public sourcePageUrl`);
    assert.match(m.downloadUrl ?? '', /^https:\/\/(api\.polyhaven\.com\/files\/|ambientcg\.com\/get\?file=)/, `${m.id}: missing public downloadUrl`);

    for (const ch of ['diff', 'nor', 'arm']) {
      const f = m.files?.[ch];
      assert.ok(f, `${m.id}: missing '${ch}' file metadata`);
      assert.match(f.sha256 ?? '', /^[0-9a-f]{64}$/, `${m.id}.${ch}: invalid sha256`);
      assert.match(f.url ?? '', /^https:\/\/(dl\.polyhaven\.org\/|ambientcg\.com\/get\?file=)/, `${m.id}.${ch}: missing direct HTTPS download url`);
      assert.ok(Number.isInteger(f.bytes) && f.bytes > 10_000, `${m.id}.${ch}: invalid byte count`);
    }

    assert.ok(validRatings.has(m.suitability), `${m.id}: suitability '${m.suitability}' must be good|usable|unsuitable`);
    assert.ok(typeof m.suitabilityReason === 'string' && m.suitabilityReason.length >= 20, `${m.id}: missing 1-line suitabilityReason`);
  }

  const byId = new Map(allEntries.map((m) => [m.id, m]));
  for (const unsuitableId of ['ornate_mosaic', 'tartan_plaid', 'veined_marble', 'herringbone_wood', 'danger_sign']) {
    assert.equal(byId.get(unsuitableId)?.suitability, 'unsuitable', `${unsuitableId} must be rated unsuitable for 5 KiB Tier-1 synthesis`);
  }
  assert.equal(byId.get('pebbles')?.suitability, 'usable', 'pebbles must be rated usable (noting scale drift)');

  const trainNca = readFileSync(path.join(ROOT, 'tools', 's6k-train-nca.py'), 'utf8');
  assert.ok(trainNca.includes('def assess_tier1_suitability('), 's6k-train-nca.py must define assess_tier1_suitability warning detector');
  assert.ok(trainNca.includes('[WARN][Tier-1 Suitability]'), 's6k-train-nca.py must emit [WARN][Tier-1 Suitability] on regular/sharp patterns');
});
