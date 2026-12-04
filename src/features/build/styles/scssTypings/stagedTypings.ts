import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { glob } from 'tinyglobby';
import type { TypingsUpdate } from '../../../../bundler/featureApi/index.js';
import { removeFileIfExists, writeFileIfChanged } from '../../../../shared/generatedFiles.js';
import { toPosix } from '../../../../shared/paths.js';

const TYPINGS_SUFFIX = '.d.ts';

export interface StagedTypings {
  stagedFileOf(source: string): string;
  changedSinceLastScan(): Promise<string[]>;
  publish(stagedFiles: readonly string[]): Promise<TypingsUpdate>;
  remove(source: string): Promise<TypingsUpdate>;
  removeOrphans(sources: readonly string[], isStylesheet: (relativeSource: string) => boolean): Promise<TypingsUpdate>;
}

export interface StagedTypingsFolders {
  sourceFolder: string;
  stagingFolder: string;
  typingsFolders: readonly string[];
}

export function createStagedTypings({ sourceFolder, stagingFolder, typingsFolders }: StagedTypingsFolders): StagedTypings {
  let lastScan = new Map<string, string>();

  const relativeTypingsPath = (source: string) => `${path.relative(sourceFolder, source)}.d.ts`;
  const publishedFilesOf = (relative: string) => typingsFolders.map((folder) => path.join(folder, relative));

  async function scan(): Promise<Map<string, string>> {
    const files = await glob('**/*.d.ts', { cwd: stagingFolder, absolute: true, expandDirectories: false });
    const versions = await Promise.all(
      files.map(async (file) => {
        const stats = await stat(file).catch(() => undefined);
        return [path.resolve(file), stats === undefined ? '' : `${stats.mtimeMs}:${stats.size}`] as const;
      }),
    );
    return new Map(versions.filter(([, version]) => version !== ''));
  }

  return {
    stagedFileOf: (source) => path.join(stagingFolder, relativeTypingsPath(source)),
    async changedSinceLastScan() {
      const current = await scan();
      const changed = [...current].filter(([file, version]) => lastScan.get(file) !== version).map(([file]) => file);
      lastScan = current;
      return changed;
    },
    async publish(stagedFiles) {
      const written = await Promise.all(
        stagedFiles.map(async (stagedFile) => {
          const content = await readFile(stagedFile, 'utf8');
          const targets = publishedFilesOf(path.relative(stagingFolder, stagedFile));
          const changed = await Promise.all(targets.map((target) => writeFileIfChanged(target, content)));
          return targets.filter((_, index) => changed[index]);
        }),
      );
      return { written: written.flat(), removed: [] };
    },
    async removeOrphans(sources, isStylesheet) {
      const expected = new Set(sources.map((source) => toPosix(relativeTypingsPath(source))));
      const isOrphan = (relative: string) => !expected.has(relative) && isStylesheet(relative.slice(0, -TYPINGS_SUFFIX.length));
      const removeOrphansIn = async (folder: string) => {
        const files = await glob(`**/*${TYPINGS_SUFFIX}`, { cwd: folder, expandDirectories: false });
        const orphans = files.filter((file) => isOrphan(toPosix(file))).map((file) => path.join(folder, file));
        const removed = await Promise.all(orphans.map((orphan) => removeFileIfExists(orphan)));
        return orphans.filter((_, index) => removed[index]);
      };
      await removeOrphansIn(stagingFolder);
      const removed = await Promise.all(typingsFolders.map((folder) => removeOrphansIn(folder)));
      return { written: [], removed: removed.flat() };
    },
    async remove(source) {
      const targets = publishedFilesOf(relativeTypingsPath(source));
      const removed = await Promise.all(targets.map((target) => removeFileIfExists(target)));
      return { written: [], removed: targets.filter((_, index) => removed[index]) };
    },
  };
}
