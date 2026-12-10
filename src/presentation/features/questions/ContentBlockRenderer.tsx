import katex from 'katex';
import { ImageOff } from 'lucide-react';
import { memo, useEffect, useMemo, useState, type ComponentType } from 'react';
import {
  MediaAssetStatus,
  buildResponsiveVariants,
  type MediaAsset,
} from '../../../domain/media/entities.ts';
import type {
  CalloutContentBlock,
  ContentBlock,
  ContentBlockType,
  FormulaContentBlock,
  ImageContentBlock,
  TableContentBlock,
  TextContentBlock,
} from '../../../domain/questions/content-blocks.ts';

interface BlockRendererProps<T extends ContentBlock> {
  readonly block: T;
  readonly assetLookup: ReadonlyMap<string, MediaAsset>;
}

const TextBlockView = memo(function TextBlockView({ block }: BlockRendererProps<TextContentBlock>) {
  if (block.emphasis === 'blockquote') {
    return (
      <blockquote className="max-w-[72ch] whitespace-pre-line border-l-2 border-accent pl-4 text-sm leading-relaxed text-ink">
        {block.text}
      </blockquote>
    );
  }
  if (block.emphasis === 'lead') {
    return (
      <p className="max-w-[72ch] whitespace-pre-line text-[15px] font-medium leading-relaxed text-ink">
        {block.text}
      </p>
    );
  }
  return (
    <p className="max-w-[72ch] whitespace-pre-line text-sm leading-relaxed text-ink">
      {block.text}
    </p>
  );
});

const FormulaBlockView = memo(function FormulaBlockView({
  block,
}: BlockRendererProps<FormulaContentBlock>) {
  const rendered = useMemo(() => {
    try {
      const html = katex.renderToString(block.latex, {
        displayMode: block.displayMode,
        throwOnError: false,
        trust: false,
        strict: 'ignore',
      });
      return { ok: true as const, html };
    } catch {
      return { ok: false as const, html: '' };
    }
  }, [block.latex, block.displayMode]);

  const accessibleText = block.fallbackText || block.latex;

  if (!rendered.ok) {
    return (
      <code className="rounded-[4px] border border-rule bg-surface-subtle px-2 py-0.5 font-mono text-xs text-ink">
        {accessibleText}
      </code>
    );
  }

  if (!block.displayMode) {
    return (
      <span className="inline-block max-w-full overflow-x-auto align-middle text-ink">
        <span className="sr-only">{accessibleText}</span>
        <span
          aria-hidden="true"
          // KaTeX produces sanitized math markup with trust: false
          dangerouslySetInnerHTML={{ __html: rendered.html }}
        />
      </span>
    );
  }

  return (
    <div
      className="my-2 overflow-x-auto rounded-[var(--radius-control)] border border-rule bg-surface-subtle/60 px-4 py-3 text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
      tabIndex={0}
      role="region"
      aria-label={`Formula: ${accessibleText}`}
    >
      <span className="sr-only">{accessibleText}</span>
      <div aria-hidden="true" dangerouslySetInnerHTML={{ __html: rendered.html }} />
    </div>
  );
});

const ImageBlockView = memo(function ImageBlockView({
  block,
  assetLookup,
}: BlockRendererProps<ImageContentBlock>) {
  const asset = assetLookup.get(block.assetId);
  const [loadFailed, setLoadFailed] = useState(false);

  useEffect(() => {
    setLoadFailed(false);
  }, [block.assetId, asset?.secureUrl]);

  if (
    loadFailed ||
    !asset ||
    asset.status !== MediaAssetStatus.READY ||
    asset.secureUrl.startsWith('pending://')
  ) {
    return (
      <figure className="my-2 rounded-[var(--radius-control)] border border-rule bg-surface-subtle p-4">
        <div className="flex items-start gap-3 text-xs text-muted">
          <ImageOff className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <div className="space-y-1">
            <p className="font-medium text-ink-secondary">
              {loadFailed
                ? 'Diagram could not be loaded'
                : asset?.status === MediaAssetStatus.PENDING_UPLOAD
                  ? `Diagram '${asset.originalFilename}' is still processing`
                  : 'Diagram unavailable'}
            </p>
            <p>{block.alt}</p>
          </div>
        </div>
        {block.caption ? (
          <figcaption className="mt-2 text-xs text-muted">{block.caption}</figcaption>
        ) : null}
      </figure>
    );
  }

  const variants = buildResponsiveVariants(asset);

  return (
    <figure className="my-2 space-y-2">
      <div
        className="overflow-hidden rounded-[var(--radius-control)] border border-rule bg-surface-subtle"
        style={
          block.preferredWidth ? { maxWidth: `min(100%, ${block.preferredWidth}px)` } : undefined
        }
      >
        <img
          src={variants.card640}
          srcSet={variants.srcSet}
          sizes="(max-width: 640px) 320px, 640px"
          alt={block.alt}
          width={asset.width ?? undefined}
          height={asset.height ?? undefined}
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          onError={() => setLoadFailed(true)}
          className="h-auto max-w-full w-full object-contain"
        />
      </div>
      {block.caption ? (
        <figcaption className="text-xs text-muted">{block.caption}</figcaption>
      ) : null}
    </figure>
  );
});

const TableBlockView = memo(function TableBlockView({
  block,
}: BlockRendererProps<TableContentBlock>) {
  return (
    <div
      role="region"
      aria-label={block.caption || 'Question data table'}
      tabIndex={0}
      className="my-2 overflow-x-auto rounded-[var(--radius-control)] border border-rule focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
    >
      <table className="w-full min-w-[360px] border-collapse text-left text-xs">
        {block.caption ? (
          <caption className="border-b border-rule bg-surface-subtle px-3 py-2 text-left font-medium text-ink-secondary">
            {block.caption}
          </caption>
        ) : null}
        <thead>
          <tr className="border-b border-rule bg-surface-subtle text-ink-secondary">
            {block.headers.map((header, idx) => (
              <th key={idx} scope="col" className="px-3 py-2 font-semibold whitespace-nowrap">
                {header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-rule bg-surface">
          {block.rows.map((row, rIdx) => (
            <tr key={rIdx}>
              {row.map((cell, cIdx) => (
                <td key={cIdx} className="px-3 py-2 text-ink tabular-nums">
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
});

const CalloutBlockView = memo(function CalloutBlockView({
  block,
}: BlockRendererProps<CalloutContentBlock>) {
  return (
    <aside className="my-2 max-w-[72ch] rounded-[var(--radius-control)] border border-accent/25 bg-accent-tint/60 px-3.5 py-2.5">
      <p className="text-xs font-semibold text-accent">{block.label}</p>
      <p className="mt-1 whitespace-pre-line text-xs leading-relaxed text-ink">{block.body}</p>
    </aside>
  );
});

/**
 * Open/Closed Component Rendering Registry for ContentBlocks.
 * Adding a new content block type requires registering one entry here
 * instead of expanding a monolithic conditional component.
 */
const CONTENT_BLOCK_REGISTRY: Readonly<{
  [K in ContentBlockType]: ComponentType<
    BlockRendererProps<Extract<ContentBlock, { readonly type: K }>>
  >;
}> = {
  text: TextBlockView,
  formula: FormulaBlockView,
  image: ImageBlockView,
  table: TableBlockView,
  callout: CalloutBlockView,
};

export const ContentBlockRenderer = memo(function ContentBlockRenderer({
  blocks,
  assets = [],
  inline = false,
}: {
  readonly blocks: readonly ContentBlock[];
  readonly assets?: readonly MediaAsset[];
  readonly inline?: boolean;
}) {
  const assetLookup = useMemo(() => {
    const map = new Map<string, MediaAsset>();
    for (const asset of assets) {
      map.set(asset.id, asset);
    }
    return map;
  }, [assets]);

  return (
    <div
      className={
        inline ? 'inline-flex max-w-full flex-wrap items-center gap-1.5' : 'min-w-0 space-y-2'
      }
    >
      {blocks.map((block) => {
        const Renderer = CONTENT_BLOCK_REGISTRY[block.type] as ComponentType<
          BlockRendererProps<ContentBlock>
        >;
        return <Renderer key={block.id} block={block} assetLookup={assetLookup} />;
      })}
    </div>
  );
});
