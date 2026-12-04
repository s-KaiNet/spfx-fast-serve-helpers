import { stat } from 'node:fs/promises';
import path from 'node:path';
import { readTextIfExists, removeFileIfExists, writeFileIfChanged } from '../../../../shared/generatedFiles.js';
import { toPosix } from '../../../../shared/paths.js';

export interface SourceSnapshot {
  readonly serialized: string;
  readonly readable: boolean;
}

export interface SourceSnapshots {
  take(sources: readonly string[]): Promise<SourceSnapshot>;
  matchesSaved(snapshot: SourceSnapshot): Promise<boolean>;
  save(snapshot: SourceSnapshot): Promise<void>;
  forget(): Promise<void>;
}

export interface SourceSnapshotsOptions {
  file: string;
  sourceFolder: string;
  identity: string;
}

async function versionOf(source: string): Promise<string | undefined> {
  const stats = await stat(source).catch(() => undefined);
  return stats === undefined ? undefined : `${stats.mtimeMs}:${stats.size}`;
}

export function createSourceSnapshots({ file, sourceFolder, identity }: SourceSnapshotsOptions): SourceSnapshots {
  return {
    async take(sources) {
      const entries = await Promise.all(sources.map(async (source) => [toPosix(path.relative(sourceFolder, source)), await versionOf(source)] as const));
      const ordered = entries.toSorted(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0));
      return { serialized: JSON.stringify({ identity, sources: Object.fromEntries(ordered) }), readable: entries.every(([, version]) => version !== undefined) };
    },
    async matchesSaved(snapshot) {
      return snapshot.readable && (await readTextIfExists(file)) === snapshot.serialized;
    },
    async save(snapshot) {
      if (!snapshot.readable) await removeFileIfExists(file);
      else await writeFileIfChanged(file, snapshot.serialized);
    },
    async forget() {
      await removeFileIfExists(file);
    },
  };
}
