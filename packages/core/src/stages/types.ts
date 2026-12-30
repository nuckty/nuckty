/**
 * Shared store artifact types for build stages.
 *
 * Stages write typed artifacts into `ctx.store` for later stages to consume.
 * These interfaces document the contract between stages (e.g. the css stage
 * reads `imageMapping` produced by the images stage). `BuildContext.store` is
 * typed as `BuildStore`; extensions may keep further artifacts under other keys.
 *
 * @module stages/types
 */

import type { BEMTree } from '../bem/types.js';
import type { Target } from '../targets/config.js';
import type { BuildConfigSnapshot } from '../utils/build-config.js';

/** Per-page metadata produced by the sitemap stage. */
export interface SitemapPage {
    file: string;
    url: string;
    name: string;
    title: string;
    section: string | null;
    breadcrumbs: string[];
    /** Rendered BemNode content tree (produced by createMarkdown().render). */
    tree?: BEMTree;
    /** Headings collected during render, in document order. */
    headings?: Array<{ level: number; text: string; rawText: string; anchor: string }>;
    /** Optional layout name from sitemap.yml meta. */
    layout?: string;
    /** Source path relative to the consumer root, e.g. `./content/how/index.md`. */
    inputPath?: string;
    /** Unix time in seconds of the last commit that touched the source, or null. */
    lastUpdated?: number | null;
    [k: string]: unknown;
}

/** Sitemap artifact stored under `ctx.store.sitemap`. */
export interface SitemapArtifact {
    /** Navigation entries: routes, child arrays, or cross-section labels. */
    sitemap: unknown[];
    /** Per-page metadata keyed by route from the site root, e.g. /help. */
    pages: Record<string, SitemapPage>;
    /** Markdown file → single URL (last URL wins). */
    md2url: Record<string, string>;
    /** Markdown file → all URLs (for shared files). */
    md2urls: Record<string, string[]>;
    /** URL → markdown file. */
    url2md: Record<string, string>;
}

/** One published CSS or JS bundle. */
export interface BundleHashEntry {
    hash: string;
    filename: string;
    url: string;
    source: string[];
}

/** Image stats entry (subset used downstream). */
export interface ImageStatEntry {
    source: string;
    size: number;
    hash: string;
    ref: string;
    format: string;
    avif: boolean;
    webp: boolean;
}

/** Typed view over `ctx.store`. All fields optional; populated as stages run. */
export interface BuildStore {
    sitemap?: SitemapArtifact;
    /** `relative image path → hashed ref` (e.g. "logo/logo.png" → "_i<hash>"). */
    imageMapping?: Record<string, string>;
    imageStats?: Record<string, ImageStatEntry>;
    staticImageHashes?: Map<string, string>;
    /** `bundle name → hash record` for CSS. */
    cssHash?: Record<string, BundleHashEntry>;
    /** `bundle name → hash record` for JS. */
    jsHash?: Record<string, BundleHashEntry>;
    /** `video filename → hashed filename`. */
    videoHash?: Record<string, string>;
    /** Available / missing external repos discovered by the assets stage. */
    assetRepos?: { available: string[]; missing: string[] };
    /** Per-bundle BEM declaration (block and element names) produced by the deps loader. */
    blockDeps?: Record<string, string[]>;
    /** Published download filename → source path relative to the consumer root. */
    downloads?: Record<string, string>;
    configFiles?: string[];
    /** The target being built and every declared target. */
    currentTarget?: Target;
    allTargets?: Target[];
    /** Configuration captured once for this target build. */
    configSnapshot?: BuildConfigSnapshot;
    /** Further artifacts of extension stages. */
    [k: string]: unknown;
}
