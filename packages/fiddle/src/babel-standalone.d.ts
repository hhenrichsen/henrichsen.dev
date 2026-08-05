// @babel/standalone 8.x ships no type declarations (DefinitelyTyped's
// @types/babel__standalone stops at the Babel 7 API). This covers only the
// surface this package calls: transform(), and the availablePlugins registry
// used to assert required plugins are present.
declare module "@babel/standalone" {
  export interface BabelFileResult {
    code?: string | null;
    map?: object | null;
  }

  export type PluginTarget =
    | string
    | [string, Record<string, unknown>]
    | ((api: unknown) => BabelPluginObject);

  export interface BabelPluginObject {
    name?: string;
    visitor: Record<string, unknown>;
  }

  export interface TransformOptions {
    filename?: string;
    presets?: PluginTarget[];
    plugins?: PluginTarget[];
    sourceMaps?: boolean | "inline" | "both";
  }

  export function transform(
    code: string,
    options?: TransformOptions,
  ): BabelFileResult | null;

  export const availablePlugins: Record<string, unknown>;
  export const availablePresets: Record<string, unknown>;
}
