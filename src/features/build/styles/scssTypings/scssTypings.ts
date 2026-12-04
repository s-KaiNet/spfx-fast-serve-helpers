import { existsSync } from 'node:fs';
import path from 'node:path';
import picomatch from 'picomatch';
import { glob } from 'tinyglobby';
import type { TypingsListener, TypingsUpdate } from '../../../../bundler/featureApi/index.js';
import type { Logger } from '../../../../shared/logger.js';
import type { SassConfiguration } from '../../../../project/index.js';
import { errorMessage } from '../../../../shared/errors.js';
import { isInside, toPosix } from '../../../../shared/paths.js';
import { createHeftSassTypings, type HeftSassTypings } from './heftSass.js';
import { createSourceSnapshots, type SourceSnapshot, type SourceSnapshots } from './sourceSnapshot.js';
import { createStagedTypings, type StagedTypings } from './stagedTypings.js';

export interface ScssTypings {
  generateAll(): Promise<void>;
  fileChanged(file: string): Promise<void>;
  fileRemoved(file: string): Promise<void>;
  settled(): Promise<void>;
}

export interface ScssTypingsOptions {
  root: string;
  logger: Logger;
  sassConfiguration: () => Promise<SassConfiguration>;
  onTypingsUpdated?: TypingsListener;
}

interface ActiveTypings extends HeftSassTypings {
  staged: StagedTypings;
  snapshots: SourceSnapshots;
  compiledAll: boolean;
  consistent: boolean;
}

interface Batch {
  files: Set<string>;
  startup: boolean;
}

export const SCSS_TYPINGS_CACHE_FOLDER = path.join('temp', 'fast-serve', 'sass-typings');
const SOURCE_SNAPSHOT_FILE = 'sources.json';

const isPartial = (file: string) => path.basename(file).startsWith('_');

const mergeUpdates = (...updates: TypingsUpdate[]): TypingsUpdate => ({
  written: updates.flatMap(({ written }) => written),
  removed: updates.flatMap(({ removed }) => removed),
});

export function createScssTypings({ root, logger, sassConfiguration, onTypingsUpdated }: ScssTypingsOptions): ScssTypings {
  const cacheFolder = path.join(root, SCSS_TYPINGS_CACHE_FOLDER);
  const stagingFolder = path.join(cacheFolder, 'dts');
  let active: Promise<ActiveTypings | undefined> | undefined;
  let tail: Promise<void> = Promise.resolve();
  let queuedBatch: Batch | undefined;

  const report = (update: TypingsUpdate) => {
    if (update.written.length > 0 || update.removed.length > 0) onTypingsUpdated?.(update);
  };

  async function activate(configuration: SassConfiguration): Promise<ActiveTypings> {
    const typings = createHeftSassTypings(root, logger, configuration, stagingFolder);
    const sourceFolder = typings.processor.sourceFolderPath;
    const staged = createStagedTypings({ sourceFolder, stagingFolder, typingsFolders: typings.typingsFolders });
    const snapshots = createSourceSnapshots({ file: path.join(cacheFolder, SOURCE_SNAPSHOT_FILE), sourceFolder, identity: typings.identity });
    await staged.changedSinceLastScan();
    return { ...typings, staged, snapshots, compiledAll: false, consistent: true };
  }

  const ready = () =>
    (active ??= sassConfiguration()
      .then((configuration) => activate(configuration))
      .catch((error: unknown) => {
        logger.warn(`SCSS typings are not generated: ${errorMessage(error)}`);
        return undefined;
      }));

  function enqueue(task: (typings: ActiveTypings) => Promise<void>): Promise<void> {
    tail = tail
      .then(async () => {
        const typings = await ready();
        if (typings) await task(typings);
      })
      .catch((error: unknown) => {
        logger.error(`SCSS typings: ${errorMessage(error)}`);
      });
    return tail;
  }

  async function sourcesOf({ processor }: ActiveTypings): Promise<string[]> {
    const files = await glob(processor.inputFileGlob, {
      cwd: processor.sourceFolderPath,
      ignore: processor.ignoredFileGlobs ?? [],
      absolute: true,
      expandDirectories: false,
    });
    return files.map((file) => path.resolve(file));
  }

  const stagedFilesOf = (typings: ActiveTypings, files: Iterable<string>) => [...files].filter((file) => !isPartial(file)).map((file) => typings.staged.stagedFileOf(file));

  const isStylesheet = ({ processor }: ActiveTypings, relativeSource: string) => picomatch.isMatch(relativeSource, processor.inputFileGlob);

  async function compileSome(typings: ActiveTypings, files: Iterable<string>): Promise<void> {
    const { failed } = await typings.compile(files);
    if (failed) typings.consistent = false;
  }

  async function compileAll(typings: ActiveTypings, sources: readonly string[]): Promise<void> {
    await compileSome(typings, sources);
    typings.compiledAll = true;
  }

  async function saveSnapshot(typings: ActiveTypings, snapshot: SourceSnapshot): Promise<void> {
    if (!typings.consistent) await typings.snapshots.forget();
    else if (typings.compiledAll) await typings.snapshots.save(snapshot);
  }

  async function isUpToDate(typings: ActiveTypings, sources: readonly string[], snapshot: SourceSnapshot): Promise<boolean> {
    return (await typings.snapshots.matchesSaved(snapshot)) && stagedFilesOf(typings, sources).every((file) => existsSync(file));
  }

  async function compileAtStartup(typings: ActiveTypings, edited: Set<string>): Promise<void> {
    const sources = await sourcesOf(typings);
    const snapshot = await typings.snapshots.take(sources);
    if (typings.compiledAll) {
      if (edited.size > 0) await compileSome(typings, edited);
    } else if (edited.size > 0 || !(await isUpToDate(typings, sources, snapshot))) {
      await compileAll(typings, sources);
    }
    await typings.staged.changedSinceLastScan();
    const published = await typings.staged.publish(stagedFilesOf(typings, sources).filter((file) => existsSync(file)));
    const orphans = await typings.staged.removeOrphans(
      sources.filter((source) => !isPartial(source)),
      (relativeSource) => isStylesheet(typings, relativeSource),
    );
    report(mergeUpdates(published, orphans));
    await saveSnapshot(typings, snapshot);
  }

  async function compileFirstEdits(typings: ActiveTypings, files: Set<string>, sources: readonly string[]): Promise<void> {
    const modules = [...files].filter((file) => !isPartial(file) && existsSync(file));
    if (modules.length > 0) {
      await compileSome(typings, modules);
      await typings.staged.changedSinceLastScan();
      report(await typings.staged.publish(stagedFilesOf(typings, modules).filter((file) => existsSync(file))));
    }
    await compileAll(typings, sources);
  }

  async function compileEdits(typings: ActiveTypings, files: Set<string>): Promise<void> {
    const sources = await sourcesOf(typings);
    const snapshot = await typings.snapshots.take(sources);
    await (typings.compiledAll ? compileSome(typings, files) : compileFirstEdits(typings, files, sources));
    const changed = await typings.staged.changedSinceLastScan();
    const requested = stagedFilesOf(typings, files).filter((file) => existsSync(file));
    report(await typings.staged.publish([...new Set([...changed, ...requested])]));
    await saveSnapshot(typings, snapshot);
  }

  function compile(files: Iterable<string>, { startup }: { startup: boolean }): Promise<void> {
    if (queuedBatch) {
      for (const file of files) queuedBatch.files.add(file);
      queuedBatch.startup ||= startup;
      return tail;
    }
    const batch: Batch = { files: new Set(files), startup };
    queuedBatch = batch;
    return enqueue(async (typings) => {
      queuedBatch = undefined;
      if (batch.startup) await compileAtStartup(typings, batch.files);
      else if (batch.files.size > 0) await compileEdits(typings, batch.files);
    });
  }

  async function settled(): Promise<void> {
    const observed = tail;
    await observed;
    if (observed !== tail) await settled();
  }

  async function isTypingsSource(file: string): Promise<boolean> {
    const typings = await ready();
    if (!typings) return false;
    const { processor } = typings;
    if (!isInside(processor.sourceFolderPath, file)) return false;
    const relative = toPosix(path.relative(processor.sourceFolderPath, file));
    return picomatch.isMatch(relative, processor.inputFileGlob) && !picomatch.isMatch(relative, processor.ignoredFileGlobs ?? []);
  }

  return {
    async generateAll() {
      await compile([], { startup: true });
    },
    async fileChanged(file) {
      if (await isTypingsSource(file)) await compile([path.resolve(file)], { startup: false });
    },
    async fileRemoved(file) {
      if (!(await isTypingsSource(file))) return;
      const removed = path.resolve(file);
      queuedBatch?.files.delete(removed);
      await enqueue(async (typings) => {
        report(await typings.staged.remove(removed));
        typings.consistent = false;
        await typings.snapshots.forget();
      });
    },
    settled,
  };
}
