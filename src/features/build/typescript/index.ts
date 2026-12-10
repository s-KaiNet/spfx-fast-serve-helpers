import path from 'node:path';
import type { RspackPluginInstance, RuleSetCondition, RuleSetRule, SwcLoaderOptions } from '@rspack/core';
import type { ConfigContribution, Feature, FeatureContext } from '../../../bundler/featureApi/index.js';
import { isInside } from '../../../shared/paths.js';
import {
  classTransformDifference,
  classTransformOptions,
  reactTransformDifference,
  reactTransformOptions,
  type ClassTransformOptions,
  type ReactTransformOptions,
} from './compilerOptions.js';
import { AmbientConstEnums, constEnumCheckRule, ConstEnumsPlugin } from './constEnums/index.js';
import { TypeOnlyNamesPlugin } from './typeOnlyNames.js';

export { classTransformDifference, classTransformOptions, type ClassTransformOptions } from './compilerOptions.js';

const NODE_MODULES = /[\\/]node_modules[\\/]/;
const PROJECT_SCRIPT = /\.[cm]?[jt]sx?$/i;

export const SWC_TARGET = 'es2020';

interface TypescriptRoot {
  root: string;
  tsconfigFile: string | undefined;
}

export const typescriptFeature: Feature = { name: 'typescript', contribute: typescriptContribution };

function typescriptContribution({ root, project, logger }: Pick<FeatureContext, 'root' | 'project' | 'logger'>): ConfigContribution {
  const compilerOptions = project.tsconfigCompilerOptions();
  const classes = classTransformOptions(compilerOptions);
  const react = reactTransformOptions(compilerOptions);
  const libraries = project.localLibraries();
  for (const library of libraries) {
    const libraryOptions = library.project.tsconfigCompilerOptions();
    const difference = classTransformDifference(classes, classTransformOptions(libraryOptions));
    if (difference !== undefined) {
      logger.warn(`${library.packageName}: its tsconfig compiles classes differently (${difference}); fast-serve compiles the library's src with the project's settings`);
    }
    const jsxDifference = reactTransformDifference(react, reactTransformOptions(libraryOptions));
    if (jsxDifference !== undefined) {
      logger.warn(`${library.packageName}: its tsconfig compiles JSX differently (${jsxDifference}); fast-serve compiles the library's src with the project's settings`);
    }
  }
  const codeRoots: TypescriptRoot[] = project.codeRoots().map((codeRoot) => ({ root: codeRoot.root, tsconfigFile: codeRoot.project.tsconfigPaths()?.files[0] }));
  const rules = [swcRule(/\.ts$/, false, classes, react), swcRule(/\.tsx$/, true, classes, react)];
  const plugins: RspackPluginInstance[] = [];
  for (const codeRoot of codeRoots) {
    const exclude = [NODE_MODULES, ...nestedRoots(codeRoot.root, codeRoots)];
    if (codeRoot.tsconfigFile !== undefined) rules.push(tsconfigPathsRule(codeRoot.root, codeRoot.tsconfigFile, exclude));
    const ambientEnums = new AmbientConstEnums(path.join(codeRoot.root, 'src'));
    rules.push(constEnumCheckRule(codeRoot.root, ambientEnums, exclude, root));
    plugins.push(new ConstEnumsPlugin(codeRoot.root, ambientEnums, root));
  }
  plugins.push(new TypeOnlyNamesPlugin(codeRoots.map((codeRoot) => codeRoot.root)));
  return { rules, extensions: ['.ts', '.tsx'], plugins };
}

function nestedRoots(root: string, codeRoots: readonly TypescriptRoot[]): string[] {
  return codeRoots.filter((other) => other.root !== root && isInside(root, other.root)).map((other) => other.root);
}

function tsconfigPathsRule(root: string, configFile: string, exclude: RuleSetCondition): RuleSetRule {
  return { test: PROJECT_SCRIPT, include: root, exclude, resolve: { tsConfig: { configFile } } };
}

function swcRule(test: RegExp, tsx: boolean, { legacyDecorators, decoratorMetadata, useDefineForClassFields }: ClassTransformOptions, react: ReactTransformOptions): RuleSetRule {
  const options: SwcLoaderOptions = {
    jsc: {
      parser: { syntax: 'typescript', tsx, decorators: true },
      transform: {
        legacyDecorator: legacyDecorators,
        decoratorMetadata,
        ...(legacyDecorators ? {} : { decoratorVersion: '2022-03' as const }),
        useDefineForClassFields,
        react: { ...react, development: true, refresh: true },
      },
      target: SWC_TARGET,
    },
    sourceMaps: true,
  };
  return { test, exclude: NODE_MODULES, loader: 'builtin:swc-loader', options, type: 'javascript/auto' };
}
