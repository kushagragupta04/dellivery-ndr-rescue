import fs from 'node:fs';

const dir = new URL('../config/brands/', import.meta.url);
const files = Object.fromEntries(
  fs.readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => [f.slice(0, -5), JSON.parse(fs.readFileSync(new URL(f, dir)))]),
);
const slug = (brand) => brand.toLowerCase().replace(/[^a-z0-9]+/g, '-');

/** A brand's own file overrides the defaults, field by field. */
export function brandPolicy(brand) {
  const own = files[slug(brand)] ?? {};
  return { ...files.default, ...own, allow: { ...files.default.allow, ...own.allow } };
}
