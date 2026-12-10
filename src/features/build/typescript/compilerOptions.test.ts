import { describe, expect, it } from 'vitest';
import { declaresOnlyType } from './typeOnlyNames.js';
import { classTransformOptions, reactTransformDifference, reactTransformOptions } from './compilerOptions.js';

describe('classTransformOptions', () => {
  it('follows tsc: legacy decorators and metadata only with experimentalDecorators, class fields defined from ES2022', () => {
    expect(classTransformOptions({ experimentalDecorators: true, emitDecoratorMetadata: true, target: 'es5' })).toEqual({
      legacyDecorators: true,
      decoratorMetadata: true,
      useDefineForClassFields: false,
    });
    expect(classTransformOptions({ emitDecoratorMetadata: true, target: 'ESNext' })).toEqual({ legacyDecorators: false, decoratorMetadata: false, useDefineForClassFields: true });
    expect(classTransformOptions({ target: 'es2022', useDefineForClassFields: false }).useDefineForClassFields).toBe(false);
    expect(classTransformOptions({ useDefineForClassFields: true }).useDefineForClassFields).toBe(true);
    expect(classTransformOptions({})).toEqual({ legacyDecorators: false, decoratorMetadata: false, useDefineForClassFields: false });
  });
});

describe('reactTransformOptions', () => {
  it('uses the automatic runtime for react-jsx and react-jsxdev in any casing, importing from jsxImportSource', () => {
    expect(reactTransformOptions({ jsx: 'react-jsx' })).toEqual({ runtime: 'automatic', importSource: 'react' });
    expect(reactTransformOptions({ jsx: 'React-JSX' })).toEqual({ runtime: 'automatic', importSource: 'react' });
    expect(reactTransformOptions({ jsx: 'react-jsxdev' })).toEqual({ runtime: 'automatic', importSource: 'react' });
    expect(reactTransformOptions({ jsx: 'react-jsx', jsxImportSource: '@emotion/react', jsxFactory: 'h' })).toEqual({ runtime: 'automatic', importSource: '@emotion/react' });
  });

  it('keeps the classic runtime for react, preserve and an unset jsx, with jsxFactory and jsxFragmentFactory', () => {
    expect(reactTransformOptions({})).toEqual({ runtime: 'classic' });
    expect(reactTransformOptions({ jsx: 'react' })).toEqual({ runtime: 'classic' });
    expect(reactTransformOptions({ jsx: 'preserve' })).toEqual({ runtime: 'classic' });
    expect(reactTransformOptions({ jsx: 'react', jsxFactory: 'h', jsxFragmentFactory: 'Fragment', jsxImportSource: 'preact' })).toEqual({
      runtime: 'classic',
      pragma: 'h',
      pragmaFrag: 'Fragment',
    });
  });
});

describe('reactTransformDifference', () => {
  it('names both JSX settings when a library compiles JSX differently from the project', () => {
    expect(reactTransformDifference(reactTransformOptions({ jsx: 'react' }), reactTransformOptions({}))).toBeUndefined();
    expect(reactTransformDifference(reactTransformOptions({ jsx: 'react-jsx' }), reactTransformOptions({ jsx: 'react-jsxdev' }))).toBeUndefined();
    expect(reactTransformDifference(reactTransformOptions({ jsx: 'react' }), reactTransformOptions({ jsx: 'react-jsx' }))).toBe(
      'JSX: automatic runtime from react in the library, classic runtime with React.createElement and React.Fragment in the project',
    );
  });
});

describe('declaresOnlyType', () => {
  it('is true for interfaces and type aliases without a value of the same name', () => {
    expect(declaresOnlyType('export interface IProps {\n  title: string;\n}\n', 'IProps')).toBe(true);
    expect(declaresOnlyType('export type Name = string;\n', 'Name')).toBe(true);
    expect(declaresOnlyType('export interface Level {}\nexport const Level = {};\n', 'Level')).toBe(false);
    expect(declaresOnlyType('export const enum Level { A }\n', 'Level')).toBe(false);
    expect(declaresOnlyType('export interface ILevelProps {}\n', 'ILevel')).toBe(false);
  });
});
