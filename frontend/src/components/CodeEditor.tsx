import { memo, useEffect, useMemo, useRef, useState } from 'react';
import type { DragEvent, KeyboardEvent, SyntheticEvent } from 'react';
import { tokenizeCppLines, type CppToken } from '../utils';

interface CodeEditorProps {
  id: string;
  value: string;
  onChange: (next: string) => void;
  ariaLabel: string;
  disabled?: boolean;
  placeholder?: string;
  onShortcutSubmit?: () => void;
  onFileDrop?: (content: string, filename: string) => void;
  onFileDropError?: (message: string) => void;
}

type EditorFontSize = 'sm' | 'md' | 'lg';

const MAX_SYNTAX_HIGHLIGHT_CHARS = 32_768;
const MAX_DROP_BYTES = 256 * 1024;

const HighlightedCodeLayer = memo(function HighlightedCodeLayer({
  tokenizedLines,
  plainText,
}: {
  tokenizedLines: CppToken[][] | null;
  plainText: string;
}) {
  if (!tokenizedLines) {
    return <>{plainText || '\u200b'}</>;
  }
  return (
    <>
      {tokenizedLines.map((tokens, lineIdx) => (
        <div key={lineIdx} className="code-editor-hline">
          {tokens.length === 0
            ? '\u200b'
            : tokens.map((tok, ti) =>
                tok.kind === 'plain' ? (
                  <span key={ti}>{tok.text}</span>
                ) : (
                  <span key={ti} className={`tok-${tok.kind}`}>
                    {tok.text}
                  </span>
                ),
              )}
        </div>
      ))}
    </>
  );
});

export function CodeEditor({
  id,
  value,
  onChange,
  ariaLabel,
  disabled = false,
  placeholder,
  onShortcutSubmit,
  onFileDrop,
  onFileDropError,
}: CodeEditorProps) {
  const gutterRef = useRef<HTMLDivElement | null>(null);
  const highlightRef = useRef<HTMLPreElement | null>(null);
  const [cursor, setCursor] = useState({ line: 1, col: 1 });
  const [fontSize, setFontSize] = useState<EditorFontSize>('md');
  const [dragging, setDragging] = useState(false);

  const highlightEnabled = value.length <= MAX_SYNTAX_HIGHLIGHT_CHARS;
  const tokenizedLines = useMemo(
    () => (highlightEnabled ? tokenizeCppLines(value) : null),
    [highlightEnabled, value],
  );
  const lineCount = useMemo(() => {
    if (tokenizedLines) return Math.max(1, tokenizedLines.length);
    return Math.max(1, value.split('\n').length);
  }, [tokenizedLines, value]);

  useEffect(() => {
    if (!value) {
      setCursor({ line: 1, col: 1 });
      if (gutterRef.current) gutterRef.current.scrollTop = 0;
      if (highlightRef.current) {
        highlightRef.current.scrollTop = 0;
        highlightRef.current.scrollLeft = 0;
      }
      return;
    }
    setCursor((prev) => (prev.line > lineCount ? { line: lineCount, col: 1 } : prev));
  }, [lineCount, value]);

  function syncCursor(target: HTMLTextAreaElement) {
    const pos = target.selectionStart ?? 0;
    const before = target.value.slice(0, pos);
    const parts = before.split('\n');
    setCursor({
      line: parts.length,
      col: parts[parts.length - 1].length + 1,
    });
  }

  function handleScroll(e: SyntheticEvent<HTMLTextAreaElement>) {
    const { scrollTop, scrollLeft } = e.currentTarget;
    if (gutterRef.current) {
      gutterRef.current.scrollTop = scrollTop;
    }
    if (highlightRef.current) {
      highlightRef.current.scrollTop = scrollTop;
      highlightRef.current.scrollLeft = scrollLeft;
    }
  }

  function handleKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    const target = e.currentTarget;

    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && onShortcutSubmit && !disabled) {
      e.preventDefault();
      onShortcutSubmit();
      return;
    }

    if (e.key === 'Tab') {
      e.preventDefault();
      const start = target.selectionStart;
      const end = target.selectionEnd;

      // Multi-line or Shift+Tab indent/outdent
      if (start !== end || e.shiftKey) {
        const lineStart = start === 0 ? 0 : value.lastIndexOf('\n', start - 1) + 1;
        const selectedBlock = value.slice(lineStart, end);
        const blockLines = selectedBlock.split('\n');
        let nextBlock: string;
        let firstDelta = 0;
        let totalDelta = 0;

        if (e.shiftKey) {
          nextBlock = blockLines
            .map((ln, idx) => {
              const removed = ln.startsWith('  ')
                ? 2
                : ln.startsWith('\t') || ln.startsWith(' ')
                  ? 1
                  : 0;
              if (idx === 0) firstDelta = -removed;
              totalDelta -= removed;
              return ln.slice(removed);
            })
            .join('\n');
        } else {
          nextBlock = blockLines
            .map((ln, idx) => {
              if (idx === 0) firstDelta = 2;
              totalDelta += 2;
              return `  ${ln}`;
            })
            .join('\n');
        }

        const nextValue = `${value.slice(0, lineStart)}${nextBlock}${value.slice(end)}`;
        onChange(nextValue);
        requestAnimationFrame(() => {
          target.selectionStart = Math.max(lineStart, start + firstDelta);
          target.selectionEnd = Math.max(lineStart, end + totalDelta);
          syncCursor(target);
        });
        return;
      }

      const nextValue = `${value.slice(0, start)}  ${value.slice(end)}`;
      onChange(nextValue);
      requestAnimationFrame(() => {
        target.selectionStart = start + 2;
        target.selectionEnd = start + 2;
        syncCursor(target);
      });
      return;
    }

    // Auto-indent on Enter (preserve leading spaces, add +2 spaces after '{')
    if (e.key === 'Enter' && !e.shiftKey && !e.metaKey && !e.ctrlKey) {
      const start = target.selectionStart;
      const end = target.selectionEnd;
      const lineStart = start === 0 ? 0 : value.lastIndexOf('\n', start - 1) + 1;
      const currentLine = value.slice(lineStart, start);
      const indentMatch = /^(\s*)/.exec(currentLine);
      const baseIndent = indentMatch ? indentMatch[1] : '';
      const extraIndent = currentLine.trimEnd().endsWith('{') ? '  ' : '';
      const insertion = `\n${baseIndent}${extraIndent}`;
      e.preventDefault();
      const nextValue = `${value.slice(0, start)}${insertion}${value.slice(end)}`;
      onChange(nextValue);
      requestAnimationFrame(() => {
        const nextPos = start + insertion.length;
        target.selectionStart = nextPos;
        target.selectionEnd = nextPos;
        syncCursor(target);
      });
    }
  }

  function handleDragOver(e: DragEvent<HTMLDivElement>) {
    if (disabled || !onFileDrop) return;
    e.preventDefault();
    setDragging(true);
  }

  function handleDragLeave() {
    setDragging(false);
  }

  async function handleDrop(e: DragEvent<HTMLDivElement>) {
    setDragging(false);
    if (disabled || !onFileDrop) return;
    e.preventDefault();
    const file = e.dataTransfer.files?.[0];
    if (!file) return;
    if (file.size > MAX_DROP_BYTES) {
      onFileDropError?.(
        'Dropped file is too large (max 256 KB for editor preview; 64 KB to submit).',
      );
      return;
    }
    const text = await file.text();
    onFileDrop(text, file.name);
  }

  return (
    <div
      className={`code-editor-wrap editor-size-${fontSize} ${dragging ? 'is-dragging' : ''}`}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={(e) => void handleDrop(e)}
    >
      <div className="code-editor-shell">
        <div ref={gutterRef} className="code-editor-gutter" aria-hidden="true">
          {Array.from({ length: lineCount }, (_, idx) => {
            const ln = idx + 1;
            return (
              <div
                key={ln}
                className={`code-editor-linenum ${cursor.line === ln ? 'is-active-line' : ''}`}
              >
                {ln}
              </div>
            );
          })}
        </div>

        <div className="code-editor-stage">
          <pre ref={highlightRef} className="code-editor-highlight" aria-hidden="true">
            <div
              className="code-editor-active-bg"
              style={{
                transform: `translateY(calc(${cursor.line - 1} * var(--editor-line-height)))`,
              }}
            />
            <HighlightedCodeLayer tokenizedLines={tokenizedLines} plainText={value} />
          </pre>

          <textarea
            id={id}
            className="code-editor-textarea"
            value={value}
            onChange={(e) => {
              onChange(e.target.value);
              syncCursor(e.target);
            }}
            onKeyDown={handleKeyDown}
            onKeyUp={(e) => syncCursor(e.currentTarget)}
            onClick={(e) => syncCursor(e.currentTarget)}
            onScroll={handleScroll}
            aria-label={ariaLabel}
            disabled={disabled}
            placeholder={placeholder}
            spellCheck={false}
            autoCapitalize="off"
            autoCorrect="off"
            wrap="off"
          />
        </div>

        {dragging && (
          <div className="editor-drop-overlay" aria-hidden="true">
            <span>Drop .cpp file to load into editor</span>
          </div>
        )}
      </div>

      <div className="code-editor-meta muted">
        <div className="editor-meta-left">
          <span>C++17 (g++ -O2)</span>
          <span aria-hidden="true">·</span>
          <span className="mono-nums">
            Ln {cursor.line}, Col {cursor.col}
          </span>
          <span aria-hidden="true">·</span>
          <span className="mono-nums">{lineCount} lines</span>
        </div>

        <div className="editor-meta-right">
          {!disabled && onShortcutSubmit && (
            <span className="editor-shortcut-hint">
              <kbd>Ctrl</kbd>+<kbd>Enter</kbd> submit
            </span>
          )}
          <div className="segmented editor-font-switch" role="group" aria-label="Editor font size">
            {(['sm', 'md', 'lg'] as const).map((sz) => (
              <button
                key={sz}
                type="button"
                className={fontSize === sz ? 'is-active' : ''}
                onClick={() => setFontSize(sz)}
                aria-label={`Font size ${sz.toUpperCase()}`}
              >
                {sz === 'sm' ? 'A-' : sz === 'md' ? 'A' : 'A+'}
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
