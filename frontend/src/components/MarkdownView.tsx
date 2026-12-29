import { Fragment, useState } from 'react';
import type { ReactNode } from 'react';
import { parseInlineMarkdown, parseMarkdownBlocks } from '../markdown';
import { copyToClipboard } from '../utils';
import { CheckIcon, CopyIcon } from './Icons';

interface MarkdownViewProps {
  source: string;
}

function CodeFenceBlock({ lang, code }: { lang: string; code: string }) {
  const [copied, setCopied] = useState(false);

  async function handleCopy() {
    const ok = await copyToClipboard(code);
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    }
  }

  return (
    <div className="md-code-wrap">
      <div className="md-code-toolbar">
        <span className="md-code-lang">{lang || 'text'}</span>
        <button
          type="button"
          className="md-code-copy"
          onClick={() => void handleCopy()}
          aria-label="Copy code block"
        >
          {copied ? <CheckIcon /> : <CopyIcon />}
          <span>{copied ? 'Copied' : 'Copy'}</span>
        </button>
      </div>
      <pre className="md-code-block" data-lang={lang || undefined}>
        <code>{code}</code>
      </pre>
    </div>
  );
}

function renderInline(text: string, keyPrefix: string): ReactNode[] {
  return parseInlineMarkdown(text).map((tok, idx) => {
    const key = `${keyPrefix}-${idx}`;
    switch (tok.type) {
      case 'code':
        return (
          <code key={key} className="md-inline-code">
            {tok.value}
          </code>
        );
      case 'strong':
        return <strong key={key}>{tok.value}</strong>;
      case 'em':
        return <em key={key}>{tok.value}</em>;
      case 'link':
        return (
          <a
            key={key}
            href={tok.href}
            target="_blank"
            rel="noreferrer noopener"
            className="md-link"
          >
            {tok.label}
          </a>
        );
      default:
        return <Fragment key={key}>{tok.value}</Fragment>;
    }
  });
}

export function MarkdownView({ source }: MarkdownViewProps) {
  const blocks = parseMarkdownBlocks(source);
  if (blocks.length === 0) {
    return <p className="muted">(No statement provided)</p>;
  }

  return (
    <div className="markdown-body">
      {blocks.map((block, idx) => {
        const key = `b-${idx}`;
        switch (block.type) {
          case 'hr':
            return <hr key={key} className="divider" />;
          case 'code':
            return <CodeFenceBlock key={key} lang={block.lang} code={block.code} />;
          case 'table':
            return (
              <div
                key={key}
                className="table-wrap"
                tabIndex={0}
                role="region"
                aria-label="Problem table"
              >
                <table className="data-table">
                  <thead>
                    <tr>
                      {block.headers.map((h, hi) => (
                        <th key={hi} scope="col">
                          {renderInline(h, `th-${idx}-${hi}`)}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {block.rows.map((row, ri) => (
                      <tr key={ri}>
                        {block.headers.map((_, ci) => (
                          <td key={ci}>{renderInline(row[ci] ?? '', `td-${idx}-${ri}-${ci}`)}</td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            );
          case 'heading': {
            const content = renderInline(block.text, `h-${idx}`);
            if (block.level === 1) return <h2 key={key}>{content}</h2>;
            if (block.level === 2) return <h3 key={key}>{content}</h3>;
            return <h4 key={key}>{content}</h4>;
          }
          case 'ul':
            return (
              <ul key={key}>
                {block.items.map((item, ii) => (
                  <li key={ii}>{renderInline(item, `ul-${idx}-${ii}`)}</li>
                ))}
              </ul>
            );
          case 'ol':
            return (
              <ol key={key}>
                {block.items.map((item, ii) => (
                  <li key={ii}>{renderInline(item, `ol-${idx}-${ii}`)}</li>
                ))}
              </ol>
            );
          case 'quote':
            return (
              <blockquote key={key} className="md-quote">
                {block.lines.map((ql, qi) => (
                  <Fragment key={qi}>
                    {qi > 0 && <br />}
                    {renderInline(ql, `q-${idx}-${qi}`)}
                  </Fragment>
                ))}
              </blockquote>
            );
          case 'paragraph':
            return (
              <p key={key}>
                {block.lines.map((pl, pi) => (
                  <Fragment key={pi}>
                    {pi > 0 && ' '}
                    {renderInline(pl, `p-${idx}-${pi}`)}
                  </Fragment>
                ))}
              </p>
            );
        }
      })}
    </div>
  );
}
