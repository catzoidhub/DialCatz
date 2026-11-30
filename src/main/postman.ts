import { execFile } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { uid, type Environment, type EnvVariable, type TreeItem } from '@shared/types';
import { fromHoppEnvironment, isHoppEnvironment, isHoppscotch } from './hoppscotch';
import { parse as parseYaml } from 'yaml';
import { importAll, importText } from './importers';
import { insomniaEnvironments, isInsomniaV5Environment } from './insomnia';
import { fromYaak, readYaakFolder } from './yaak';

/**
 * Moving from Postman: its full data export (Settings → Account → Export data: a zip with collection/,
 * environment/ and globals), a folder of exported files, or single collection / environment JSON files. Every
 * collection becomes a DialCatz collection, every environment an environment, globals the workspace's globals.
 * Postman "secret" values stay marked secret.
 */

export interface PostmanFound {
  /** `variables`: the collection's own (Postman `variable`), saved as an environment named after it. */
  collections: { root: TreeItem; items: TreeItem[]; variables?: EnvVariable[]; notes?: string[]; ownEnvironment?: boolean; environments?: Environment[] }[];
  environments: Environment[];
  globals: EnvVariable[];
  skipped: string[];
}

const MAX_FILES = 2000;

/** Windows' own bsdtar (System32): a GNU tar from Git or MSYS found first on the Path cannot write zip, and reads C:\\ as a host. */
const TAR = process.platform === 'win32' ? join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe') : '/usr/bin/tar';

/** Packs a folder into a zip with the system's tar (bsdtar writes zip by the name, -a, on macOS and Windows 10+). */
export function zipFolder(dir: string, zip: string): Promise<void> {
  return new Promise((resolve, reject) =>
    execFile(TAR, ['-a', '-cf', zip, '-C', dir, '.'], { timeout: 120_000, windowsHide: true }, (err) => (err ? reject(new Error(`Could not write ${zip}: ${err.message}`)) : resolve())),
  );
}

/** Unpacks a zip with the system's tar (bsdtar reads zip on macOS and Windows 10+). */
function unzip(zip: string): Promise<string> {
  const dir = mkdtempSync(join(tmpdir(), 'dialcatz-postman-'));
  return new Promise((resolve, reject) =>
    execFile(TAR, ['-xf', zip, '-C', dir], { timeout: 120_000, windowsHide: true }, (err) => (err ? (rmSync(dir, { recursive: true, force: true }), reject(new Error(`Could not open ${zip}: ${err.message}`))) : resolve(dir))),
  );
}

function jsonFiles(path: string, out: string[] = []): string[] {
  const st = statSync(path);
  if (st.isFile()) {
    if (/\.(json|ya?ml)$/i.test(path)) out.push(path);
    return out;
  }
  // Sorted: Linux lists a folder in no set order, and the Import dialog should show the same list everywhere.
  for (const name of readdirSync(path).sort()) {
    if (out.length >= MAX_FILES) break;
    if (name.startsWith('.') || name === '__MACOSX') continue;
    if (name === 'node_modules') continue;
    jsonFiles(join(path, name), out);
  }
  return out;
}

type PmVar = { key?: string; value?: unknown; enabled?: boolean; type?: string };
const vars = (list: PmVar[]): EnvVariable[] => list.filter((v) => v?.key).map((v) => ({ key: String(v.key), value: v.value == null ? '' : String(v.value), enabled: v.enabled !== false, secret: v.type === 'secret' }));

function classify(file: string, found: PostmanFound): void {
  let doc: Record<string, unknown>;
  const size = statSync(file).size;
  if (size > 100_000_000) return void found.skipped.push(`${file} (too large)`);
  // A byte-order mark (Notepad, Windows PowerShell 5) is not JSON.
  const text = readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
  if (/insomnia\.rest\/5|"__export_format"|"yaakSchema"/.test(text)) {
    try {
      const y = /\.ya?ml$/i.test(file) ? (parseYaml(text, { maxAliasCount: 200 }) as unknown) : null;
      if (isInsomniaV5Environment(y)) found.environments.push(...insomniaEnvironments(y));
      else found.collections.push(...importAll(text));
    } catch (e) {
      found.skipped.push(`${file} (${(e as Error).message.split('\n')[0]})`);
    }
    return;
  }
  // Other YAML beside an export (an OpenAPI document, a workflow) is not for this.
  if (/\.ya?ml$/i.test(file)) return;
  try {
    doc = JSON.parse(text);
  } catch {
    found.skipped.push(`${file} (not JSON)`);
    return;
  }
  // Postman's dump has an archive.json index: nothing to import from it.
  if (/archive\.json$/i.test(file)) return;
  // Hoppscotch: collections and environments, one or a list of them; its globals.
  const list = Array.isArray(doc) ? (doc as unknown[]) : [doc];
  if (list.length && list.every((x) => isHoppscotch(x) || isHoppEnvironment(x))) {
    for (const x of list) {
      if (isHoppscotch(x)) found.collections.push(...importAll(JSON.stringify([x])));
      else if (isHoppEnvironment(x)) {
        const e = fromHoppEnvironment(x);
        if (/^globals?$/i.test(e.name)) found.globals.push(...e.variables);
        else found.environments.push(e);
      }
    }
    return;
  }
  // DialCatz's own collection file (Export → DialCatz format) and globals (in an Export all zip)
  if (doc.dialcatz === 1 && doc.collection && Array.isArray(doc.items)) {
    try {
      found.collections.push(importText(text));
    } catch (e) {
      found.skipped.push(`${file} (${(e as Error).message})`);
    }
    return;
  }
  if (doc.dialcatz === 1 && doc.kind === 'globals' && Array.isArray(doc.variables)) {
    const list = (doc.variables as { key?: unknown; value?: unknown; enabled?: unknown; secret?: unknown }[]).filter((v) => v && typeof v.key === 'string' && v.key);
    found.globals.push(...list.map((v) => ({ key: String(v.key), value: v.value == null ? '' : String(v.value), enabled: v.enabled !== false, secret: v.secret === true })));
    return;
  }
  // DialCatz's own environment file (Variables → Export)
  const own = doc.environment as { name?: unknown; variables?: unknown } | undefined;
  if (doc.dialcatz === 1 && doc.kind === 'environment' && own && Array.isArray(own.variables)) {
    const list = (own.variables as { key?: unknown; value?: unknown; enabled?: unknown; secret?: unknown }[]).filter((v) => v && typeof v.key === 'string' && v.key);
    found.environments.push({ id: uid('e_'), name: String(own.name || 'Environment'), variables: list.map((v) => ({ key: String(v.key), value: v.value == null ? '' : String(v.value), enabled: v.enabled !== false, secret: v.secret === true })) });
    return;
  }
  const scope = doc._postman_variable_scope;
  if (Array.isArray(doc.values) && (scope === 'environment' || (typeof doc.name === 'string' && scope !== 'globals'))) {
    found.environments.push({ id: uid('e_'), name: String(doc.name || 'Environment'), variables: vars(doc.values as PmVar[]) });
    return;
  }
  if (Array.isArray(doc.values) && scope === 'globals') {
    found.globals.push(...vars(doc.values as PmVar[]));
    return;
  }
  // A dump's collection files can be wrapped: { collection: {...} }.
  const col = doc.info ? doc : (doc.collection as Record<string, unknown> | undefined);
  if (col?.info && Array.isArray(col.item)) {
    try {
      found.collections.push(importText(JSON.stringify(col)));
    } catch (e) {
      found.skipped.push(`${file} (${(e as Error).message})`);
    }
    return;
  }
  found.skipped.push(`${file} (not a Postman collection or a DialCatz / Postman environment)`);
}

/** Reads everything Postman-shaped in the given files, folders or zips. */
export async function read(paths: string[]): Promise<PostmanFound> {
  const found: PostmanFound = { collections: [], environments: [], globals: [], skipped: [] };
  const temps: string[] = [];
  try {
    for (const p of paths) {
      const root = /\.zip$/i.test(p) ? await unzip(p) : p;
      if (root !== p) temps.push(root);
      // A folder Yaak syncs to is one export in many files.
      const yaak = statSync(root).isDirectory() ? readYaakFolder(root) : null;
      if (yaak) found.collections.push(...fromYaak(yaak));
      else for (const f of jsonFiles(root)) classify(f, found);
    }
  } finally {
    for (const t of temps) rmSync(t, { recursive: true, force: true });
  }
  return found;
}
