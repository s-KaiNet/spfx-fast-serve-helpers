import type { JsonObject } from '../../../shared/guards.js';

export interface ClassTransformOptions {
  legacyDecorators: boolean;
  decoratorMetadata: boolean;
  useDefineForClassFields: boolean;
}

export interface ReactTransformOptions {
  runtime: 'automatic' | 'classic';
  importSource?: string;
  pragma?: string;
  pragmaFrag?: string;
}

const AUTOMATIC_JSX_MODES = new Set(['react-jsx', 'react-jsxdev']);

const DEFINE_CLASS_FIELDS_TARGETS = /^es(?:next|20(?:2[2-9]|[3-9]\d))$/i;

export function classTransformOptions(compilerOptions: JsonObject): ClassTransformOptions {
  const legacyDecorators = compilerOptions.experimentalDecorators === true;
  const target = typeof compilerOptions.target === 'string' ? compilerOptions.target : 'es5';
  const useDefineForClassFields = typeof compilerOptions.useDefineForClassFields === 'boolean' ? compilerOptions.useDefineForClassFields : DEFINE_CLASS_FIELDS_TARGETS.test(target);
  return {
    legacyDecorators,
    decoratorMetadata: legacyDecorators && compilerOptions.emitDecoratorMetadata === true,
    useDefineForClassFields,
  };
}

const CLASS_OPTION_NAMES: Record<keyof ClassTransformOptions, string> = {
  legacyDecorators: 'experimentalDecorators',
  decoratorMetadata: 'emitDecoratorMetadata',
  useDefineForClassFields: 'useDefineForClassFields',
};

export function classTransformDifference(project: ClassTransformOptions, library: ClassTransformOptions): string | undefined {
  const differences = (Object.keys(CLASS_OPTION_NAMES) as (keyof ClassTransformOptions)[])
    .filter((key) => project[key] !== library[key])
    .map((key) => `${CLASS_OPTION_NAMES[key]}: ${String(library[key])} in the library, ${String(project[key])} in the project`);
  return differences.length === 0 ? undefined : differences.join(', ');
}

export function reactTransformOptions(compilerOptions: JsonObject): ReactTransformOptions {
  const jsx = typeof compilerOptions.jsx === 'string' ? compilerOptions.jsx.toLowerCase() : undefined;
  if (jsx !== undefined && AUTOMATIC_JSX_MODES.has(jsx)) {
    return { runtime: 'automatic', importSource: stringOption(compilerOptions.jsxImportSource) ?? 'react' };
  }
  const pragma = stringOption(compilerOptions.jsxFactory);
  const pragmaFrag = stringOption(compilerOptions.jsxFragmentFactory);
  return { runtime: 'classic', ...(pragma === undefined ? {} : { pragma }), ...(pragmaFrag === undefined ? {} : { pragmaFrag }) };
}

export function reactTransformDifference(project: ReactTransformOptions, library: ReactTransformOptions): string | undefined {
  const projectJsx = jsxDescription(project);
  const libraryJsx = jsxDescription(library);
  return projectJsx === libraryJsx ? undefined : `JSX: ${libraryJsx} in the library, ${projectJsx} in the project`;
}

function jsxDescription({ runtime, importSource, pragma, pragmaFrag }: ReactTransformOptions): string {
  if (runtime === 'automatic') return `automatic runtime from ${importSource ?? 'react'}`;
  return `classic runtime with ${pragma ?? 'React.createElement'} and ${pragmaFrag ?? 'React.Fragment'}`;
}

function stringOption(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}
