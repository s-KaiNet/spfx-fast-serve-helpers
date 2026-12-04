import { availableParallelism } from 'node:os';
import path from 'node:path';
import type { Logger } from '../../../../shared/logger.js';
import { createHeftTerminal, createProjectLoader, heftErrorMessage, type SassConfiguration } from '../../../../project/index.js';

const SASS_PLUGIN_PACKAGE = '@rushstack/heft-sass-plugin';
const TYPINGS_LABEL = 'SCSS typings';

export interface HeftSassProcessor {
  readonly ignoredFileGlobs: string[] | undefined;
  readonly inputFileGlob: string;
  readonly sourceFolderPath: string;
  compileFilesAsync(files: Set<string>): Promise<void>;
}

export interface HeftSassTypings {
  processor: HeftSassProcessor;
  typingsFolders: string[];
  stagingFolder: string;
  identity: string;
  compile(files: Iterable<string>): Promise<{ failed: boolean }>;
}

interface SassProcessorModule {
  SassProcessor: new (options: Record<string, unknown>) => HeftSassProcessor;
}

interface PackageManifest {
  version?: string;
}

export function createHeftSassTypings(root: string, logger: Logger, configuration: SassConfiguration, stagingFolder: string): HeftSassTypings {
  const load = createProjectLoader(root);
  const { SassProcessor } = load(`${SASS_PLUGIN_PACKAGE}/lib/SassProcessor`) as SassProcessorModule;
  const { version = 'unknown' } = load(`${SASS_PLUGIN_PACKAGE}/package.json`) as PackageManifest;
  const resolveFolder = (folder: string) => path.resolve(root, folder);
  const typingsFolders = [configuration.generatedTsFolder ?? 'temp/sass-ts', ...(configuration.secondaryGeneratedTsFolders ?? [])].map(resolveFolder);
  let errors = 0;

  const processor = new SassProcessor({
    buildFolder: root,
    concurrency: availableParallelism(),
    logger: {
      terminal: createHeftTerminal(logger, TYPINGS_LABEL),
      emitError: (error: unknown) => {
        errors++;
        logger.error(`${TYPINGS_LABEL}: ${heftErrorMessage(error)}`);
      },
      emitWarning: (warning: unknown) => {
        logger.warn(`${TYPINGS_LABEL}: ${heftErrorMessage(warning)}`);
      },
    },
    srcFolder: resolveFolder(configuration.srcFolder ?? 'src'),
    dtsOutputFolders: [stagingFolder],
    exportAsDefault: configuration.exportAsDefault ?? true,
    fileExtensions: configuration.fileExtensions,
    nonModuleFileExtensions: configuration.nonModuleFileExtensions,
    excludeFiles: configuration.excludeFiles,
    loadPaths: configuration.loadPaths?.map(resolveFolder),
    resolveBareSpecifiersAsPackages: configuration.resolveBareSpecifiersAsPackages,
    silenceDeprecations: configuration.silenceDeprecations,
  });

  return {
    processor,
    typingsFolders,
    stagingFolder,
    identity: JSON.stringify({ version, configuration }),
    async compile(files) {
      const errorsBefore = errors;
      await processor.compileFilesAsync(new Set(files));
      return { failed: errors > errorsBefore };
    },
  };
}
