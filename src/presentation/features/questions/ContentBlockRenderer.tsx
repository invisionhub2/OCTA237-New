import katex from 'katex';
import 'katex/dist/katex.min.css';
import { ImageOff } from 'lucide-react';
import type { ComponentType } from 'react';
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

function TextBlockView({ block }: BlockRendererProps<TextContentBlock>) {
  if (block.emphasis === 'blockquote') {
    return (
      <blockquote className="border-l-2 border-accent pl-4 text-sm leading-relaxed text-ink">
        {block.text}
      </blockquote>
    );
  }
  if (block.emphasis === 'lead') {
    return <p className="text-[15px] font-medium leading-relaxed text-ink">{block.text}</p>;
  }
  return <p className="text-sm leading-relaxed text-ink">{block.text}</p>;
}

function FormulaBlockView({ block }: BlockRendererProps<FormulaContentBlock>) {
  const html = katex.renderToString(block.latex, {
    displayMode: block.displayMode,
    throwOnError: false,
    trust: false,
    strict: 'ignore',
  });

  if (!block.displayMode) {
    return (
      <span
        className="inline-block align-middle text-ink"
        // KaTeX produces sanitized math markup with trust: false
        dangerouslySetInnerHTML={{ __html: html }}
      />
    );
  }

  return (
    <div
      className="my-2 overflow-x-auto rounded-[var(--radius-control)] border border-rule bg-surface-subtle/60 px-4 py-3 text-ink"
      aria-label={block.fallbackText || block.latex}
    >
      <div dangerouslySetInnerHTML={{ __html: html }} />
    </div>
  );
}

function ImageBlockView({ block, assetLookup }: BlockRendererProps<ImageContentBlock>) {
  const asset = assetLookup.get(block.assetId);

  if (
    !asset ||
    asset.status !== MediaAssetStatus.READY ||
    asset.secureUrl.startsWith('pending://')
  ) {
    return (
      <figure className="my-2 rounded-[var(--radius-control)] border border-rule bg-surface-subtle p-4">
        <div className="flex items-center gap-3 text-xs text-muted">
          <ImageOff className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>
            {asset?.status === MediaAssetStatus.PENDING_UPLOAD
              ? `Diagram '${asset.originalFilename}' is processing on Cloudinary...`
              : `Diagram reference (${block.alt})`}
          </span>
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
      <div className="overflow-hidden rounded-[var(--radius-control)] border border-rule bg-surface-subtle">
        <img
          src={variants.card640}
          srcSet={variants.srcSet}
          sizes="(max-width: 640px) 320px, 640px"
          alt={block.alt}
          width={asset.width ?? undefined}
          height={asset.height ?? undefined}
          loading="lazy"
          decoding="async"
          style={block.preferredWidth ? { maxWidth: `${block.preferredWidth}px` } : undefined}
          className="h-auto w-full object-contain"
        />
      </div>
      {block.caption ? (
        <figcaption className="text-xs text-muted">{block.caption}</figcaption>
      ) : null}
    </figure>
  );
}

function TableBlockView({ block }: BlockRendererProps<TableContentBlock>) {
  return (
    <div className="my-2 overflow-x-auto rounded-[var(--radius-control)] border border-rule">
      <table className="w-full border-collapse text-left text-xs">
        {block.caption ? (
          <caption className="border-b border-rule bg-surface-subtle px-3 py-2 text-left font-medium text-ink-secondary">
            {block.caption}
          </caption>
        ) : null}
        <thead>
          <tr className="border-b border-rule bg-surface-subtle text-ink-secondary">
            {block.headers.map((header, idx) => (
              <th key={idx} className="px-3 py-2 font-semibold">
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
}

function CalloutBlockView({ block }: BlockRendererProps<CalloutContentBlock>) {
  return (
    <aside className="my-2 rounded-[var(--radius-control)] border border-accent/25 bg-accent-tint/50 px-3.5 py-2.5">
      <p className="text-xs font-semibold text-accent">{block.label}</p>
      <p className="mt-1 text-xs leading-relaxed text-ink">{block.body}</p>
    </aside>
  );
}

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

export function ContentBlockRenderer({
  blocks,
  assets = [],
  inline = false,
}: {
  readonly blocks: readonly ContentBlock[];
  readonly assets?: readonly MediaAsset[];
  readonly inline?: boolean;
}) {
  const assetLookup = new Map<string, MediaAsset>();
  for (const asset of assets) {
    assetLookup.set(asset.id, asset);
  }

  return (
    <div className={inline ? 'inline-flex flex-wrap items-center gap-1.5' : 'space-y-2'}>
      {blocks.map((block) => {
        const Renderer = CONTENT_BLOCK_REGISTRY[block.type] as ComponentType<
          BlockRendererProps<ContentBlock>
        >;
        return <Renderer key={block.id} block={block} assetLookup={assetLookup} />;
      })}
    </div>
  );
}
